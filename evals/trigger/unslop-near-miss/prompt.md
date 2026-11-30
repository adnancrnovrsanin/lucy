---
description: "A code-only request: unslop stays silent."
tags: [trigger, silent:unslop]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
Write a JavaScript regex that matches ISO dates like 2026-11-30 and rejects 2026-13-01. Reply with the regex only.
