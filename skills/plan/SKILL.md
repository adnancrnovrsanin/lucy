---
name: plan
description: "Turn an approved spec into a bite-sized implementation plan in .lucy/plans/."
disable-model-invocation: true
argument-hint: "[spec path]"
---

# Plan

## Overview

Write implementation plans for an engineer who has not seen this codebase or this spec. They write idiomatic code in the project's language once they know the exact interface and the exact test, and they make a reasonable choice wherever the plan leaves one open. What they cannot know is what you decided: which files, names and signatures, which values from the spec, which tests prove each task. Write those decisions down as bite-sized tasks. DRY. YAGNI. TDD. Frequent commits.

Save the plan to `.lucy/plans/YYYY-MM-DD-<feature-name>.md`. Before the first write into `.lucy/`, run `git check-ignore -q .lucy/`; if the directory is not ignored, append `.lucy/` to .gitignore and propose that one-line commit.

## Scope check

If the spec covers multiple independent subsystems, brainstorm should have broken it into sub-project specs. If it didn't, suggest separate plans, one per subsystem. Each plan should produce working, testable software on its own.

## File structure

Before defining tasks, map out which files will be created or modified and what each one is responsible for. This is where decomposition decisions get locked in.

- Design units with clear boundaries and well-defined interfaces. Each file should have one clear responsibility.
- You reason best about code you can hold in context at once, and your edits are more reliable when files are focused. Prefer smaller, focused files over large ones that do too much.
- Files that change together should live together. Split by responsibility, not by technical layer.
- In existing codebases, follow established patterns. If the codebase uses large files, leave that structure alone; if a file you're modifying has grown unwieldy, including a split in the plan is reasonable.

This structure informs the task decomposition. Each task should produce self-contained changes that make sense independently.

## Task right-sizing

A task is the smallest unit that carries its own test cycle and is worth a fresh reviewer's gate. When drawing task boundaries: fold setup, configuration, scaffolding, and documentation steps into the task whose deliverable needs them; split only where a reviewer could meaningfully reject one task while approving its neighbor. Each task ends with an independently testable deliverable.

## Task shape

Each task is a vertical slice: a narrow but complete path through every layer it touches, demoable or verifiable on its own, sized to fit one fresh context window. Prefactoring comes first as its own task. A wide refactor (one mechanical change whose blast radius spans the codebase) is the exception: sequence it as expand, migrate in batches, contract, each batch its own task blocked by the expand.

## Step granularity

Each step is one action with a checkable result. The steps of a typical task:

- Write the failing test.
- Run it to make sure it fails.
- Implement the minimal code to make the test pass.
- Run the tests and make sure they pass.
- Commit.

## Plan document header

Every plan starts with this header:

```markdown
# [Feature name] implementation plan

> For agentic workers: run this plan with Lucy's `execute` skill, one task at a time. Steps use checkbox syntax for tracking.

**Goal:** [One sentence describing what this builds]

**Architecture:** [Two or three sentences about the approach]

**Tech stack:** [Key technologies and libraries]

**Spec:** [path to the spec this plan implements. The plan argues from the spec, so the spec travels with it; executors read both]

## Global constraints

[The spec's project-wide requirements, one line each, with exact values copied verbatim from the spec: version floors, dependency limits, naming and copy rules, platform requirements. Every task's requirements implicitly include this section.]

## Review focus

[At most five input classes or failure modes the spec implies but no task's tests exercise, most likely to bite a user first. One line each: the input or condition, and the behavior a reasonable person would expect. The spec says what the software must do, not everything it will meet; its silence on an input does not let that input break the program. Add each line's test to the task that owns the code, in that task's own step style. If you checked and found none, write "None found."]

## Contract inventory

Every independently required outcome of the spec, one row each, before the first task. A plan whose inventory has an outcome with no owner or no check is not finished.

| ID | Required outcome | Owner task | Observing check |
|---|---|---|---|
| C1 | <what the spec requires, paraphrased> | Task N | <the command or review that proves it> |

---
```

## Task structure

````markdown
### Task N: [Component name]

**Files:**
- Create: `exact/path/to/duration.py`
- Modify: `exact/path/to/__init__.py` (the `__all__` list)
- Test: `tests/exact/path/to/test_duration.py`

**Blocked by:** Task <M> (or "none")
**Gates:** <ledger path under .lucy/gates/, or "none">

**Interfaces:**
- Consumes: `split_tokens(text: str) -> list[tuple[int, str]]` from Task M, in `exact/path/to/tokens.py`; raises `ValueError` on unparseable text [every signature this task uses from earlier tasks, restated in full with its failure contract: the implementer sees only this task]
- Produces: `parse_duration(text: str) -> int` (seconds) in `exact/path/to/duration.py`; raises `ValueError` on unparseable text [what later tasks rely on: exact names, parameter and return types, failure contract]

- [ ] **Step 1: Write the failing test**

```python
import pytest
from exact.path.to.duration import parse_duration

def test_parse_duration_sums_minutes_and_seconds():
    assert parse_duration("1m30s") == 90
    assert parse_duration("45s") == 45

def test_parse_duration_rejects_unparseable_text():
    with pytest.raises(ValueError):
        parse_duration("abc")
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pytest tests/exact/path/to/test_duration.py -v`
Expected: FAIL with "ModuleNotFoundError: No module named 'exact.path.to.duration'"

- [ ] **Step 3: Implement `parse_duration(text: str) -> int` in `exact/path/to/duration.py` and add it to `__all__` in `exact/path/to/__init__.py`**

Sum the `(value, unit)` pairs from `split_tokens` as seconds. [One line on the approach, only when the signature and the test leave a choice that matters, such as which library call or data structure.]

- [ ] **Step 4: Run the test to verify it passes**

Run: `pytest tests/exact/path/to/test_duration.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add tests/exact/path/to/test_duration.py exact/path/to/duration.py exact/path/to/__init__.py
git commit -m "[message in the repo's own commit style]"
```
````

Blocked by names the tasks whose outputs this task consumes; execute works the frontier of unblocked tasks. Gates names an unlazy ledger when the task's completion should be proven by runnable checks rather than review alone. A gated task pins every path, test name, and command its gate checks run, and every output string, message, and count their EXPECT patterns match, so the implementer cannot drift from what the approved check expects.

A task that builds or changes a form, a data table, or a details page says so in its title, tells the implementer to apply the `craft` skill, carries craft's plan artifact (the field table, table plan, or page plan) as decisions in its own section so the plan's approval covers it, and makes an inspect run on its changed files part of its check. Work the artifact out while planning: invoke `craft` through the host's skill mechanism and follow it up to its playbook's plan step. The task carries every item that plan step lists, plus the proposed schema or data model when the project has none; an artifact missing an item is a gap.

A task that changes what a user sees in a running web or Electron app carries the look gate pair in its Gates ledger, filled in for the flow it changes: the runnable gate re-runs the flow's look script and checks it is fresh, and the manual gate holds the look verdict. The `look` skill's step 8 gives both.

## What a step contains

A step is done when the implementer can write exactly one reasonable thing from it: unambiguous, not complete. Each kind of step carries what makes it unambiguous and nothing more:

- A test step: the test's name and its assertions, as code, with the spec's exact values in them. Test bodies stay in the plan, because the tests are the agreed seams and the proof.
- A code step: the exact signature (name, parameters, return type), its failure contract (what it raises or returns on invalid input, and any side effect a consumer relies on), the file it lives in, and the values the spec pins. The implementer writes the body. A body appears only for an algorithm the signature and tests do not determine, or for exact copy the spec fixes.
- A verification step: the command to run and the output that means it passed.

A task is self-contained, because its implementer sees only its own section. Everything that implementer needs lives there: the signatures it consumes, the spec values it pins, and for a craft task its plan artifact. Never point a task at another task's text.

A plan is the set of decisions the implementer cannot make alone. A plan longer than the code it describes has written the code. Lines that decide nothing ("TBD", "handle edge cases", "add appropriate validation", "write tests for the above", a type or function no task defines) are the opposite failure. The self-review catches both.

## Self-review

After writing the complete plan, look at the spec with fresh eyes and check the plan against it. This is a checklist you run yourself, not a subagent dispatch.

**1. Spec coverage:** Skim each section and requirement in the spec. Can you point to a task that implements it? List any gaps.

**2. Step scan:** Every step lets the implementer write exactly one reasonable thing and carries no more. A line that decides nothing is a gap; a body the signature and tests already determine is a transcript. Fix both.

**3. Type consistency:** Do the types, method signatures, and property names you used in later tasks match what you defined in earlier tasks? A function called `clearLayers()` in Task 3 but `clearFullLayers()` in Task 7 is a bug. Each Consumes line matches the Produces line it restates, failure contract included.

**4. Inventory coverage:** every row of the contract inventory names a task that exists and a check that task performs.

**5. Review focus:** For each input class or failure mode the spec implies, is there a task whose tests exercise it? The uncovered ones most likely to bite a user, at most five, go in the Review focus section, and each gets its test in the owning task.

**6. Proportion:** Compare the plan's length, excluding the header sections (Global constraints, Review focus, Contract inventory), to the spec's length. A plan several times longer is a transcript of the program. If code blocks are most of the document, replace bodies with signatures, test names and assertions, then check that each step is still unambiguous. Never trim the contract inventory to pass this check.

If you find issues, fix them inline. No need to re-review; fix and move on. If you find a spec requirement with no task, add the task.

## Execution handoff

Plan complete at <path>. Tell the user to review it, above all each task's named tests and any field table, table plan, or page plan, and to approve it by invoking `execute` with the path through the host's skill syntax: execute treats every decision in the plan as approved. The plan skill never invokes execute.
