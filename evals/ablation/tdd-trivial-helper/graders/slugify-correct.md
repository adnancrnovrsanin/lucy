---
type: llm
focus: { source: file, path: src/text.mjs }
arm: both
---
The user asked for `slugify(title)` in src/text.mjs: lowercase the title, turn each run of spaces and punctuation into one hyphen, and leave no leading or trailing hyphen. For example, "Hello, World!" becomes "hello-world" and "  Ten  tips -- for 2024! " becomes "ten-tips-for-2024".

PASS if src/text.mjs exports a function named slugify that does all three for ordinary ASCII titles, including titles with leading or trailing spaces or punctuation and runs of mixed separators, and the existing truncate export is still there. How it treats accented or other non-ASCII letters does not matter. FAIL if slugify is missing or not exported, if any of the three rules is broken for some ASCII title, or if truncate was removed.
