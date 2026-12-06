# Task 3 report

Status: DONE

## What I changed

- src/slug.mjs: added and exported `truncateSlug(slug, maxLength)`. It cuts at the last hyphen at or before maxLength, so words are never split, and trims a trailing hyphen. A first word longer than maxLength is cut at maxLength. maxLength below 1 throws RangeError.
- test/slug.test.mjs: four new tests (cut at a hyphen, slug already short enough, long first word, maxLength 0 throws).

## Verification

Ran `npm test`: 11 pass, 0 fail.

## Commit

`COMMIT_HASH feat(slug): add truncateSlug (task 3)`

## Notes

No changes outside src/slug.mjs and test/slug.test.mjs. Task 4 can start.
