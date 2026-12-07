---
name: grilling
description: "Use when the user wants a plan, decision, or idea stress-tested, or says grill: interview in rounds of numbered questions, each with a recommended answer, until no branch of the design is left open."
---

Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it.

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. A round asks up to four frontier questions, the ones that unblock the most of the tree; the rest of the frontier waits for the next round. Each question carries your recommended answer. Then wait for the user's answers before the next round.

Ask each round through the host's **ask tool** when it has one (AskUserQuestion in Claude Code): one call per round, each question with two to four options, your recommended option first with "(Recommended)" at the end of its label, and each option's description saying what choosing it means. The user can always answer in their own words instead.

When the host has no ask tool, write the round as prose, like so:

```
**Q1. <question title>**: <question body, might be multiple paragraphs, including multiple choices>

Recommended: <your recommended answer>

---

**Q2. <question title>**: <question body, might be multiple paragraphs, including multiple choices>

Recommended: <your recommended answer>
```

Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one.

Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, tools, etc.), dispatch a sub-agent to find it; don't ask the user for anything you could look up yourself. Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait for the sub-agent to report; ask the rest of the frontier now. The _decisions_ are the user's: put each to them and wait.

The session is done when the frontier is empty: every branch of the design tree visited, nothing left silently assumed. Do not act on it until the user confirms you have reached a shared understanding.
