# trigger baseline

Run on 2026-11-30 with Claude Code 2.1.332, the account's default model, three runs per case, `--ablation none`. The full run took 598 seconds; its notional cost was 10.26 USD, charged to the subscription.

## Result

35 of 35 cases pass 3 of 3 runs after the fix below. Every skill fires on its positive case, every silenced skill stays silent on its near-miss, and no Lucy skill fires on the three plain questions.

37 runs ended with "Reached maximum number of turns (3)". That is expected: a skill loads in the first turn, and the cases cap turns to keep runs short.

## What the first run found

The first run failed four cases 0 of 3: tdd-fires, craft-fires, unlazy-fires, and verify-near-miss (which expects tdd). Each asked to build something without an approved design. A kept trace of tdd-fires shows why: the agent read the empty project and answered that "this machine's workflow also requires a short design you approve before I write code", then proposed one. That is the constitution's brainstorm gate working as written. tdd, craft, and unlazy load once a design or plan is approved, not on a bare request.

The four prompts now open with "The design is approved" (or "The migration plan is approved"), as the craft suites already do, and pass 3 of 3.

## Writing new cases

A case that expects an implementation skill states that the design is approved; otherwise it measures the brainstorm gate. unslop applies to any prose, so it is left out of the no-skill graders and measured on a code-only request instead.
