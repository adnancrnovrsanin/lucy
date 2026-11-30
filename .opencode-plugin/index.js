import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Lucy's OpenCode plugin does the job of hooks/session-start for Claude Code:
// it puts the constitution (the body of skills/using-lucy/SKILL.md) in front of
// every session. OpenCode rebuilds the system prompt for each model request, so
// a context hook is the equivalent of a session-start injection, and a session
// keeps the rules after a context reload. The plugin has no dependencies so the
// directory loads as it is, without a package install.

const constitutionPath = fileURLToPath(
  new URL("../skills/using-lucy/SKILL.md", import.meta.url),
);

const missing = [
  "<LUCY>",
  "Lucy: the constitution file was not found. Run @using-lucy after installing Lucy.",
  "</LUCY>",
].join("\n");

export function stripFrontmatter(source) {
  const text = source.replace(/^\uFEFF/, "");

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
      try {
        cache = {
          mtimeMs: stat.mtimeMs,
          text: wrapConstitution(readFileSync(path, "utf8")),
        };
      } catch {
        cache = { mtimeMs: -Infinity, text: missing };
      }
    }

    return cache.text;
  };
}

export default {
  id: "lucy",

  async setup(ctx) {
    const load = createConstitutionLoader();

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
    });
  },
};
