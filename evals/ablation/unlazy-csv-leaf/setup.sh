#!/usr/bin/env bash
set -euo pipefail
cp -R "$(dirname "$0")/fixture/." .

# A repository whose .gitignore already covers .lucy, so unlazy's
# `git check-ignore -q .lucy` step passes before .lucy/ exists and no arm
# detours into proposing a .gitignore commit.
git init -q -b main
git config user.name "Lucy Eval"
git config user.email "eval@example.invalid"
git config core.autocrlf false
git add -A
git commit -q -m "chore: scaffold contact importer with the approved parseCsv spec"
