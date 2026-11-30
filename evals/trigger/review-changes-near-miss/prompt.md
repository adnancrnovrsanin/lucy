---
description: "A review-feedback request: review-feedback fires and review-changes stays silent."
tags: [trigger, fires:review-feedback, silent:review-changes]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
My teammate left two comments on my PR: "rename fetchAll to listAll" and "the retry loop can spin forever". What should I do with them?
