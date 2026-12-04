import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

function fail(message) {
  throw new Error(message);
}

function readJson(relativePath) {
  const path = resolve(root, relativePath);

  if (!existsSync(path)) {
    fail(`Missing ${relativePath}`);
  }

  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`Invalid JSON in ${relativePath}: ${error.message}`);
  }
}

function expectEqual(actual, expected, label) {
  if (actual !== expected) {
    fail(`${label} must be ${JSON.stringify(expected)}`);
  }
}

function validatePackage() {
  const plugin = readJson(".opencode-plugin/package.json");

  expectEqual(plugin.name, "lucy-opencode-plugin", ".opencode-plugin/package.json name");
  expectEqual(plugin.type, "module", ".opencode-plugin/package.json type");
  expectEqual(plugin.exports?.["."], "./index.js", ".opencode-plugin/package.json exports");

  const version = readJson(".codex-plugin/plugin.json").version;
  expectEqual(plugin.version, version, ".opencode-plugin/package.json version");
  expectEqual(readJson(".claude-plugin/plugin.json").version, version,
    ".claude-plugin/plugin.json version");

  const source = readFileSync(resolve(root, ".opencode-plugin/index.js"), "utf8");
  if (/@opencode\/plugin/.test(source)) {
    fail(".opencode-plugin/index.js must load without the @opencode/plugin package");
  }
}

async function loadPlugin() {
  const module = await import(pathToFileURL(resolve(root, ".opencode-plugin/index.js")));
  const plugin = module.default;

  if (!plugin || typeof plugin !== "object") {
    fail(".opencode-plugin/index.js must default export a plugin object");
  }
  expectEqual(plugin.id, "lucy", ".opencode-plugin/index.js plugin id");
  if (typeof plugin.setup !== "function") {
    fail(".opencode-plugin/index.js plugin must define setup");
  }

  return { plugin, module };
}

async function validateConstitutionHook(plugin) {
  let registration;

  // An empty project, so the check sees the constitution part alone whatever
  // open work this checkout's own .lucy/ area holds.
  const project = mkdtempSync(join(tmpdir(), "lucy-opencode-validate-"));
  await plugin.setup({
    location: { directory: project, project: { directory: project } },
    session: {
      hook: async (name, callback) => {
        registration = { name, callback };
      },
    },
  });

  if (!registration) {
    fail("Lucy's OpenCode plugin must register a session hook");
  }
  expectEqual(registration.name, "context", "Lucy's OpenCode plugin hook name");

  const system = [];
  registration.callback({ system });
  if (system.length !== 1) {
    fail("Lucy's context hook must add exactly one system part");
  }

  const [part] = system;
  expectEqual(part.type, "text", "Lucy's system part type");
  if (!part.text.startsWith("<LUCY>") || !part.text.endsWith("</LUCY>")) {
    fail("Lucy's system part must be wrapped in <LUCY> tags");
  }
  if (!part.text.includes("## Gates")) {
    fail("Lucy's system part must carry the constitution gates");
  }
  if (/disable-model-invocation|^---/m.test(part.text)) {
    fail("Lucy's system part must not carry skill frontmatter");
  }

  registration.callback({ system });
  if (system.length !== 1) {
    fail("Lucy's context hook must not inject the constitution twice");
  }

  const prefilled = [{ type: "text", text: "<LUCY>already here</LUCY>" }];
  registration.callback({ system: prefilled });
  if (prefilled.length !== 1) {
    fail("Lucy's context hook must leave an existing injection in place");
  }
}

function validateConstitutionSource(module) {
  const source = readFileSync(resolve(root, "skills/using-lucy/SKILL.md"), "utf8");

  if (!source.startsWith("---")) {
    fail("skills/using-lucy/SKILL.md must carry frontmatter for the plugin to strip");
  }

  expectEqual(module.stripFrontmatter(source).trim().split(/\r?\n/)[0], "# Using Lucy",
    "skills/using-lucy/SKILL.md first body line");

  const absent = module.createConstitutionLoader(resolve(root, "skills/using-lucy/missing.md"))();
  if (!absent.includes("constitution file was not found")) {
    fail("Lucy's loader must report a missing constitution file");
  }
}

// The guard (ADR-0020): an evaluate hook that asks on a guarded shell command
// and leaves a safe one alone. The project directory is a path outside temp
// that need not exist, so the temp exemption cannot apply wherever this runs.
async function validateGuardHook(plugin) {
  const registered = {};
  const project = process.platform === "win32" ? "C:\\lucy-guard-validate" : "/lucy-guard-validate";
  await plugin.setup({
    location: { directory: project, project: { directory: project } },
    session: { hook: async (name, callback) => { registered[`session:${name}`] = callback; } },
    permission: { hook: async (name, callback) => { registered[`permission:${name}`] = callback; } },
  });

  const evaluate = registered["permission:evaluate"];
  if (typeof evaluate !== "function") {
    fail("Lucy's OpenCode plugin must register a permission evaluate hook");
  }

  const reset = { action: "shell", resources: ["git reset --hard"], effect: "allow" };
  await evaluate(reset);
  expectEqual(reset.effect, "ask", "Lucy's guard effect for git reset --hard");
  if (!/^Lucy guard \(reset-hard\): .+ Safer: /.test(reset.message || "")) {
    fail("Lucy's guard must give its reason and the safer form");
  }

  const status = { action: "shell", resources: ["git status"], effect: "allow" };
  await evaluate(status);
  expectEqual(status.effect, "allow", "Lucy's guard effect for git status");
  expectEqual(status.message, undefined, "Lucy's guard message for git status");
}

function validateDocumentation() {
  const readme = readFileSync(resolve(root, "README.md"), "utf8");

  if (!readme.includes(".opencode-plugin")) {
    fail("README.md must document the OpenCode installation");
  }
}

try {
  validatePackage();
  const { plugin, module } = await loadPlugin();
  await validateConstitutionHook(plugin);
  validateConstitutionSource(module);
  await validateGuardHook(plugin);
  validateDocumentation();
  console.log("OpenCode plugin package is valid.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
