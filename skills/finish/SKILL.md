---
name: finish
description: "Use when implementation is complete and tests pass, or the user says finish: run the suite, then merge locally, push and open a PR, or keep the branch, and clean up the worktree."
---

# Finish

## Overview

**Core principle:** Verify tests, prove the ledgers, count unpromoted artifacts, detect the environment, check test integrity, present options, execute the choice, clean up.

## Step 1: Verify tests

Run the project's full test suite (`npm test` / `cargo test` / `pytest` / `go test ./...`).

**If tests fail**, report the failures and stop. The menu comes after a green suite:

```
Tests failing (<N> failures). Must fix before completing:

[Show failures]
```

**If tests pass:** continue to Step 1b.

## Step 1b: Prove the ledgers

If `.lucy/gates/` exists in this project, invoke `unlazy` through the host's skill mechanism and re-verify every ledger that belongs to this work with `--reverify`. Stop here unless the result is `ALL MET`; an unmet or abandoned gate is reported to the user in place of the menu. execute drives, unlazy proves: the menu below is reachable only past this step.

## Step 1c: Count unpromoted artifacts

Count the files under `.lucy/specs/`, `.lucy/notes/`, and `.lucy/ideas/`. If the count is above zero, the menu preamble gains one line: `<N> unpromoted artifacts in .lucy/, invoke promote after integrating.` finish never invokes promote itself; the user invokes it.

## Step 2: Detect environment

```bash
GIT_DIR=$(cd "$(git rev-parse --git-dir)" 2>/dev/null && pwd -P)
GIT_COMMON=$(cd "$(git rev-parse --git-common-dir)" 2>/dev/null && pwd -P)
# Capture now, while still inside the workspace. Step 5 changes directory
# before cleanup (Step 6) needs this value.
WORKTREE_PATH=$(git rev-parse --show-toplevel)
```

This determines which menu to show and how cleanup works:

| State | Menu | Cleanup |
|-------|------|---------|
| `GIT_DIR == GIT_COMMON` (normal repo) | Standard 3 options | No worktree to clean up |
| `GIT_DIR != GIT_COMMON`, named branch | Standard 3 options | Provenance-based (see Step 6) |
| `GIT_DIR != GIT_COMMON`, detached HEAD | Reduced 2 options (no merge) | Externally managed, leave in place |

## Step 3: Determine the base branch

The base branch is whatever this work forked from, usually named in the
plan, the conversation, or the branch's upstream. If it is not already
known, ask: "This branch split from <your best guess>. Is that correct?"
Confirm before merging: merging into the wrong base is expensive to undo.

## Step 3b: Check test integrity

A green suite can hide a test that was deleted or skipped. With the base branch confirmed, run this from the repository root:

```bash
node "<this skill's directory>/../unlazy/scripts/test-integrity.mjs" --base <base-branch>
```

Pass `origin/<base-branch>` instead when no local `<base-branch>` exists or the local one is behind `origin/<base-branch>`: a missing ref gives `INTEGRITY UNKNOWN`, and a stale local base widens the range to commits that are not this work's.

It compares the work against the merge base, uncommitted and untracked files included, and changes nothing. Read its output:

- `INTEGRITY CLEAN` with no warnings: add nothing.
- Errors or warnings: list each one above the menu under `Test integrity findings (judge before integrating):`.
- `INTEGRITY UNKNOWN`, or no Node on this machine: add one line above the menu, `Test integrity not checked: <reason>`.

A finding removes no menu option and does not stop this skill. The script reports; the user decides whether the weakened test was intended.

## Step 4: Present options

**Normal repo and named-branch worktree: present exactly these 3 options:**

```
Implementation complete. What would you like to do?

1. Merge back to <base-branch> locally
2. Push and create a Pull Request
3. Keep the branch as-is (I'll handle it later)

Which option?
```

**Detached HEAD: present exactly these 2 options:**

```
Implementation complete. You're on a detached HEAD (externally managed workspace).

1. Push as new branch and create a Pull Request
2. Keep as-is (I'll handle it later)

Which option?
```

Present the menu exactly as written, concise, with every option coming
from the list above. Discarding the work happens only in response to the
user explicitly asking for it (see "If the user asks to discard the work"
below). Wait for their answer; the integration decision is theirs.

## Step 5: Execute the choice

### Option 1: Merge locally

```bash
# Get main repo root for CWD safety
MAIN_ROOT=$(git -C "$(git rev-parse --git-common-dir)/.." rev-parse --show-toplevel)
cd "$MAIN_ROOT"

# Merge first. Verify success before removing anything.
git checkout <base-branch>
git pull
git merge <feature-branch>

# Verify tests on merged result
<test command>
```

If tests fail on the merged result: stop, leave the worktree and branch in
place, and investigate. Nothing has been pushed, so the merge is local
and recoverable.

Once the merged result is green: clean up the worktree (Step 6), then
delete the branch:

```bash
git branch -d <feature-branch>
```

### Option 2: Push and create a PR

```bash
git push -u origin <feature-branch>
# From a detached HEAD, name the new branch on the remote:
# git push origin HEAD:refs/heads/<new-branch>
```

Then create the pull/merge request against <base-branch> with the forge's
tooling, its CLI if one is available, or the creation URL most forges
print when you push. Follow the repo's PR template and conventions if
present, and report the URL to the user.

Keep the worktree. The user iterates on PR feedback there.

### Option 3: Keep as-is

Report: "Keeping branch <name>. Worktree preserved at <path>."

### If the user asks to discard the work

This path exists only as a response to an explicit request to throw the
work away. Confirm first:

```
This will permanently delete:
- Branch <name>
- All commits: <commit-list>
- Worktree at <path>

Type 'discard' to confirm.
```

Wait for that exact confirmation. When it arrives:

```bash
MAIN_ROOT=$(git -C "$(git rev-parse --git-common-dir)/.." rev-parse --show-toplevel)
cd "$MAIN_ROOT"
```

Then clean up the worktree (Step 6) and force-delete the branch:

```bash
git branch -D <feature-branch>
```

## Step 6: Clean up the workspace

**Runs for Option 1 and confirmed discards.** Options 2 and 3 always
preserve the worktree. Both callers have already changed directory to the
main repo root, because worktree removal must run from outside the worktree,
and use the `GIT_DIR`/`GIT_COMMON`/`WORKTREE_PATH` values captured in
Step 2, from before that directory change.

**If `GIT_DIR == GIT_COMMON`:** Normal repo, no worktree to clean up. Done.

**If `WORKTREE_PATH` is under `.worktrees/` or `worktrees/`:** Lucy
created this worktree, so we own cleanup:

```bash
git worktree remove "$WORKTREE_PATH"
git worktree prune  # Self-healing: clean up any stale registrations
```

**If removal is refused** (`contains modified or untracked files`): the
worktree holds files that exist nowhere else, such as uncommitted plans, notes,
or scratch work. Never `--force` on your own initiative. Show the user
what is at stake and ask:

```bash
git -C "$WORKTREE_PATH" status --porcelain -uall
```

```
Worktree removal refused. These files were never committed:

<file list>

1. Commit them to <branch> before cleanup
2. Move them into <main repo root>
3. Delete them (unrecoverable)

Which?
```

Carry out the choice, then remove the worktree. Only after the user picks
option 3, run `git clean -f` or `git worktree remove --force`; Lucy's guard
may ask again. Never delete the files one by one with `rm` to get around it.
Where nobody can answer the guard's prompt (dontAsk mode, headless runs),
give the user the command to run.

**Otherwise:** The host environment owns this workspace. Leave it in
place. If your platform provides a workspace-exit tool, use it.

## Quick reference

| Option | Merge | Push | Keep worktree | Cleanup branch |
|--------|-------|------|---------------|----------------|
| 1. Merge locally | yes | - | - | yes |
| 2. Create PR | - | yes | yes | - |
| 3. Keep as-is | - | - | yes | - |
| Discard (explicit request only) | - | - | - | yes (force) |

## Common rationalizations

| Excuse | Reality |
|--------|---------|
| "Tests passed earlier this session" | Run the suite on the tree you are about to integrate. A green run only proves the tree it ran on. |
| "They obviously want it merged" | Integration is the user's decision. Present the menu and wait. |
| "They seem done with this feature, I'll offer to discard it" | The menu is complete as written. Discard happens only when the user asks for it in so many words. |
| "'Yeah, get rid of it' counts as confirmation" | Only the typed word `discard` authorizes deletion. |
| "The PR is up, so the worktree is clutter now" | PR feedback gets fixed in that worktree. It stays until the work lands. |
| "This other worktree looks stale, I'll clean it too" | Clean up only worktrees under `.worktrees/` or `worktrees/`. Everything else belongs to the host. |
| "Removal refused, so `--force` is just finishing the cleanup" | The refusal means files exist only in that worktree. `--force` destroys them permanently. Show the user and ask. |
| "The merged-result failure is probably flaky" | A failing merged result stops everything. Branch and worktree stay put while you investigate. |
| "The skip was temporary, no need to mention it" | A skip that ships hides a failing test. List it above the menu and let the user decide. |
| "The base branch is obviously main" | Confirm the fork point or ask. Merging into the wrong base is expensive to undo. |
| "The push was rejected, force-push will fix it" | A rejected push means the remote moved. Investigate; force-push only on the user's explicit request. |
