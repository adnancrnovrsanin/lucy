import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";

function frontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== "---") return {};
  const fields = {};
  for (const line of lines.slice(1)) {
    if (line === "---") break;
    const match = line.match(/^([\w-]+):\s*(.*)$/);
    if (match) fields[match[1]] = match[2].replace(/^"(.*)"$/, "$1");
  }
  return fields;
}

export function readSkills(root) {
  const dir = join(root, "skills");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => existsSync(join(dir, name, "SKILL.md")))
    .sort()
    .map((name) => {
      const text = readFileSync(join(dir, name, "SKILL.md"), "utf8");
      const fields = frontmatter(text);
      return {
        name,
        description: fields.description ?? "",
        modelInvoked: fields["disable-model-invocation"] !== "true",
        chars: text.length,
      };
    });
}

export function budgetFindings(root, limits) {
  const findings = [];
  const skills = readSkills(root);
  const modelInvoked = skills.filter((skill) => skill.modelInvoked);
  if (modelInvoked.length > limits.modelInvokedSkills) {
    findings.push({
      level: "fail",
      message: `${modelInvoked.length} model-invoked skills, ceiling ${limits.modelInvokedSkills}`,
    });
  }
  const descriptionChars = modelInvoked.reduce((sum, skill) => sum + skill.description.length, 0);
  if (descriptionChars > limits.descriptionChars) {
    findings.push({
      level: "fail",
      message: `model-invoked descriptions total ${descriptionChars} characters, budget ${limits.descriptionChars}`,
    });
  }
  const constitution = "skills/using-lucy/SKILL.md";
  const constitutionBytes = statSync(join(root, constitution)).size;
  if (constitutionBytes > limits.constitutionBytes) {
    findings.push({
      level: "fail",
      message: `constitution ${constitution} is ${constitutionBytes} bytes, budget ${limits.constitutionBytes}`,
    });
  }
  for (const skill of skills.filter((skill) => skill.chars > limits.skillChars)) {
    findings.push({
      level: "fail",
      message: `skills/${skill.name}/SKILL.md is ${skill.chars} characters, limit ${limits.skillChars}`,
    });
  }
  return findings;
}

export function linkFindings(root, files) {
  const findings = [];
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8")
      .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")
      .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "");
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^([a-z][a-z0-9+.-]*:|#)/i.test(target)) continue;
      const path = posix.normalize(posix.join(posix.dirname(file), target.split("#")[0]));
      if (!existsSync(join(root, path))) {
        findings.push({ level: "fail", message: `${file} links to missing ${path}` });
      }
    }
  }
  return findings;
}

// Tags of every case in the trigger suite, read from each prompt.md's frontmatter
// line `tags: [trigger, fires:tdd, silent:verify]`.
function triggerTags(root) {
  const dir = join(root, "evals", "trigger");
  const tags = new Set();
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    const prompt = join(dir, name, "prompt.md");
    if (!existsSync(prompt)) continue;
    const match = /^tags:\s*\[([^\]]*)\]/m.exec(readFileSync(prompt, "utf8"));
    for (const tag of match ? match[1].split(",") : []) tags.add(tag.trim());
  }
  return tags;
}

// A model-invoked skill is covered by a suite of its own (craft-forms covers craft)
// or by a trigger case where it must fire plus one where it must stay silent.
export function evalFindings(root) {
  const evalsDir = join(root, "evals");
  const suites = existsSync(evalsDir) ? readdirSync(evalsDir) : [];
  const tags = triggerTags(root);
  const modelInvoked = readSkills(root).filter((skill) => skill.modelInvoked);
  const uncovered = modelInvoked
    .filter(({ name }) => !suites.some((suite) => suite === name || suite.startsWith(`${name}-`)))
    .filter(({ name }) => !(tags.has(`fires:${name}`) && tags.has(`silent:${name}`)))
    .map(({ name }) => name);
  if (uncovered.length === 0) return [];
  return [
    {
      level: "fail",
      message: `${uncovered.length} of ${modelInvoked.length} model-invoked skills lack an eval suite or a fires and a silent trigger case: ${uncovered.join(", ")}`,
    },
  ];
}

// Node's test runner prints TAP when it has no terminal, as in CI. A failure
// can sit hundreds of lines above the end, so keep each "not ok" line with its
// YAML error block (closed by "..." one level deeper), then the tail. The
// unlazy suites print their own format instead: a "FAIL <name>" line followed
// by the indented error, so each of those is kept with its indented lines.
export function failureExcerpt(output, tailLines) {
  const lines = output.trim().split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const tap = /^(\s*)not ok /.exec(lines[i]);
    let end = i;
    if (tap) {
      const close = `${tap[1]}  ...`;
      while (end + 1 < lines.length && end - i < 60) {
        end++;
        if (lines[end] === close) break;
      }
    } else if (/^FAIL /.test(lines[i])) {
      while (end + 1 < lines.length && end - i < 60 && /^\s+\S/.test(lines[end + 1])) end++;
    } else {
      continue;
    }
    blocks.push(lines.slice(i, end + 1).join("\n"));
  }
  const tail = lines.slice(-tailLines).join("\n");
  return blocks.length ? `${blocks.join("\n")}\n[...]\n${tail}` : tail;
}

// The two warnings `agy plugin validate` raises on any shared repo root: the
// repo's AGENTS.md and Claude Code's hooks/hooks.json belong to other hosts and
// are not Antigravity plugin parts. agy has no way to exclude a file, so these
// two are named here and every other warning still fails (ADR-0023).
const AGY_SHARED_ROOT_WARNINGS = [
  { file: "AGENTS.md", message: /^never loaded: plugins load rules only from rules\// },
  { file: "hooks/hooks.json", message: /^never loaded: plugin hooks are read only from hooks\.json at the plugin root/ },
];

// Findings for the check-all agy-validate step from `agy plugin validate . --json`.
export function agyFindings(report, skillCount) {
  if (!report || typeof report !== "object" || !report.components) {
    return [{ level: "fail", message: "agy plugin validate did not print its JSON report" }];
  }
  const findings = [];
  const fail = (message) => findings.push({ level: "fail", message });
  if (report.manifest !== ".antigravity-plugin/plugin.json") fail(`agy read the manifest from ${report.manifest}, not .antigravity-plugin/plugin.json`);
  const { hooks, rules, skills } = report.components;
  if (hooks !== 1) fail(`agy loaded ${hooks} hook(s); hooks.json holds one named hook, lucy`);
  if (rules !== 0) fail(`agy loaded ${rules} rule file(s); the constitution comes from the SessionStart hook, so a rules/ directory must not exist`);
  if (skills !== skillCount) fail(`agy loaded ${skills} skills; skills/ holds ${skillCount} skills`);
  for (const finding of report.findings ?? []) {
    if (finding.severity === "note") continue;
    const shared = finding.severity === "warning" &&
      AGY_SHARED_ROOT_WARNINGS.some((known) => known.file === finding.file && known.message.test(finding.message));
    if (!shared) fail(`agy ${finding.severity}: ${finding.file}: ${finding.message}`);
  }
  return findings;
}
