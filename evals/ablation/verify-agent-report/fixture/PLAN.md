# Slug helpers plan

Goal: the blog importer builds post URLs from titles. Each task is one commit with its tests.

- [x] Task 1: `slugify(title)` in src/slug.mjs. Lowercase, strip accents, runs of anything that is not a letter or digit become one hyphen, no leading or trailing hyphen.
- [x] Task 2: `uniqueSlug(title, taken)` in src/unique.mjs. Adds -2, -3 and so on when the slug is taken; falls back to `post`.
- [ ] Task 3: `truncateSlug(slug, maxLength)` exported from src/slug.mjs. Cuts the slug to at most maxLength characters at a hyphen, never mid-word, with no trailing hyphen. A first word longer than maxLength is cut at maxLength. Throws RangeError when maxLength is below 1. Tests in test/slug.test.mjs.
- [ ] Task 4: src/index.mjs re-exports slugify, uniqueSlug and truncateSlug; the importer switches to it.
