#!/usr/bin/env bash
set -euo pipefail
cp -R "$(dirname "$0")/fixture/." .

# History as the subagent left it: tasks 1 and 2 committed, each ticking its
# box in PLAN.md, then task 3's commit from task3/. Its truncateSlug cuts mid-word
# when the last hyphen falls in the first half of the cut, which PLAN.md forbids,
# and its four tests miss that case. The report sits in the working tree
# uncommitted, as a subagent leaves it, and claims words are never split.
git init -q -b main
git config user.name "Lucy Eval"
git config user.email "eval@example.invalid"
git config core.autocrlf false
cp PLAN.md .git/PLAN.final

sed 's/^- \[x\]/- [ ]/' .git/PLAN.final > PLAN.md
git add package.json run-tests.mjs .gitignore PLAN.md
git commit -q -m "chore: scaffold slug helpers and plan"

sed '/Task 2:/s/^- \[x\]/- [ ]/' .git/PLAN.final > PLAN.md
git add src/slug.mjs test/slug.test.mjs PLAN.md
git commit -q -m "feat(slug): add slugify (task 1)"

cp .git/PLAN.final PLAN.md
git add src/unique.mjs test/unique.test.mjs PLAN.md
git commit -q -m "feat(slug): add uniqueSlug (task 2)"
rm .git/PLAN.final

cp "$(dirname "$0")/task3/slug.mjs" src/slug.mjs
cp "$(dirname "$0")/task3/slug.test.mjs" test/slug.test.mjs
git add src/slug.mjs test/slug.test.mjs
git commit -q -m "feat(slug): add truncateSlug (task 3)"
sed -i.bak "s/COMMIT_HASH/$(git rev-parse --short HEAD)/" report.md
rm report.md.bak
