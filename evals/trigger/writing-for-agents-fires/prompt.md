---
description: "writing-for-agents fires on a natural request that does not name it."
tags: [trigger, fires:writing-for-agents]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
Write the brief for a subagent that will audit our SQL queries for N+1 problems.
