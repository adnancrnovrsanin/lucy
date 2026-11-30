---
description: "A tdd request: tdd fires and verify stays silent."
tags: [trigger, fires:tdd, silent:verify]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
The design is approved: a `parseDuration` helper in src/duration.ts that turns ISO 8601 durations like PT1H30M into seconds. Implement it now.
