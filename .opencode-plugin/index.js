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

function projectDirectory(ctx) {
  return ctx?.location?.project?.directory || ctx?.location?.directory || process.cwd();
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
  },
};
