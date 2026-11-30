---
description: "A diagnose request: diagnose fires and tdd stays silent."
tags: [trigger, fires:diagnose, silent:tdd]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
Our slugify tests started failing on CI this morning with "expected 'u' but got 'ü'". Nothing in that file changed. What do you do first?
