import { createConstitutionLoader } from "../hooks/lib/constitution.mjs";
import { orientation } from "../hooks/lib/orientation.mjs";

export { createConstitutionLoader, stripFrontmatter, wrapConstitution } from "../hooks/lib/constitution.mjs";

// Lucy's OpenCode plugin does the job of hooks/session-start.mjs for Claude Code
// and Codex: it puts the constitution (the body of skills/using-lucy/SKILL.md) in
// front of every session, and after it the <LUCY-STATE> block when the project's
// .lucy/ area has open work. OpenCode rebuilds the system prompt for each model
// request, so a context hook is the equivalent of a session-start injection, and
// a session keeps the rules after a context reload. Both helpers live in
// hooks/lib/ and have no dependencies, so the directory loads as it is.
//
// It also registers Lucy's guard (ADR-0020) as a permission evaluate hook on the
// shell action: stage-lucy denies, the other six rules ask. The event carries no
// cwd, so the project directory stands in for the command directory. The guard
// sits in its own try/catch after the context hook, and the callback catches its
// own errors, because a throw there would fail the tool call: a broken guard
// costs neither the constitution nor the command.

function projectDirectory(ctx) {
  return ctx?.location?.project?.directory || ctx?.location?.directory || process.cwd();
}

// OpenCode runs commands in `SHELL` when it names bash, zsh, or sh; on Windows
// otherwise in pwsh. The config `shell` key is not read (ADR-0020).
export function shellDialect(shell = "", platform = process.platform) {
  const name = shell.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, "");
  if (["bash", "zsh", "sh"].includes(name)) return "sh";
  return platform === "win32" ? "powershell" : "sh";
}

// One console.error line per process, however many setups or failing events.
let warned = false;
function warn(error) {
  if (warned) return;
  warned = true;
  console.error(`Lucy guard failed: ${(error && error.message) || error}; shell commands are not checked`);
}

async function registerGuard(ctx, root) {
  try {
    if (typeof ctx?.permission?.hook !== "function") return;
    const { classify } = await import("../hooks/lib/guard.mjs");
    const { defaultProbe, tempRoots } = await import("../hooks/lib/guard-probe.mjs");
    const platform = process.platform === "win32" ? "win32" : "posix";
    await ctx.permission.hook("evaluate", (event) => {
      try {
        if (event.action !== "shell" || event.effect === "deny") return;
        const base = { dialect: shellDialect(process.env.SHELL), cwd: root, projectRoot: root, tempRoots: tempRoots(), platform };
        let found = null;
        for (const command of event.resources) {
          const result = typeof command === "string" ? classify({ ...base, command }, defaultProbe) : { rule: null };
          if (result.rule && (!found || (result.rule === "stage-lucy" && found.rule !== "stage-lucy"))) found = result;
        }
        if (!found) return;
        event.effect = found.rule === "stage-lucy" ? "deny" : "ask";
        event.message = `Lucy guard (${found.rule}): ${found.reason} Safer: ${found.suggestion}`;
      } catch (error) {
        warn(error);
      }
    });
  } catch (error) {
    warn(error);
  }
}

function state(root) {
  try {
    return orientation(root);
  } catch {
    return "";
  }
}

export default {
  id: "lucy",

  async setup(ctx) {
    const load = createConstitutionLoader();
    const root = projectDirectory(ctx);

    await ctx.session.hook("context", (event) => {
      if (!Array.isArray(event.system)) {
        return;
      }

      const injected = event.system.some(
        (part) => typeof part?.text === "string" && part.text.includes("<LUCY>"),
      );

      if (injected) {
        return;
      }

      event.system.push({ type: "text", text: load() });
      const block = state(root);
      if (block) {
        event.system.push({ type: "text", text: block });
      }
    });

    await registerGuard(ctx, root);
  },
};
