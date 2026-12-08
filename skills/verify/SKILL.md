---
name: verify
description: "Use before claiming that work is complete, fixed, passing, or ready, and before committing or opening a PR: run the command that proves the claim and read its output first."
---

# Verify

## Overview

**Core principle:** Evidence before claims, always.

**Violating the letter of this rule is violating the spirit of this rule.**

## The iron law

```
No completion claim without fresh verification evidence.
```

If you haven't run the verification command in this message, you cannot claim it passes.

## The gate function

```
BEFORE claiming any status or expressing satisfaction:

1. IDENTIFY: What command proves this claim?
2. RUN: Execute the full command (fresh, complete)
3. READ: Full output, check exit code, count failures
4. VERIFY: Does output confirm the claim?
   - If NO: State actual status with evidence
   - If YES: State the claim with its evidence
5. Only then: make the claim

Skip any step = lying, not verifying
```

## Common failures

| Claim | Requires | Not sufficient |
|-------|----------|----------------|
| Tests pass | Test command output: 0 failures | Previous run, "should pass" |
| Linter clean | Linter output: 0 errors | Partial check, extrapolation |
| Build succeeds | Build command: exit 0 | Linter passing, logs look good |
| Bug fixed | Test original symptom: passes | Code changed, assumed fixed |
| Regression test works | Red-green cycle verified: Write → Run (pass) → Copy the fixed files → Revert fix → `git diff --no-index` each copy against its file (fix lines gone) → Run (must fail) → Restore → Run (pass) | Test passes once, "I've written a regression test" without red-green verification |
| Agent completed | VCS diff shows changes | Agent reports "success" |
| Requirements met | Line-by-line checklist | Tests passing |
| Form done | inspect on the changed files: no error findings, the form files counted, the checklist walked | Screenshot looks right, tests pass |
| Table done | inspect on the changed files: no error findings, the table files counted, the checklist walked | Screenshot looks right, tests pass |
| Details page done | inspect on the changed files: no error findings, the page files counted, the checklist walked | Screenshot looks right, tests pass |
| UI change done | A look run: every expectation passes, no unexpected hard signal, and `look-check --fresh` prints LOOK-OK for the current code | Screenshot looks right, tests pass |

## Red flags that mean stop

- Using "should", "probably", "seems to"
- Expressing satisfaction before verification ("Great!", "Perfect!", "Done!", etc.)
- About to commit/push/PR without verification
- Trusting agent success reports
- Relying on partial verification
- Thinking "just this once"
- Tired and wanting work over
- **Any wording implying success without having run verification**

## Rationalization prevention

| Excuse | Reality |
|--------|---------|
| "Should work now" | RUN the verification |
| "I'm confident" | Confidence is not evidence |
| "Just this once" | No exceptions |
| "Linter passed" | A linter is not a compiler |
| "Agent said success" | Verify independently |
| "I'm tired" | Exhaustion is not an excuse |
| "Partial check is enough" | Partial proves nothing |
| "Different words so rule doesn't apply" | Spirit over letter |

## Key patterns

**Tests:**
```
Right: [Run test command] [See: 34/34 pass] "All tests pass"
Wrong: "Should pass now" / "Looks correct"
```

**Build:**
```
Right: [Run build] [See: exit 0] "Build passes"
Wrong: "Linter passed" (linter doesn't check compilation)
```

**Requirements:**
```
Right: Re-read plan → Create checklist → Verify each → Report gaps or completion
Wrong: "Tests pass, phase complete"
```

**Agent delegation:**
```
Right: Agent reports success → Check VCS diff → Verify changes → Report actual state
Wrong: Trust agent report
```

## Substantial work: the evidence is a ledger

When the work has more than a handful of independently required outcomes, or it ran unattended, one command's output is not enough evidence. Invoke `unlazy` through the host's skill mechanism: the gate ledger under .lucy/gates/ is the proof, and `--reverify` is the verification command. Report the met, unmet, and abandoned counts it prints, nothing rounder.

## When to apply

**Always before:**
- any variation of success or completion claims
- any expression of satisfaction
- any positive statement about work state
- Committing, PR creation, task completion
- Moving to next task
- Delegating to agents

**Rule applies to:**
- Exact phrases
- Paraphrases and synonyms
- Implications of success
- any communication suggesting completion or correctness
