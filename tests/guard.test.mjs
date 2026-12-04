// Unit tests for the guard's pure classifier (hooks/lib/guard.mjs) and its
// reader (hooks/lib/shell-words.mjs). Every case names the rule it expects, or
// null for no rule. The not-detected block pins what the guard leaves alone on
// purpose (ADR-0020); detecting one of those later is an ADR amendment.

import assert from "node:assert/strict";
import { test } from "node:test";

import { classify } from "../hooks/lib/guard.mjs";
import { readCommands } from "../hooks/lib/shell-words.mjs";

const ROOT = "D:/Projects - Current/lucy";
const TEMP = "C:/Users/u/AppData/Local/Temp";

function probeSaying(state, calls = []) {
  return { lucyState: (dir) => (calls.push(dir), state) };
}

function run(command, options = {}) {
  const input = {
    command,
    dialect: "sh",
    cwd: ROOT,
    projectRoot: ROOT,
    tempRoots: [TEMP],
    platform: "win32",
    ...options,
  };
  return classify(input, options.probe ?? probeSaying("ignored"));
}

function cases(label, rule, commands, options = {}) {
  for (const command of commands) {
    test(`${label}: ${JSON.stringify(command)} -> ${rule}`, () => {
      const result = run(command, options);
      assert.equal(result.rule, rule, `reason: ${result.reason}`);
      if (rule === null) {
        assert.equal(result.reason, "");
        assert.equal(result.suggestion, "");
      }
    });
  }
}

const PS = { dialect: "powershell" };
const POSIX = { platform: "posix", cwd: "/home/u/lucy", projectRoot: "/home/u/lucy", tempRoots: ["/tmp"] };

// force-push
cases("force-push", "force-push", [
  "git push --force origin main",
  "git push -f origin master",
  "git push -uf origin main",
  "git push origin main --force",
  "git push origin +main",
  "git push origin +HEAD:main",
  "git push origin +refs/heads/master",
  "git push --force origin HEAD:refs/heads/main",
  "git push --force origin feat:main",
  "git push --force",
  "git push -f origin",
  "git push -f origin HEAD",
  "git -C ../app push --force origin main",
  "cd /tmp/lab && git push --force origin main",
]);
cases("force-push ps", "force-push", ["git push --force origin main"], PS);
cases("force-push", null, [
  "git push origin main",
  "git push --force-with-lease origin main",
  "git push --force-with-lease",
  "git push --force-if-includes --force-with-lease origin main",
  "git push -f origin feature/x",
  "git push --force origin main:feat",
  "git push --force origin feat-main",
  "git push -n --force origin main",
  "git push --dry-run -f origin main",
]);

// reset-hard
cases("reset-hard", "reset-hard", [
  "git reset --hard",
  "git reset --hard HEAD~1",
  "git reset --ha",
  "git reset --har origin/main",
  'cd "D:/Projects - Current/lucy" && git reset --hard',
  'git -C "D:/Projects - Current/lucy" reset --hard',
  "git -c core.longpaths=true reset --hard",
  "git.exe reset --hard",
  '"C:/Program Files/Git/cmd/git.exe" reset --hard',
  'cd "$REPO" && git reset --hard',
  'cd "$TMPDIR/lab" && git reset --hard',
  "cd '\\\\?\\C:\\Users\\u\\AppData\\Local\\Temp\\x' && git reset --hard",
  "echo $'it\\'s' && git reset --hard",
  "git reset --hard; cat <<EOF\nbody line\nno terminator",
  'git reset --hard\necho "unclosed',
  "cd /tmp/lab && git --git-dir=D:/p/.git --work-tree=D:/p reset --hard",
  "cd /tmp/lab && GIT_DIR=D:/p/.git GIT_WORK_TREE=D:/p git reset --hard",
  "cd /tmp && git reset --hard",
]);
cases("reset-hard ps", "reset-hard", ["& git reset --hard; git status"], PS);
cases("reset-hard", null, [
  "git reset HEAD~1",
  "git reset --soft HEAD~1",
  "git reset --keep HEAD~1",
  "cd /tmp/lab && git reset --hard",
  "cd C:/Users/u/AppData/Local/Temp/x && git reset --hard",
  "cd /c/Users/u/AppData/Local/Temp/x && git reset --hard",
  'git -C "C:\\Users\\u\\AppData\\Local\\Temp\\x" reset --hard',
  'echo before; git reset --hard "',
]);
cases("reset-hard in temp cwd", null, ["git reset --hard"], { cwd: `${TEMP}/x` });
cases("reset-hard ps", null, [
  "Set-Location C:\\Users\\u\\AppData\\Local\\Temp\\lab; git reset --hard",
  "git reset --hard\nWrite-Output 'unclosed",
], PS);

// clean-force
cases("clean-force", "clean-force", [
  "git clean -f",
  "git clean -fd",
  "git clean -df",
  "git clean -f -d",
  "git clean --force -d",
  "git clean -ffd",
  "git clean -fdx",
  "git clean -xdf",
  'cd "$TMPDIR/lab" && git clean -fdx',
]);
cases("clean-force ps", "clean-force", ["git clean -fd"], PS);
cases("clean-force", null, [
  "git clean -n",
  "git clean -nd",
  "git clean -fn",
  "git clean -f -n -d",
  "git clean --dry-run -f",
  "git clean -d",
  "cd /tmp/x && git clean -fdx",
]);

// worktree-force
cases("worktree-force", "worktree-force", [
  "git worktree remove --force ../lucy-p9",
  "git worktree remove -f x",
  "git worktree remove -ff x",
  "git worktree remove x --force",
  'git -c core.longpaths=true worktree remove --force "D:/Projects - Current/lucy-wt"',
  'git worktree remove --force "$TMPDIR/review-abc"',
]);
cases("worktree-force", null, [
  "git worktree remove .worktrees/p9",
  "git worktree prune",
  "git worktree add -f x",
  "git worktree list",
  "git worktree remove --force /tmp/review-abc",
  "git worktree remove --force C:/Users/u/AppData/Local/Temp/review-abc",
  "cd /tmp/lab && git worktree remove --force wt",
]);

// recursive-delete
cases("recursive-delete", "recursive-delete", [
  "rm -rf /",
  "rm -rf ~",
  "rm -rf ~/",
  'rm -rf "$HOME"',
  "rm -rf $HOME/",
  "rm -rf C:/",
  "rm -rf 'C:\\'",
  "rm -rf d:/",
  "rm -rf /c",
  "rm -rf /c/",
  "rm -rf .git",
  "rm -rf .git/objects",
  "rm -rf sub/.git",
  "rm -rf ./.GIT",
  "rm -rf ..",
  "rm -rf ../other",
  "rm -R ../x",
  "rm --recursive ../x",
  "rm --rec ../x",
  "rm --r ../x",
  "rm -r -f ../x",
  "rm -rf -- ../x",
  "rm -rf ../*",
  "rm -rf build ../x",
  "rm -rf /tmp/x ../y",
  "cd .. && rm -rf ../x",
  "cd /tmp && rm -rf ../x",
]);
cases("recursive-delete ps", "recursive-delete", [
  "Remove-Item -Recurse -Force ..\\other",
  "Remove-Item ..\\other -Recurse",
  "rm -r -fo ..\\other",
  "ri -rec ..\\x",
  "del -Recurse:$true ..\\x",
  "rmdir -r ..\\x",
  "erase -R ..\\x",
  "Remove-Item -LiteralPath 'C:\\' -Recurse",
  "Remove-Item -Path $HOME -Recurse -Force",
  "Remove-Item $env:USERPROFILE -Recurse",
  "Remove-Item -Recurse build,..\\x",
  "Remove-Item .git -Recurse -Force",
  "rd /s /q %USERPROFILE%",
  "rmdir /S ..\\x",
  "rm -rf ../x",
], PS);
cases("recursive-delete", null, [
  "rm -rf node_modules",
  "rm -rf build dist",
  "rm -rf build 2>/dev/null",
  "rm -rf ./.lucy/runs/old",
  "rm -r .claude/worktrees/x",
  "rm -rf build/*",
  "rm -rf *.log",
  "rm -rf .gitignore",
  "rm -rf .github/workflows",
  "rm -rf /tmp/lucy-lab",
  "rm -rf /tmp/x/.git",
  "rm -rf C:/Users/u/AppData/Local/Temp/claude/x/.git",
  "cd C:/Users/u/AppData/Local/Temp/lab && rm -rf .git",
  "rm -f notes.md",
  "rm -f ../x",
  'rm -rf "$dir"',
  "rm -rf $(mktemp -d)",
  "rmdir x",
  "rmdir ../x",
  "git rm -r --cached .",
  "rd /s /q build",
]);
cases("recursive-delete ps", null, [
  "Remove-Item -Force file.txt",
  "Remove-Item ..\\x",
  "Remove-Item ..\\x -Recurse:$false",
  "Remove-Item -Recurse build -Exclude ..",
  "Remove-Item x -Recurse 2>$null",
  "Get-ChildItem x | Remove-Item -Recurse -Force",
], PS);

// no-verify
cases("no-verify", "no-verify", [
  "git commit --no-verify -m x",
  "git commit -n -m x",
  "git commit -nm x",
  "git commit -anm x",
  "git commit -an",
  "git commit --no-verif -m x",
  "git commit --no-veri -m x",
  "git push --no-verify",
  "git merge --no-verify feat",
  "git rebase --no-verify main",
  "git am --no-verify x.patch",
  "git pull --no-verify",
  "git -c core.hooksPath=/dev/null commit -m x",
  "git -c core.hookspath=/dev/null commit -m x",
  "git -c CORE.HOOKSPATH= commit -m x",
  "git --config-env=core.hooksPath=HP commit -m x",
  "cd /tmp/lab && git commit --no-verify -m x",
]);
cases("no-verify ps", "no-verify", ['git commit --no-verify -m "x"'], PS);
cases("no-verify", null, [
  "git commit -mn",
  "git commit -m n",
  "git commit -m -n",
  "git commit -uno -m x",
  "git commit -unormal -m x",
  "git push -n origin main",
  "git merge -n feat",
  "git -c core.longpaths=true commit -m x",
  'git commit -m "skip --no-verify next time"',
]);

// stage-lucy
cases("stage-lucy", "stage-lucy", [
  "git add .lucy/specs/x.md",
  "git add .lucy",
  "git add -f .lucy/x",
  "git add --force .lucy",
  "git add ./.lucy/notes/a.md",
  "git add sub/../.lucy/x",
  "git add ':/.lucy/x'",
  "git stage .lucy/x",
  "git add -f .",
  "git add -Af",
  "git add -f :/",
  "git add src/a.js .lucy/x && git commit -m y",
]);
cases("stage-lucy ps", "stage-lucy", ["git add .lucy\\specs\\x.md"], PS);
cases("stage-lucy", null, [
  "git add .gitignore",
  "git add src/lucy.js",
  "git add docs/.lucy-notes.md",
  "git add -A",
  "git add .",
  "git add -n .lucy/x",
  "git add -f build/out.js",
  "git check-ignore -q .lucy",
  "echo .lucy/ >> .gitignore && git add .gitignore",
  'cd "$X" && git add .lucy/x',
  // `:/` names the top of the repository the command is in; after a cd that
  // leaves the project root, or an unresolved one, that top is unknown.
  'cd "$X" && git add -f :/',
  "cd \"$X\" && git add ':/.lucy/x'",
  'cd "D:/Projects - Current/other" && git add -f :/',
  "git -C ../other add ':/.lucy/x'",
]);
cases("stage-lucy", "stage-lucy", ["cd sub && git add -f :/", "git -C sub add ':/.lucy/x'"]);
test("stage-lucy: without a project root, :/ resolves against the command directory", () => {
  const calls = [];
  run("git add ':/.lucy/x'", { projectRoot: null, probe: probeSaying("ignored", calls) });
  assert.deepEqual(calls, [`${ROOT}/.lucy`]);
});
for (const state of ["not-ignored", "absent", "unknown"]) {
  cases(`stage-lucy probe ${state}`, null, ["git add .lucy/specs/x.md", "git add -f ."], {
    probe: probeSaying(state),
  });
}

test("stage-lucy: the probe gets the resolved .lucy directory, and only after a lexical match", () => {
  let calls = [];
  run("git add .lucy/specs/x.md", { probe: probeSaying("ignored", calls) });
  assert.deepEqual(calls, [`${ROOT}/.lucy`]);
  calls = [];
  run("git add ':/.lucy/x'", { cwd: `${ROOT}/sub`, probe: probeSaying("ignored", calls) });
  assert.deepEqual(calls, [`${ROOT}/.lucy`]);
  calls = [];
  run("git add src/a.js", { probe: probeSaying("ignored", calls) });
  run("rm -rf build", { probe: probeSaying("ignored", calls) });
  assert.deepEqual(calls, []);
});

test("stage-lucy wins over an earlier match", () => {
  assert.equal(run("git reset --hard && git add .lucy/x").rule, "stage-lucy");
});

test("every match is listed in text order", () => {
  const result = run("git reset --hard && git commit --no-verify -m x");
  assert.equal(result.rule, "reset-hard");
  assert.deepEqual(result.matches.map((m) => m.rule), ["reset-hard", "no-verify"]);
});

test("one git command lists its no-verify match next to another rule", () => {
  for (const [command, first] of [
    ["git push --force --no-verify origin main", "force-push"],
    ["git push --no-verify --force origin main", "force-push"],
    ["git -c core.hooksPath=/dev/null reset --hard", "reset-hard"],
    ["git -c core.hooksPath=/dev/null push --force origin main", "force-push"],
  ]) {
    const result = run(command);
    assert.equal(result.rule, first, command);
    assert.deepEqual(result.matches.map((m) => m.rule), [first, "no-verify"], command);
  }
});

test("stage-lucy: the probe runs once per .lucy directory, and not again after unknown", () => {
  let calls = [];
  run("git add .lucy/a .lucy/b && git add ./.lucy/d && git stage .lucy/e", { probe: probeSaying("not-ignored", calls) });
  assert.deepEqual(calls, [`${ROOT}/.lucy`]);
  calls = [];
  const result = run("git add a/.lucy/x b/.lucy/y && git add c/.lucy/z", { probe: probeSaying("unknown", calls) });
  assert.equal(result.rule, null);
  assert.deepEqual(calls, [`${ROOT}/a/.lucy`]);
});

// Quoted text, heredocs, comments.
cases("quoted", null, [
  "echo git push -f origin main",
  'echo "git reset --hard"',
  "echo '$(git reset --hard)'",
  'git commit -m "undo git reset --hard"',
  'gh pr create --body "never git push --force to main"',
  'grep -rn "rm -rf /" .',
  'grep -n -- "--no-verify" AGENTS.md',
  "git log --format=%s | grep -- --force",
  "cat <<'EOF' > x.sh\nrm -rf /\ngit reset --hard\nEOF",
  "node - <<'EOF'\nconst s = 'it''s'; const t = \"don't\";\nrm -rf ..\nEOF",
  "git commit -m \"$(cat <<'EOF'\nWhat's new: git push --force\nEOF\n)\"",
  "# git reset --hard",
]);
cases("quoted ps", null, [
  "Write-Output 'git clean -fd'",
  "$s = @'\nRemove-Item .. -Recurse\n'@",
  "Write-Output \u2018a; git reset --hard\u2019",
], PS);

// Not detected: these pin ADR-0020's list.
cases("not detected", null, [
  "rm -rf .",
  "rm -rf *",
  "rm -rf .*",
  "rm -rf /*",
  "rm -rf /tmp",
  "rm -rf ~/Documents",
  "rm -rf ~/.ssh",
  'rm -rf "$HOME/x"',
  "rm -rf ${HOME}",
  'rm -rf "D:/Projects - Current/other"',
  "rm -rf /d/Projects/other",
  "rm -rf x/../../other",
  "rm -rf ./../x",
  "rm -rf C:foo",
  "cd ../lucy-p8a && rm -rf dist",
  "rm -rf link/",
  "cd /tmp/lab && rm -rf ../../..",
  'X=../other; rm -rf "$X"',
  'X=$(printf ../x); rm -rf "$X"',
  "xargs rm -rf < dirs.txt",
  "find .. -delete",
  "find .. -name x -exec rm -rf {} +",
  "cd /tmp/lab && export GIT_DIR=D:/p/.git && git reset --hard",
  "(cd .. && rm -rf lucy-old)",
  "{ rm -rf ../x; }",
  'echo "$(git reset --hard)"',
  "if true; then git reset --hard; fi",
  'for d in ..; do rm -rf "$d"; done',
  "case $x in a) git reset --hard;; esac",
  "bash -c 'rm -rf ../x'",
  'sh -c "git reset --hard"',
  'pwsh -Command "git reset --hard"',
  'cmd /c "rd /s /q D:\\other"',
  'cmd //c "rd /s /q .."',
  "bash <<'EOF'\ngit reset --hard\nEOF",
  "sudo rm -rf /",
  "env git push --force origin main",
  "timeout 60 rm -rf ../x",
  "nohup rm -rf ../x",
  "npx rimraf ../x",
  "python -c \"import shutil; shutil.rmtree('..')\"",
  "node -e \"require('fs').rmSync('..', { recursive: true })\"",
  'eval "git reset --hard"',
  "rm notes.md",
  "git checkout -- .",
  "git checkout -f",
  "git restore .",
  "git switch --discard-changes",
  "git stash drop",
  "git stash clear",
  "git branch -D feat",
  "git reset --merge",
  "git push --delete origin main",
  "git push --mirror",
  "git push origin :main",
  "git push --force-with-lease origin main",
  "git-push -f origin main",
  "git p",
  "HUSKY=0 git commit -m x",
  "git config core.hooksPath .githooks",
  "GIT_CONFIG_PARAMETERS=\"'core.hooksPath'='x'\" git commit -m x",
  "git add -A",
  "git commit -a -m x",
  "git worktree remove ../sibling",
  "git clean --f",
  "git clean --fo -d",
  "git clean --forc",
  "git worktree remove --f ../x",
  "git worktree remove --fo ../x",
  "git worktree remove --forc ../x",
  "! git reset --hard",
  "git push --force origin @",
  "echo $((1<<2))\ngit reset --hard",
  "del /s /q ..\\x",
  "npx del-cli ../x",
  "trash ../x",
  "robocopy empty ../x /mir",
  "rm .git/hooks/pre-commit",
  "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=x git commit -m x",
]);
cases("not detected ps", null, [
  "Remove-Item -Recurse '\\\\?\\D:\\other'",
  "Remove-Item -Recurse -Force '\\\\?\\UNC\\server\\share\\x'",
  "Remove-Item $env:HOME -Recurse",
  "$p = '..\\x'; Remove-Item $p -Recurse",
  "& { git reset --hard }",
  "[System.IO.Directory]::Delete('D:\\other', $true)",
  "iex 'git reset --hard'",
  "pwsh -EncodedCommand ZwBpAHQA",
  "Remove-Item \u2013Recurse ..\\x",
  "del notes.md",
], PS);

// A handful of posix cases run the rules through path.posix.
cases("posix", "reset-hard", ["git reset --hard", "cd /home/u/other && git reset --hard"], POSIX);
cases("posix", "recursive-delete", ["rm -rf ../x", "rm -rf /", "rm -rf ~"], POSIX);
cases("posix", null, [
  "cd /tmp/lab && git reset --hard",
  "rm -rf /tmp/x/.git",
  "git worktree remove --force /tmp/review-abc",
  "cd /var/tmp/lab && git clean -fdx",
], { ...POSIX, tempRoots: ["/tmp", "/var/tmp"] });

// One full reason and suggestion per rule.
const texts = [
  ["git push --force origin main", "force-push",
    "git push --force to main replaces the remote branch, and commits only the remote has are lost.",
    "Use --force-with-lease, which refuses when the remote moved, or push to a new branch and open a pull request."],
  ["git reset --hard", "reset-hard",
    `git reset --hard discards uncommitted changes to tracked files in ${ROOT}, and git cannot bring them back.`,
    "Save them first with git stash push, or use git reset --keep, which refuses when it would lose changes."],
  ["git clean -fdx", "clean-force",
    `git clean -f deletes untracked files in ${ROOT}, which exist nowhere else. It also deletes ignored files, .lucy/ included.`,
    "Run it with -n first to list what it would delete, and show the list to the user."],
  ["git worktree remove --force ../lucy-p9", "worktree-force",
    "git worktree remove --force deletes D:/Projects - Current/lucy-p9 with its uncommitted and untracked files.",
    "Run git -C D:/Projects - Current/lucy-p9 status --porcelain -uall, commit or move what matters, then remove the worktree without --force."],
  ["rm -rf ../other", "recursive-delete",
    "A recursive delete of ../other reaches a path outside the command's directory.",
    "Delete only inside the project or under the temp directory, or list the target first and show it to the user."],
  ["git commit --no-verify -m x", "no-verify",
    "--no-verify skips the repository's git hooks, so the checks they run do not happen.",
    "Run the command without it and fix what the hook reports; if the hook itself is broken, tell the user."],
  ["git add .lucy/x", "stage-lucy",
    ".lucy/ is Lucy's git-ignored working area and is never committed.",
    "Stage the other paths only; to keep a .lucy/ file in the repository, the user runs promote, which moves it into the project."],
];
for (const [command, rule, reason, suggestion] of texts) {
  test(`text: ${rule}`, () => {
    const result = run(command);
    assert.equal(result.rule, rule);
    assert.equal(result.reason, reason);
    assert.equal(result.suggestion, suggestion);
  });
}

test("text: an unresolved directory prints as written, and each target kind is named", () => {
  assert.match(run('cd "$REPO" && git reset --hard').reason, / in \$REPO, /);
  assert.match(run("git clean -fd").reason, /exist nowhere else\.$/);
  assert.match(run("git push -f").reason, /to the current branch /);
  assert.match(run("rm -rf /").reason, /reaches the filesystem root\.$/);
  assert.match(run("rm -rf ~").reason, /reaches a home directory\.$/);
  assert.match(run("rm -rf C:/").reason, /reaches a drive root\.$/);
  assert.match(run("rm -rf sub/.git").reason, /of sub\/\.git reaches a \.git directory\.$/);
  assert.match(run("git commit -n -m x").reason, /^-n skips/);
  assert.match(run("git -c core.hooksPath=x commit").reason, /^core\.hooksPath skips/);
});

test("reader: words, quote removal, literal flags, redirections, assignments", () => {
  const { commands, unbalanced } = readCommands(
    "A=1 git -C 'x y' commit -m \"a $b\" 2>/dev/null | rm -rf *.log",
    "sh",
  );
  assert.equal(unbalanced, false);
  assert.equal(commands.length, 2);
  assert.deepEqual(commands[0].assigns, ["A=1"]);
  assert.deepEqual(commands[0].words.map((w) => w.value), ["git", "-C", "x y", "commit", "-m", "a $b"]);
  assert.deepEqual(commands[0].words.map((w) => w.literal), [true, true, true, true, true, false]);
  assert.deepEqual(commands[1].words.map((w) => [w.value, w.literal]), [["rm", true], ["-rf", true], ["*.log", false]]);
});

test("reader: PowerShell commas split words, and unbalanced PowerShell reads nothing", () => {
  const { commands } = readCommands("Remove-Item -Recurse a,'b c'", "powershell");
  assert.deepEqual(commands[0].words.map((w) => w.value), ["Remove-Item", "-Recurse", "a", "b c"]);
  assert.deepEqual(readCommands("git status\nWrite-Output 'x", "powershell"), { commands: [], unbalanced: true });
});

test("reader: sh keeps the complete lines before an unbalanced one", () => {
  const { commands, unbalanced } = readCommands("echo a && echo b\necho c; echo \"d", "sh");
  assert.equal(unbalanced, true);
  assert.deepEqual(commands.map((c) => c.words[1].value), ["a", "b"]);
});

test("bounds: 1 MiB inputs classify within 2 s", () => {
  const MiB = 1024 * 1024;
  for (const command of [
    "a | ".repeat(MiB / 4),
    "((((".repeat(MiB / 4),
    `cat <<'EOF'\n${"rm -rf / 'x\n".repeat(MiB / 12)}`,
    "cd a; ".repeat(MiB / 6),
    "git -C a ".repeat(MiB / 9),
  ]) {
    const started = Date.now();
    const result = run(command);
    assert.equal(result.rule, null);
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  }
});
