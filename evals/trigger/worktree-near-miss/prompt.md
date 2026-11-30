---
description: "A resolve-conflicts request: resolve-conflicts fires and worktree stays silent."
tags: [trigger, fires:resolve-conflicts, silent:worktree]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
`git rebase main` stopped with conflicts in src/api/client.ts and package-lock.json. Sort it out.
