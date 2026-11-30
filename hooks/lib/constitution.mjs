// Loads Lucy's constitution, the body of skills/using-lucy/SKILL.md, wrapped in
// the <LUCY> block. Shared by hooks/session-start.mjs (Claude Code, Codex) and
// .opencode-plugin/index.js (OpenCode). No dependencies.

import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const constitutionPath = fileURLToPath(new URL("../../skills/using-lucy/SKILL.md", import.meta.url));

export const MISSING_MESSAGE = "Lucy: the constitution file was not found. Invoke the using-lucy skill after installing Lucy.";

export const missing = ["<LUCY>", MISSING_MESSAGE, "</LUCY>"].join("\n");

export function stripFrontmatter(source) {
  // Drop a byte order mark, written as a char code so no editor can lose it.
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;

  if (!text.startsWith("---")) {
    return text;
  }

  const closing = /\r?\n---[ \t]*(?:\r?\n|$)/.exec(text.slice(3));
  if (!closing) {
    return text;
  }

  return text.slice(3 + closing.index + closing[0].length);
}

export function wrapConstitution(source) {
  return [
    "<LUCY>",
    "This machine runs Lucy. The constitution below applies to this session.",
    "",
    stripFrontmatter(source).trim(),
    "</LUCY>",
  ].join("\n");
}

// Returns null when the file is missing or unreadable, so callers decide how to report it.
export function readConstitution(path = constitutionPath) {
  try {
    return wrapConstitution(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export function createConstitutionLoader(path = constitutionPath) {
  let cache = { mtimeMs: -Infinity, text: missing };

  return function load() {
    let stat;

    try {
      stat = statSync(path);
    } catch {
      cache = { mtimeMs: -Infinity, text: missing };
      return cache.text;
    }

    if (stat.mtimeMs !== cache.mtimeMs) {
      const text = readConstitution(path);
      cache = text === null ? { mtimeMs: -Infinity, text: missing } : { mtimeMs: stat.mtimeMs, text };
    }

    return cache.text;
  };
}
