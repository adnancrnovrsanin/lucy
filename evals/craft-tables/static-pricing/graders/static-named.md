---
type: regex
target: { source: file, path: app/pricing/page.tsx }
# The static-table branch names the table with a caption or aria-labelledby.
pattern: '<caption\b|<TableCaption\b|aria-labelledby='
match: contains
---
