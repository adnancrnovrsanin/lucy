# Inspect skill and reviewers design

Date: 2026-10-27
Status: as built. Approved by Adnan in chat on 2026-10-27; the forms reviewer shipped in plugin version 0.4.0, and the tables (0.5.0) and details page (0.6.0) reviewers followed in the shape this spec set.

Builds on the craft skill (ADR-0008). Decision record: docs/adr/0009-inspect-skill-for-reviewers.md. The repo checks that cover inspect are recorded in ADR-0014.

## Problem statement

Craft tells an agent how to build a form well and ends with a proof step, but assessment had no home of its own. The checklist and the scan sat inside craft, review-changes reached them through one line, and there was no way to ask "check every form in this app" at all. Adnan wanted quality assessment as a separate concern in Lucy: specialized reviewers that the AI calls on its own and that he can call by hand, which judge an implementation against the factors of its area and send each finding back to the playbook that fixes it.

## Solution

A model-invoked `inspect` skill holds Lucy's reviewers. Forms was the first; tables and details pages now sit beside it. By default inspect checks the current diff; on request it checks a named scope such as every form in the app. It runs the scan, walks the area's checklist through a reviewer, and reports findings that each point at the craft section that fixes them. The scan and the forms checklist moved from craft to inspect, so craft says how to build and inspect says how to judge. review-changes calls inspect when a diff touches a reviewer's area, and every craft playbook's proof step invokes inspect instead of running its own checks.

## User stories

1. As Adnan, I want quality assessment to live apart from build guidance, so that each concern has one home.
2. As Adnan, I want `/inspect` to review my current diff with every reviewer whose area it touches, so that a quick check needs no arguments.
3. As Adnan, I want `/inspect` with a scope ("all forms", "forms in app/checkout"), so that I can audit existing code, not only new changes.
4. As Adnan, I want the AI to call inspect on its own when review-changes reviews a diff that touches a reviewer's area, so that planned and autonomous work gets inspected without me asking.
5. As Adnan, I want craft's proof step to hand off to inspect, so that building and judging use the same factors.
6. As Adnan, I want every finding to name the factor or rule, the location, the severity, and the craft section that fixes it, so that fixing is a lookup, not a search.
7. As Adnan, I want inspect to report and propose, and the fix to happen by applying the playbook with my approval when I am at the keyboard, so that the reviewer stays independent of the code it judges.
8. As Adnan, I want findings to go straight back to the caller when craft's proof step, execute, or review-changes called inspect, so that autonomous runs and a playbook's own proof step do not stop to ask.
9. As Adnan, I want a scope with more than one item to be scanned in full, counted, and confirmed before inspect spends tokens on per-item reviews, so that a large audit is deliberate.
10. As Adnan, I want the diff or a single item reported in the conversation, and a scope with more than one item also written to a file in the working area, so that a long audit can be worked through over time.
11. As Adnan, I want new reviewers to be addable as a directory and a table row, with or without a craft playbook, so that QA grows without new skill slots.
12. As a Codex user of Lucy, I want inspect to work there too.

## Architecture

**The inspect skill** is the entry point. Its interface is its description and three steps: choose the scope, run the checks, report. Scope is the diff by default, or the area and paths the user names. Each reviewer is a directory under the skill named after its area (forms/, tables/, details/), holding a checklist and a reviewer prompt. The skill's reviewer table maps each area to its directory and says a file is in the area when `scan.mjs --inventory <area>` lists it, so the area test lives in code, not in file patterns.

**The scan**, skills/inspect/scripts/scan.mjs, moved from craft with its behavior, exit codes, and report format unchanged, and gained one flag, `--inventory <area>`, which prints the files that belong to an area instead of scanning them. For forms that is every file that passes the scan's form-file test; library files under components/ui/ are left out, and directories whose name starts with a dot are never read. The flag takes `--base`, `--all`, paths, and `--json` like a scan, and exits 2 on an unknown area or an unreadable file. The scan stays dependency-free. Its suppression comment was renamed to `inspect-ignore`. Rules are grouped per area under scripts/rules/forms/, tables/, and details/; each forms rule carries a fix-by pointer from scripts/rules/forms/fix-by.mjs, and its free-text `ref` field stays a source citation, distinct from the pointer that routes the fix.

**A reviewer** is a checklist plus a reviewer prompt. The forms reviewer, the first, is the checklist moved from craft with a stable id and a fix-by pointer on every item, plus forms/reviewer.md: the steps of one form's review, with bracketed values to fill. The reviewer prompt defines how to fill them: `[STACK LINE]` is the output of `scan.mjs --stack` run from the directory of the package.json nearest the form's files, and `[SCAN FINDINGS]` is the scan findings whose path is one of the form's files, or "none". The steps read the form and its data model, read the craft stack note for the stack, walk every checklist item (deciding `[static]` items from the code and reporting `[browser]` items as "Not verified" unless the app can run), and report each failure with its pointer, skipping one the scan already reported on the same line. The tables and details reviewers follow the same shape.

**Craft** keeps its core, its playbooks, their references, and their stack notes. Its stack detection calls the scan through the sibling skill directory (`<craft directory>/../inspect/scripts/scan.mjs --stack`), which resolves the same way under symlinked skills and under a plugin install. Each playbook's proof step invokes inspect on the changes, and that invocation is the step: reading inspect's files or running the scan by hand does not replace it.

Data flow, the diff or a scope with one item: inspect runs the scan on the scope, runs `--inventory <area>` for each area over the same scope, groups the listed files into items (the files of one form, one table, or one details page belong together), and reviews each item in the current context by following steps 1 to 4 of its area's reviewer, so the same factors are walked on every path. Data flow, a scope with more than one item: inspect runs the same scan and inventories, says how many items it found in each area, and asks before reviewing them. On a yes it invokes writing-for-agents, dispatches one review subagent per item (at most four at a time) with the area's reviewer filled in, merges their reports with the scan's, writes the inspection file, and reports in chat. When the user declines, it reports the scan findings only.

Error handling: a scan exit of 1 means error findings, which are reported; it is not a tool failure. An exit of 2 with a "not scanned" list means those files could not be read, and they are reported as "not inspected", never as a pass. An exit of 2 with a usage message, such as no git repository for the diff, means the scope needs naming, and inspect asks for one. An item whose review did not come back is "not inspected" too.

## Implementation decisions

- Skill name `inspect`, model-invoked. It is the sixteenth tier 2 skill and later reviewers share its slot (ADR-0009). PROVENANCE.md's Tier section records why it is model-invoked.
- Description, under the 300-character limit, now naming all three areas: "Use when reviewing or checking an implementation against Lucy's quality factors, a diff by default or a named scope such as all forms, all tables, or all details pages: run the scan, walk the reviewer, route findings to the playbook that fixes them."
- Moved from craft: scripts/ (scan, libraries, rules) and tests/ (with fixtures) to skills/inspect/scripts/ and skills/inspect/tests/, and forms/checklist.md to skills/inspect/forms/checklist.md. Craft keeps no scan, tests, or checklist of its own. Craft's PROVENANCE and LICENSE keep the entries for material that stayed; inspect's PROVENANCE and LICENSE cover what moved, including the WHATWG BSD notice for the autofill token data and every rule source, and its attribution lines name the craft files they cover with the skills/craft/ prefix.
- New in inspect at the split: SKILL.md (scope, checks, report, suppressions, reviewer table), forms/reviewer.md, agents/openai.yaml, the checklist ids, the fix-by pointers, and the `--inventory` flag with tests.
- Finding format, shared by scan and reviewer: id (scan rule id or checklist item id), `file:line`, severity (error, warning, or info), the problem in one sentence, and a "fix by" pointer of the form `craft/<file>.md#<heading-slug>`. A checklist failure the scan already reported on the same line is listed once, under the scan rule. After the findings, the report lists every checklist item marked "Not verified".
- The diff or a scope with one item is reported in the conversation, or in the review that called inspect. A scope with more than one item is also written to `inspections/<YYYY-MM-DD>-<area>.md` in the project's working area: one section per item, the scan summary, every "Not verified" item, and every "not inspected" entry. A single item gets no file, because the file exists for long audits and one item is not one. The working area gained `inspections/`, recorded in ADR-0005 and in the constitution's list; before its first write inspect makes sure the working area is git-ignored, as ADR-0005 requires.
- Fixes: in an interactive session inspect lists what it would fix and waits for a yes, then fixes by applying the sections the pointers name through craft. When craft's proof step, execute, or review-changes called it, it returns the findings without waiting, and the caller fixes them in its own flow. Without that exemption craft's proof step would stall or loop on its own call.
- Suppression comment renamed from `craft-scan-ignore` to `inspect-ignore`, with the same rules: a reason is required, on the same line or the line above, and a suppression without a reason is itself an error finding. Inspect reports every suppression with its reason.
- Lucy wiring: review-changes' code reviewer invokes inspect on the diff with the review's base when the diff touches an area in the reviewer table, and an error finding is Critical. verify has a "done" row per area that names inspect. execute's implementer prompt invokes inspect for form, table, or details page work and puts its summary in the report. plan makes an inspect run on the changed files part of the check of every task that builds a form, table, or details page. The lucy router, README, AGENTS.md (the ceiling of sixteen, and the rule that a new reviewer joins inspect), CONTEXT.md (Inspect, Reviewer, Inspection, Scan rule, Fix-by pointer), and the skill system spec carry their lines.
- No new constitution gate: the AI reaches inspect through review-changes and craft, and the user through `/inspect` (ADR-0009).

## Testing decisions

- The moved scan tests run from inspect's directory with `node --test "skills/inspect/tests/*.test.mjs"`, and the rule self-test with `node skills/inspect/scripts/scan.mjs --self-test`. Both are steps of `node scripts/check-all.mjs` (`--only inspect,inspect-scan`, ADR-0014).
- `--inventory`: a fixture project with form files, non-form files, a components/ui library file, and a hidden directory; the output lists exactly the form files outside the library and hidden directories. An unknown area exits 2, and so does an inherited object name such as `constructor`, because the known areas are checked with `Object.hasOwn`.
- The suppression rename: the suppression tests use `inspect-ignore`, and a test checks that a `craft-scan-ignore` comment no longer suppresses.
- Fix-by pointers: tests check that the forms fix-by map covers exactly the forms rules, that every rule's and every checklist item's pointer resolves to an existing craft heading, that checklist ids are unique, and that fix texts name no document path. AGENTS.md records the consequence: renaming a craft heading a pointer names breaks these tests.
- Layout: tests check that craft's SKILL.md runs the stack command through the sibling inspect directory and that the scan exists there, that craft keeps no scan, tests, or checklist, and that each craft playbook proves through inspect.
- Evals, run by hand: evals/inspect/ holds seeded-raw-date, where a diff adds a booking form with a native date input and `inspect my changes` must fire inspect, report `raw-date-input` with the pointer to craft's field map dates section, and leave the file unchanged; and not-a-review, where an explanation request must not fire inspect. The craft eval suites carry an inspect-ran grader that checks for the Skill invocation, and evals/trigger/ holds inspect's fires and near-miss cases.
- The validators AGENTS.md requires: check-skill, both strict plugin validates, and the Codex and OpenCode validators, all run by check-all.

## Out of scope

- Further reviewers such as accessibility, security, or performance; the tables and details reviewers came later from their own specs.
- Fixing findings inside inspect.
- Cross-file enum detection in the scan; the `enum-controls` checklist item covers it by hand.
- Running eval cases in CI.
