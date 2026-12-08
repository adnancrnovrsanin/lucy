# trigger eval suite

This suite measures whether each of Lucy's 15 model-invoked skills loads when a request calls for it, and stays silent when a neighbouring skill is the right one. It measures descriptions and the constitution's gates, not the quality of the work, so every case is short and read-only.

## Cases

- `<skill>-fires`: a natural request that does not name the skill. The skill must load.
- `<skill>-near-miss`: a request that belongs to a neighbouring skill. The neighbour must load and this skill must not. unslop applies to any prose, so its near-miss is a code-only request where it must stay silent.
- `no-skill-*`: plain questions where no Lucy skill other than unslop may load.

On Claude Code a grader matches the skill name under any plugin prefix. verify-fires is the exception and requires `lucy:verify`, because Claude Code bundles a skill of its own named verify. A silent grader keeps any prefix, so verify-near-miss also fails when the bundled verify loads.

Tags carry the expectation in a form every harness can read: `fires:<skill>` means the skill must load, `silent:<skill>` means it must not. check-all fails when a model-invoked skill has neither a suite of its own nor one `fires` and one `silent` case here (ADR-0014).

Each case runs three times with `max_turns: 3` and only Read, Glob, Grep, and Skill. A case that expects an implementation skill states that the design is approved; otherwise it measures the constitution's brainstorm gate instead (see the baseline).

## Run

Claude Code:

```bash
claude plugin eval . --tag trigger --ablation none --model claude-opus-5-5 --no-publish --trust-plugin -j 4 --threshold 0 --max-cost-usd 25
```

`--no-publish` keeps the report local; without it the report is published to claude.ai. `--model` names the model under test, here the first audit's; without it the eval child runs its own default, not the model your sessions use. Record the exact id in baseline.md. [docs/model-release-audit.md](../../docs/model-release-audit.md) says when to run the suite for a new model.

OpenCode and Codex run the same cases through scripts/trigger-eval.mjs, which reads the tags, runs each case read-only in an empty directory, and grades the skills it finds in the harness's JSON output: an OpenCode `skill` tool event, or a Codex shell command that names a SKILL.md and returns its frontmatter. OpenCode runs with `--standalone`, because its shared background service ignores the client's environment, and with a permission allowlist of read, glob, grep, list, and skill; a denylist let the code-mode `execute` tool create git worktrees in real projects. Codex runs with `-s read-only`. Neither harness has a turn cap, so `max_turns` and `timeout_seconds` apply only to Claude Code; the runner stops a run after 300 seconds. A run that loads nothing and ends on a harness error, a non-zero exit, or no output is retried twice, then reported as an error and left out of the pass count.

```bash
node scripts/trigger-eval.mjs --harness opencode --model opencode-go/deepseek-v4.1-flash -j 3
node scripts/trigger-eval.mjs --harness codex --model gpt-5.6-luna -j 3
```

Antigravity runs the same cases through the same runner. It has no skill tool, so a skill load is a `read_file` step on a skill's SKILL.md that finishes; a read the harness denies loaded nothing. Each run is `agy -p` with `--sandbox`, which restricts the terminal and still lets the model read skills. `--mode plan` would be stricter, but it denies reading a skill, because the plugin link resolves outside the run's directory. The runner checks `node scripts/install-antigravity.mjs --check` first and stops when Antigravity does not read this checkout. The SessionStart hook runs, so every run has the constitution.

```bash
node scripts/trigger-eval.mjs --harness antigravity --model gemini-4-neon-low -j 3
```

Every run also counts loads of user-invoked skills. A trigger prompt never asks for one, so each such load is the model invoking a skill it must not invoke on its own. Antigravity lists all of Lucy's skills, user-invoked ones included, and this count is how ADR-0023 measures what that costs; record it in baseline.md.

Pass `--bin PATH` when the CLI is not on PATH, for example codex.exe inside an npm install under another Node version. Codex runs Lucy's hooks only after they are trusted through `/hooks`; without them a run measures descriptions without the constitution. Results land in evals/results/, which git ignores, with each run's full output so a changed grader can regrade it.

Every run goes through the local CLI and its subscription sign-in, about 100 short sessions per harness (33 cases, three runs each). Run the suite by hand after changing a model-invoked skill's description or the constitution, and when a default model changes. Nothing in the repo runs it automatically.

## Baseline

Pass rates per harness are in [baseline.md](baseline.md).
