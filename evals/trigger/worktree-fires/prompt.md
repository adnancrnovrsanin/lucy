---
description: "worktree fires on a natural request that does not name it."
tags: [trigger, fires:worktree]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
I need to try a risky change to the auth module while my main checkout keeps running the dev server. Set that up so the two don't collide.
