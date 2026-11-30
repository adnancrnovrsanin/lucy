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
      level: "warn",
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

export function evalFindings(root) {
  const evalsDir = join(root, "evals");
  const suites = existsSync(evalsDir) ? readdirSync(evalsDir) : [];
  const modelInvoked = readSkills(root).filter((skill) => skill.modelInvoked);
  const uncovered = modelInvoked
    .filter(({ name }) => !suites.some((suite) => suite === name || suite.startsWith(`${name}-`)))
    .map(({ name }) => name);
  if (uncovered.length === 0) return [];
  return [
    {
      level: "warn",
      message: `${uncovered.length} of ${modelInvoked.length} model-invoked skills have no eval suite: ${uncovered.join(", ")}`,
    },
  ];
}
