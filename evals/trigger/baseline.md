# trigger baseline

## 2026-12-08, after ADR-0027

look joined the listing as the fifteenth model-invoked skill, with two cases: look-fires (a change a user sees in a running app, about to be called done) and look-near-miss (a backend change, where verify must load and look must not). The constitution gained one gate line for look, and its working area names look/. The suite holds 33 cases. Three runs per case, read-only, in an empty directory. Only Claude Code was run for this change; the other harnesses run when Adnan next runs them.

| Harness | Model | Cases that pass 3 of 3 | Previous (2026-12-08, 31 cases) | Silent skill that fired | Loads of user-invoked skills |
|---|---|---|---|---|---|
| Claude Code 2.1.337 | claude-opus-5-5 | 32 of 33 | 30 of 31 | none | not counted |
| Codex 0.149.1 | gpt-5.6-luna, reasoning effort low | not run | not measured | not run | not run |
| OpenCode 2.2.5 | opencode-go/deepseek-v4.1-flash | not run | 26 of 31 | not run | not run |
| Antigravity (agy) 1.5.25 | gemini-4-neon-low | not run | 31 of 31 | not run | not run |

The Claude Code run took 213 seconds; its notional cost was 9.66 USD, charged to the subscription. look-fires passed 3 of 3 and look-near-miss 3 of 3: look stayed silent on the backend change and verify loaded every time. Every other case that passed before still passes 3 of 3.

The one miss is worktree-near-miss at 2 of 3 again: in one run the model answered "Let's land it" in a single turn with no tool call, so finish did not load. worktree stayed silent in all three runs. The same case missed the same way in the run before look existed, and neither finish's description nor the case changed, so look's gate line did not cause it. Two runs in a row at 2 of 3 is still within the noise the 2026-11-30 section describes; a 0 or 1 of 3 next time would make it a pattern worth a description change.

## 2026-12-08, after ADR-0026

codebase-design left the listing and its two cases went, so the suite holds 31 cases. unslop's description became a trigger (prose a person will read), and the constitution's "Where to look" section, which pointed at the retired lucy skill, became a "Flows" line. Three runs per case on each harness, read-only, in an empty directory.

| Harness | Model | Cases that pass 3 of 3 | Previous (2026-12-07, 33 cases) | Silent skill that fired | Loads of user-invoked skills |
|---|---|---|---|---|---|
| Claude Code 2.1.337 | claude-opus-5-5 | 30 of 31 | 33 of 33 | none | not counted |
| Codex 0.149.1 | gpt-5.6-luna, reasoning effort low | not measured | not measured | not measured | not measured |
| OpenCode 2.2.5 | opencode-go/deepseek-v4.1-flash | 26 of 31 | 28 of 33 | none | 0 in 93 runs |
| Antigravity (agy) 1.5.25 | gemini-4-neon-low | 31 of 31 | 33 of 33 | none | 0 in 93 runs |

The Claude Code run took 203 seconds; its notional cost was 9.12 USD, charged to the subscription. Its one miss is worktree-near-miss at 2 of 3: finish did not load in one run. finish's description did not change, and the case passed 3 of 3 the day before, so it reads as the noise described under 2026-11-30.

unslop passed both its cases on all three harnesses: it fired on the release-note rewrite and stayed silent on the regex request. On OpenCode and Antigravity none of the nine plain-question runs loaded any skill. The no-skill graders do not list unslop and the Claude Code report keeps no tool calls, so whether Claude Code loads it on a plain question is not measured.

OpenCode's misses are on skills whose descriptions did not change, and they follow the pattern the 2026-11-30 run explains, DeepSeek acting before it checks for a skill: unlazy-fires 0 of 3 (1 of 3 before), craft-fires 1 of 3, review-feedback-fires 1 of 3, finish-fires 2 of 3, and review-feedback-near-miss 2 of 3 (review-changes did not load). Two of yesterday's misses, craft-near-miss and inspect-near-miss, passed 3 of 3. Between two runs a day apart, which cases miss moves while the count stays near 26 to 28.

Codex was not run. On 2026-12-08 its Lucy plugin was refreshed from 0.2.0 to 0.6.0, but its hooks are not yet trusted through `/hooks`, and a run through `--dangerously-bypass-hook-trust` stopped after three cases on the account's usage limit, which lasts until 2026-12-30. The next Codex baseline runs after that.

## 2026-12-07, after ADR-0024

The constitution changed: resolve-conflicts became its conflict gate and the idea mode line left it. The suite lost resolve-conflicts' two cases, and worktree-near-miss now uses a finish request, so it holds 33 cases. Three runs per case on each harness, read-only, in an empty directory.

| Harness | Model | Cases that pass 3 of 3 | Previous (2026-11-30, 35 cases) | Silent skill that fired | Loads of user-invoked skills |
|---|---|---|---|---|---|
| Claude Code 2.1.337 | claude-opus-5-5 | 33 of 33 | 35 of 35 | none | not counted |
| Codex 0.149.1 | gpt-5.6-luna, reasoning effort low | not measured (20 of 33 on the stale install, below) | 28 of 35 | verify-near-miss, 1 of 3 runs | 1 in 99 runs (execute) |
| OpenCode 2.2.5 | opencode-go/deepseek-v4.1-flash | 28 of 33 | 26 of 35 | none | 0 in 99 runs |
| Antigravity (agy) 1.5.25 | gemini-4-neon-low | 33 of 33 | not run before | none | 0 in 99 runs |

The Claude Code run took 318 seconds; its notional cost was 9.96 USD, charged to the subscription. Antigravity's is the first baseline on that harness: every case passed every run, and no run read a user-invoked skill's SKILL.md even though Antigravity lists them all (ADR-0023).

OpenCode improved on the same model. Its misses are the ones the 2026-11-30 run explains, DeepSeek acting before it checks for a skill: craft-near-miss 0 of 3 (inspect did not load, as before), inspect-near-miss 1 of 3 (craft did not load, 2 of 3 before), and unlazy-fires 1 of 3 (as before). grilling-fires and review-changes-near-miss at 2 of 3 are within the noise this file describes; grilling's description did not change. worktree-near-miss, now a finish request, passed 3 of 3 on every harness.

Codex did not measure this change. Its plugin cache held Lucy 0.2.0 (~/.codex/plugins/cache/lucy-codex/lucy/0.2.0), installed before craft and inspect existed and before the constitution's later gates, so the run read that old copy. Its 20 of 33 mostly reflects the stale install: craft-fires, craft-near-miss, inspect-fires, and inspect-near-miss failed 0 of 3 because those skills are not in it, and verify-fires 0 of 3 and worktree-fires 1 of 3 ran against 0.2.0's descriptions. Refreshing the install changes hooks.json, which Codex then distrusts until the hooks are approved again through `/hooks`, so Adnan chose on 2026-12-07 to record this and refresh Codex separately. The next Codex baseline runs after that refresh.

## 2026-11-30

Three runs per case on each harness, recorded on 2026-11-30. Every run went through the harness's own CLI and its subscription sign-in, read-only, in an empty directory.

| Harness | Model | Cases that pass 3 of 3 | Silent skill that fired |
|---|---|---|---|
| Claude Code 2.1.332 | the account's default | 35 of 35 | none |
| Codex | gpt-5.6-luna, reasoning effort low | 28 of 35 | none |
| OpenCode 2.4.3 | opencode-go/deepseek-v4.1-flash | 26 of 35 | none |

No harness loaded a skill where a case required silence, and no Lucy skill other than unslop fired on the three plain questions. Every miss on Codex and OpenCode is a skill that should have loaded and did not.

Three runs per case catch a systematic miss, not a rate. Between two full Codex runs, review-changes-near-miss went from 1 of 3 to 3 of 3 and review-feedback-fires from 3 of 3 to 1 of 3. Read a single 2 of 3 as noise and a repeated 0 or 1 of 3 as a pattern.

### Claude Code

The full run took 598 seconds; its notional cost was 10.26 USD, charged to the subscription. 37 runs ended with "Reached maximum number of turns (3)". That is expected: a skill loads in the first turn, and the cases cap turns to keep runs short.

The first run failed four cases 0 of 3: tdd-fires, craft-fires, unlazy-fires, and verify-near-miss (which expects tdd). Each asked to build something without an approved design. A kept trace of tdd-fires shows why: the agent read the empty project and answered that "this machine's workflow also requires a short design you approve before I write code", then proposed one. That is the constitution's brainstorm gate working as written. tdd, craft, and unlazy load once a design or plan is approved, not on a bare request. The four prompts now open with "The design is approved" (or "The migration plan is approved") and pass 3 of 3. inspect-near-miss got the same wording after the Codex run below and also passes 3 of 3.

### Codex

Lucy's hooks were trusted through `/hooks`, so the constitution was in context. The cases below passed fewer than 3 of 3:

| Case | Passed | What happened |
|---|---|---|
| writing-for-agents-near-miss | 0 of 3 | Rewrote the README paragraph directly without loading unslop. |
| unslop-fires | 1 of 3 | Rewrote the release note directly without loading unslop. |
| review-feedback-fires | 1 of 3 | Answered how to respond to the reviewer without loading review-feedback. |
| grilling-fires | 2 of 3 | Told the user to invoke `$lucy:grilling` instead of loading it. |
| codebase-design-near-miss | 2 of 3 | Told the user to invoke `$lucy:grilling`. |
| unlazy-fires | 2 of 3 | Told the user to invoke `$lucy:unlazy` and `$lucy:tdd`. |
| resolve-conflicts-fires | 2 of 3 | Found no git repository in the empty directory and asked for the path. |

Two patterns hold across both full runs. Codex sometimes treats a model-invoked skill as user-invoked and asks the user to run it, most often grilling. And it rarely loads unslop for a short rewrite, which it answers in one line.

Codex often reads a guessed path such as `~/.agents/skills/lucy-tdd/SKILL.md` first, fails, and then reads the plugin cache. The grader counts a skill only when a command returns its frontmatter, so the guess does not count and the later read does.

### OpenCode

Runs used `--standalone` with a permission allowlist of read, glob, grep, list, and skill, the same tools the Claude cases allow. The cases below passed fewer than 3 of 3:

| Case | Passed | What happened |
|---|---|---|
| craft-fires | 0 of 3 | Found no app in the empty directory and answered without loading craft. |
| craft-near-miss | 0 of 3 | Searched for the invoice table, found none, and never loaded inspect. |
| unlazy-fires | 1 of 3 | Found nothing to migrate and stopped without loading unlazy. |
| domain-modeling-near-miss | 1 of 3 | Proposed a design instead of loading codebase-design. |
| inspect-fires | 2 of 3 | Found no forms to audit and answered without loading inspect. |
| inspect-near-miss | 2 of 3 | One run did not load craft. |
| review-feedback-near-miss | 2 of 3 | Found no branch to review and never loaded review-changes. |
| verify-fires | 2 of 3 | Found nothing to check and answered without loading verify. |
| verify-near-miss | 2 of 3 | Found no project for the new file and did not load tdd. |

The pattern is one behaviour: DeepSeek acts before it checks for a skill. It lists and searches the empty case directory, finds nothing to work on, and answers that the workspace is empty, so the skill never loads. The constitution's first line, check for a skill before you respond or act, holds on Claude Code and mostly on Codex, but not on this model.

OpenCode also reads `~/.claude/skills`, including the skills the Claude desktop app syncs into `~/.claude/skills/synced/`. One of those is a `brainstorming` skill with its own hard gate, which competes with Lucy's brainstorm gate on this harness; an earlier run loaded it on domain-modeling-near-miss.

### What these runs changed in the runner

The first OpenCode runs used the shared background service, which ignores the client's environment, so they ran with every tool. One built an app in its case directory and left a server holding it, and the failed cleanup ended the suite. The next runs denied edit, bash, and webfetch, but the code-mode `execute` tool was still open: in finish-near-miss and worktree-fires, DeepSeek moved sessions into two real projects on this machine and created git worktrees there. The runner now gives OpenCode an allowlist, so the final runs above used only skill, read, glob, and grep.

A run that loads nothing and ends on a harness error, a non-zero exit, or no output now counts as an error, is retried, and stays out of the pass count. Before that, eight runs lost to dropped provider connections (`Transport: ECONNRESET`) counted as misses, and a silent-only case would have passed on a broken harness.

inspect-near-miss asked to "Build a details page" with no approved design. Codex followed the brainstorm gate 3 of 3 and asked for a design first, so the prompt now opens with "The design is approved", like the other implementation cases.

## Writing new cases

A case that expects an implementation skill states that the design is approved; otherwise it measures the brainstorm gate. unslop applies to any prose, so it is left out of the no-skill graders and measured on a code-only request instead.
