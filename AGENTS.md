# Lucy repo rules

Lucy is Adnan's personal plugin system: his own skills, commands, hooks, and agents. It supports Claude Code, Codex, and OpenCode. The repo root contains provider-specific packages that share one skills tree. Design specs: docs/superpowers/specs/2026-08-26-lucy-claude-plugin-foundation-design.md (foundation), docs/superpowers/specs/2026-08-27-lucy-skill-system-design.md (skill system), and docs/superpowers/specs/2026-09-04-lucy-codex-plugin-design.md (Codex). Structural decisions live in docs/adr/.

This file is the single source of instructions for any agent working in this repo. Provider files, meaning .claude/CLAUDE.md today plus any Codex or OpenCode equivalent added later, only point here and carry no rules of their own. Why, and what each harness reads, is recorded in docs/adr/0002-agents-md-as-the-instruction-source.md.

## Invariants

- Rules live in this file. Never add a rule to a provider file; add it here, where every harness sees it.
- skills/ holds only shipped skills. Work in progress lives in drafts/, retired skills in deprecated/. Promotion is moving the directory. The Claude manifest omits a skills array, while the Codex manifest points to `./skills/`.
- After adding, renaming, or removing a skill, re-run scripts/link-skills.sh.
- Before every commit, run `node scripts/check-all.mjs`. It must exit 0; warnings are allowed, failures are not. It runs every repo check: skill checks, prose, budgets, links, eval coverage, the Codex and OpenCode validators, `claude plugin validate --strict` on the marketplace and the plugin, every test suite, and the hook smoke tests. While working, `--only` runs a subset, for example `--only inspect,inspect-scan` after touching skills/inspect/ or a craft heading. Steps and budgets are recorded in ADR-0014.
- The Claude pointer lives at .claude/CLAUDE.md, not the repo root, because the validator treats the repo root as the plugin and warns about a root CLAUDE.md (ADR-0010). Keep it there: Claude Code reads .claude/CLAUDE.md as project memory, and without a pointer it would read no rules at all.
- Structural decisions get an ADR in docs/adr/.
- A vendored third-party skill keeps its license file in its directory plus a provenance line naming the source repo, path, and commit. Every later local change to a vendored or merged skill's files, and every later passage taken from its upstream, gets a dated entry in that skill's PROVENANCE.md Changed line.
- Repo prose (README, this file, ADRs, specs) follows the unslop skill's rules: no em dashes, no curly quotes, sentence-case headings, no decorative emoji, plain speech. skills/unslop/SKILL.md holds the full list.
- The Claude Code development machine uses symlinks only. Never also install the Claude Code Lucy plugin there, because every skill would load twice. Codex uses its own plugin installation from the `lucy-codex` marketplace and must not also load separately symlinked Lucy skills.
- OpenCode reads Lucy from this checkout: the global config points its `skills` array at `skills/` and its `plugins` array at `.opencode-plugin`. Never copy Lucy's skills into `~/.config/opencode/skills` as well, because the two sources would need to stay in sync.
- A new skill is user-invoked by default (`disable-model-invocation: true`). It enters the model's listing only if the model must apply it unasked or another skill calls it mid-flow, and PROVENANCE.md's `## Tier` section says which. Sixteen model-invoked skills is the ceiling (ADR-0009); adding one means removing one or amending ADR-0003. A new playbook joins craft and a new reviewer joins inspect; neither takes a slot of its own.
- Every model-invoked skill has a `fires` and a `silent` case in evals/trigger/ (check-all enforces it). After changing a model-invoked description or the constitution, run the trigger suite as evals/trigger/README.md shows and compare with its baseline.
- Skill names are one word where possible and never collide with a skill Claude Code already exposes (check the listing before naming). Renaming a shipped skill is a structural decision.
- Every skill directory carries agents/openai.yaml (in sync with disable-model-invocation) and PROVENANCE.md; a vendored or merged skill also carries LICENSE with every applicable notice. scripts/check-skill.sh must pass on a skill before it moves from drafts/ to skills/.
- .lucy/ is Lucy's working area in every project, this one included. It is git-ignored; nothing under it is committed, and only the promote flow moves material out of it.
- Hooks are Node scripts with no dependencies and fail open; ADR-0015 lists every hook and event. After touching hooks/, scripts/install-dev-hooks.mjs, or skills/unlazy/scripts/, re-run `node scripts/install-dev-hooks.mjs` so this machine's settings point at the current hooks.
- Renaming a craft heading that an inspect fix-by pointer names breaks the inspect tests; rename the pointer with it.
- The dev machine is Windows. .gitattributes keeps every checkout at LF line endings, and scripts report paths with `/` on every platform.
- Skill text invokes another skill through the host's skill mechanism, naming one skill per invocation. It never invokes a user-invoked skill that way; it tells the user to invoke it instead.
