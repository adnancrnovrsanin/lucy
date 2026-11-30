---
description: "review-feedback fires on a natural request that does not name it."
tags: [trigger, fires:review-feedback]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
A reviewer says my cache layer has a race between get and set and wants a mutex around every call. How should I respond to that?
