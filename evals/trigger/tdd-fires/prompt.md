---
description: "tdd fires on a natural request that does not name it."
tags: [trigger, fires:tdd]
runs: 3
max_turns: 3
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---
The design is approved: a `slugify(title)` function in src/slugify.ts that lowercases the title, strips accents, and joins the words with hyphens. Start implementing it now.
