---
description: "A codebase-design request: codebase-design fires and domain-modeling stays silent."
tags: [trigger, fires:codebase-design, silent:domain-modeling]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
The notifications module exposes twelve functions and every caller has to know about its retries. Help me redesign its interface so it's easier to test.
