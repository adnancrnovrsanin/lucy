---
description: "A verify request: verify fires and diagnose stays silent."
tags: [trigger, fires:verify, silent:diagnose]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
I changed the HTTP client's retry delay from 1s to 2s, like the ticket asked. Can I tell the team it's done?
