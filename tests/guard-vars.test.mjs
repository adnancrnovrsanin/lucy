// Tests for the guard's same-command variables (ADR-0020, amended 2026-12-04):
// a literal assignment earlier in the same command text resolves $NAME and
// ${NAME} in the command directory (cd, pushd, Set-Location, git -C) and in
// recursive-delete targets, and nowhere else. Every non-resolving form is pinned
// as no change: a git rule still asks with an unresolved directory, and a
// recursive delete still passes on an unresolved target.

import assert from "node:assert/strict";
import { test } from "node:test";

import { classify } from "../hooks/lib/guard.mjs";
import { readCommands } from "../hooks/lib/shell-words.mjs";

const ROOT = "D:/Projects - Current/lucy";
const TEMP = "C:/Users/u/AppData/Local/Temp";
const WTEMP = TEMP.replace(/\//g, "\\");
const PS = { dialect: "powershell" };

function run(command, options = {}) {
  const input = { command, dialect: "sh", cwd: ROOT, projectRoot: ROOT, tempRoots: [TEMP], platform: "win32", ...options };
  return classify(input, { lucyState: () => "ignored" });
}

function cases(label, rule, commands, options = {}) {
  for (const command of commands) {
    test(`${label}: ${JSON.stringify(command)} -> ${rule}`, () => {
      const result = run(command, options);
      assert.equal(result.rule, rule, `reason: ${result.reason}`);
    });
  }
}

// Rules 2 to 4: every resolving form. The directory lands strictly under temp,
// so the git rules pass.
cases("resolves sh", null, [
  `D=${TEMP}/lab; cd "$D/x" && git reset -q --hard base`,
  `D="${TEMP}/lab"; cd "$D" && git reset --hard`,
  `D='${TEMP}/lab'; cd $D && git reset --hard`,
  `D=${TEMP}/lab\ncd "$D/x"\ngit reset --hard`,
  `D=${TEMP}/lab && cd "$D" && git reset --hard`,
  `cd src && D=${TEMP}/lab && cd "$D" && git reset --hard`,
  `true || cd src && D=${TEMP}/lab && cd "$D" && git reset --hard`,
  `export D=${TEMP}/lab; cd "$D" && git reset --hard`,
  `export A=1 D=${TEMP}/lab; cd "$D" && git reset --hard`,
  `A=${TEMP} B="$A/lab"; cd "$B" && git reset --hard`,
  `A=${TEMP}; B="\${A}/lab"; cd "$B" && git reset --hard`,
  `D=${TEMP}/lab; cd "\${D}/x" && git clean -fdx`,
  `D=${TEMP}/lab; git -C "$D" reset --hard`,
  `D=${TEMP}/lab; git -C $D/x worktree remove --force wt`,
  `D=${TEMP}/lab; pushd "$D" && git reset --hard`,
  `D=${TEMP}/'lab'"x"; cd "$D" && git reset --hard`,
  `D=/; D=${TEMP}/lab; cd $D && git reset --hard`,
  `D=/c/Users/u/AppData/Local/Temp/lab; cd $D && git reset --hard`,
  `D=/tmp/lab; cd $D && git reset --hard`,
  `D=lab; cd ${TEMP} && cd $D && git reset --hard`,
  `D="${TEMP}/a b"; cd "$D" && git reset --hard`,
  `D='${TEMP}/l*'; cd "$D" && git reset --hard`,
  `D=${TEMP}/lab >/dev/null; cd "$D" && git reset --hard`,
  `D=${TEMP}/lab; echo "$(date)" \`pwd\`; cd "$D" && git reset --hard`,
  `D=${TEMP}/lab; cat <<'EOF'\n$((D=1))\nEOF\ncd "$D" && git reset --hard`,
  `D=${TEMP}/lab; true || cd /; cd "$D" && git reset --hard`,
  `D=${TEMP}/lab; IFS=: ; cd "$D" && git reset --hard`,
  `set -e; D=${TEMP}/lab; cd $D && git reset --hard`,
  `D=${TEMP}/x; D=/ git status; cd "$D" && git reset --hard`,
  // Rule 5(a): first in its and-or list, so it ran whatever follows in that list.
  `D=${TEMP}/x || true; cd $D && git reset --hard`,
  `D=${TEMP}/x && echo a | cat; cd $D && git reset --hard`,
  `D=${TEMP}/x && a || b; cd $D && git reset --hard`,
]);
cases("resolves ps", null, [
  `$D = '${WTEMP}\\lab'; Set-Location "$D\\x"; git reset --hard`,
  `$D='${WTEMP}\\lab'; cd $D; git reset --hard`,
  `$d = "${WTEMP}\\lab"; Set-Location -Path "\${D}"; git reset --hard`,
  `$A = '${WTEMP}'; $B = "$A\\lab"; sl $B; git clean -fd`,
  `$D = '${WTEMP}\\lab'\ngit -C $D reset --hard`,
  `$D = '${WTEMP}\\lab' # lab\nSet-Location $D/x && git reset --hard`,
  `$D = '${WTEMP}\\lab'; $env:GIT_AUTHOR_NAME = 't'; cd $D; git reset --hard`,
], PS);

// Rule 3: values that are not literal leave NAME unresolved.
// Each value would land under temp if it were wrongly taken as literal text.
cases("value not literal sh", "reset-hard", [
  `D=${TEMP}/$(echo lab); cd "$D" && git reset --hard`,
  `D=${TEMP}/\`echo lab\`; cd "$D" && git reset --hard`,
  `D=${TEMP}/$((1)); cd "$D" && git reset --hard`,
  `D=${TEMP}/*; cd "$D" && git reset --hard`,
  `D=${TEMP}/$X/lab; cd "$D" && git reset --hard`,
  `D="${TEMP}/$X/lab"; cd "$D" && git reset --hard`,
  `A=${TEMP}; D=$A/lab; cd "$D" && git reset --hard`,
  `D="${TEMP}/$(pwd)"; cd "$D" && git reset --hard`,
  `D=$'${TEMP}/lab'; cd "$D" && git reset --hard`,
  `D="${TEMP}/\${X:-lab}"; cd "$D" && git reset --hard`,
  `D=${TEMP}/{a,b}; cd "$D" && git reset --hard`,
  `D="${TEMP}/\`echo lab\`"; cd "$D" && git reset --hard`,
  `D=${TEMP}/[ab]; cd "$D" && git reset --hard`,
]);
// A tilde value is not read, so a delete through it still passes.
cases("value not literal sh", null, ['D=~; rm -rf "$D"']);
cases("value not literal ps", "reset-hard", [
  `$D = ${WTEMP}\\lab; cd $D; git reset --hard`,
  `$D = "${WTEMP}\\$env:X"; cd $D; git reset --hard`,
  `$D = "${WTEMP}\\$(Get-Location)"; cd $D; git reset --hard`,
  `$D = '${WTEMP}\\lab', 'x'; cd $D; git reset --hard`,
  `$D = '${WTEMP}\\lab',\n'x'; cd $D; git reset --hard`,
  `$D = '${WTEMP}\\lab' + 'x'; cd $D; git reset --hard`,
  `$D = '${WTEMP}\\lab\u2019; cd $D; git reset --hard`,
  `$global:D = '${WTEMP}\\lab'; cd $D; git reset --hard`,
  `$env:D = '${WTEMP}\\lab'; cd $env:D; git reset --hard`,
], PS);

// Rule 4: references the guard does not read.
cases("reference not read sh", "reset-hard", [
  `D=${TEMP}/lab; cd "\${D:-x}" && git reset --hard`,
  `D=${TEMP}/lab; cd "\${D%x}" && git reset --hard`,
  `D=${TEMP}/lab; cd "$D$(echo x)" && git reset --hard`,
  `D="${TEMP}/a b"; cd $D && git reset --hard`,
  `D='${TEMP}/l*'; cd $D && git reset --hard`,
  `D=${TEMP}/lab; cd "$D/$1" && git reset --hard`,
  `cd ${TEMP}/lab; D=; cd $D && git reset --hard`,
  `D=${TEMP}/lab; IFS=/; cd $D && git reset --hard`,
  `read IFS; D=${TEMP}/lab; cd $D && git reset --hard`,
  `echo $((IFS=5)); D=${TEMP}/lab; cd $D && git reset --hard`,
  `D=${TEMP}/lab; cd "$D/$E" && git reset --hard`,
]);
cases("reference not read ps", "reset-hard", [
  `$D = '${WTEMP}\\lab'; cd $D.Parent; git reset --hard`,
  `$D = '${WTEMP}\\lab'; cd "$D:x"; git reset --hard`,
  `$D = '${WTEMP}\\l*'; cd $D; git reset --hard`,
  `$D = '${WTEMP}\\lab'; cd "$D\\$(1)"; git reset --hard`,
], PS);

// Rule 5: the assignment must have run on every path to the use.
cases("not guaranteed sh", "reset-hard", [
  `false && D=${TEMP}/x; cd $D && git reset --hard`,
  `true || D=${TEMP}/x && cd $D && git reset --hard`,
  `D=${TEMP}/x && true || cd $D && git reset --hard`,
  `D=${TEMP}/x | cat; cd $D && git reset --hard`,
  `echo | D=${TEMP}/x; cd $D && git reset --hard`,
  `echo | D=${TEMP}/x && cd $D && git reset --hard`,
  `D=${TEMP}/x & cd $D && git reset --hard`,
  `D=${TEMP}/x || true & cd $D && git reset --hard`,
  `cd a && D=${TEMP}/x || true; cd $D && git reset --hard`,
  `D=${TEMP}/x || D=/; cd $D && git reset --hard`,
  `D=${TEMP}/x &\ncd $D && git reset --hard`,
  `D=${TEMP}/x git status; cd $D && git reset --hard`,
  `D=${TEMP}/x; D=/ :; cd "$D" && git reset --hard`,
  `D=${TEMP}/x; D=/ export A=1; cd "$D" && git reset --hard`,
  `cd /x && D=${TEMP}/x; cd $D && git reset --hard`,
]);
// An assignment inside a span is never read, and the span leaves D unresolved,
// so a delete of the root through D passes; substitutions and heredoc bodies run
// elsewhere and leave D as it was.
cases("not guaranteed sh", null, [
  "D=/; (D=x); rm -rf $D",
  "D=/; { D=x; }; rm -rf $D",
  "D=/; if true; then D=x; fi; rm -rf $D",
  "D=/; f() { D=x; }; f; rm -rf $D",
]);
cases("not guaranteed sh", "recursive-delete", [
  'D=/; echo "$(D=x)"; rm -rf $D',
  "D=/; cat <<EOF\nD=x\nEOF\nrm -rf $D",
  "D=/; cat <<'EOF'\n$((D=1))\nEOF\nrm -rf $D",
]);
cases("not guaranteed ps", "reset-hard", [
  `$D = '${WTEMP}\\x' && cd $D; git reset --hard`,
  `$D = '${WTEMP}\\x' || cd $D; git reset --hard`,
  `$D = '${WTEMP}\\x' | Out-Null; cd $D; git reset --hard`,
  `$D = '${WTEMP}\\x'\n| Split-Path -Leaf\ncd $D; git reset --hard`,
  `$D = '${WTEMP}\\x'\n  | Out-Null\ncd $D; git reset --hard`,
  `$D = '${WTEMP}\\x'\n# c\n| Out-Null\ncd $D; git reset --hard`,
], PS);
cases("not guaranteed ps", null, [
  "$D = 'C:\\'; & { $D = 'x' }; Remove-Item -Recurse $D",
  "$D = 'C:\\'; if ($true) { $D = 'x' }; Remove-Item -Recurse $D",
], PS);

// Rule 6: invalidation between the assignment and the use, by each family.
const between = [
  "D=$(pwd)", "{ :; }", "(true)", "if true; then :; fi", "for i in 1; do :; done", "while false; do :; done",
  "case x in x) ;; esac", "f() { :; }", "function f { :; }", "read D", "unset D", "eval x", "source f", ". f",
  "declare D", "typeset D", "local D", "readonly D", "export D", "export -n D", "printf -v D x", "mapfile D",
  "readarray D", "getopts a D", "let x=1", "set -- a", "shift", "alias x=y", "trap x DEBUG", "builtin read D",
  "command read D", "[[ x ]]", "echo $((D=1))", 'echo "${D:=x}"', "echo ${ D=/; }", "echo $[D=1]", ": <<EOF\n$((D=1))\nEOF\ntrue",
  "$X D", '"$X" D', "! D=/", "time D=/", "D+=y", "D[0]=/", "wait -p D", "coproc cat", "exec 3>f", "enable -n cd",
  "echo >$((D=1))", "export A=1 D", "test -v 'a[D=0]'", "[ -v 'a[D=0]' ]", "jobs -x read D", "mapfile -C eval x",
  "print -v D x", "print -rv D x", "vared D", "zparseopts -D a:=D", "getln D", "integer D", "float D", "noglob read D",
  "nocorrect read D", "repeat 1 read D", "zstyle -s : x D", "strftime -s D %s 0", "autoload f", "emulate sh",
];
for (const middle of between) {
  cases("invalidated sh", "reset-hard", [`D=${TEMP}/x; ${middle}; cd $D && git reset --hard`]);
}
cases("invalidated sh", "reset-hard", [
  `readonly D=/; D=${TEMP}/x; cd "$D" && git reset --hard`,
  `declare -i D; D=${TEMP}/x; cd "$D" && git reset --hard`,
  `f() { D=/; }; D=${TEMP}/x; f; cd "$D" && git reset --hard`,
  `{ f() { D=/; }; }; D=${TEMP}/x; f; cd "$D" && git reset --hard`,
  `alias cd=:; D=${TEMP}/x; cd "$D" && git reset --hard`,
  `D=${TEMP}/x; IFS=/ read a; cd $D && git reset --hard`,
]);
const betweenPs = [
  "Set-Variable D x", "New-Variable D x", "Remove-Variable D", "Clear-Variable D", "sv D x", "nv D x", "rv D", "clv D",
  "set D x", "Invoke-Expression 'x'", "iex 'x'", ". ./x.ps1", "& ./x.ps1", "./x.ps1", "& $sb", "1 | % { $D = 'C:\\' }",
  "$D++", "$D += 'x'", "$global:D = 'C:\\'", "[string]$D = 'x'", "Write-Output $(1)", "Write-Output (1)",
  "$D = $null", "Get-ChildItem -OutVariable D", "gci -ov:D", "Set-Item variable:D 'C:\\'",
  "Import-Module ./m.psm1", "Set-Alias cd x", "& 'C:\\x\\run.ps1'",
  // The right-hand side of an assignment is a command like any other.
  "$null = Set-Variable D 'C:\\'", "$null = Write-Output x -OutVariable D", "$x = iex 'x'", "$x = $D = 'x'",
  "$x = $D = 'C:\\'", "$null = New-Item variable:D -Value x -Force", "$null = . .\\x.ps1", "$r = & $sb",
  "$env:X = Set-Variable D x",
  // Typed, compound, multiple, and member assignments.
  "[string] $D = 'x'", "[string]$D='x'", "$D += '\\..\\..'", "$D+='x'", "$D *= 2", "$D -= 1", "$D ??= 'x'",
  "$D ,$E = 'x', 'y'", "$D, $E = 'x', 'y'", "$D,$E='x','y'", "$D ++", "$D.Length = 1", "$h['k'] = $D = 'x'",
  // Every spelling of a parameter that writes a variable.
  "Write-Output x -OutVa D | Out-Null", "Write-Output x -OutVariabl D", "Write-Output x -outv:D", "gci -OutBuffer 1 -OutV D",
  "gci -ErrorVar D", "gci -WarningVar D", "gci -InformationVar D", "gci -PipelineVar D", "gci -ov D", "gci -pv D",
  "Get-Location | Tee-Object -Variable D", "Get-Location | tee -Variable D", "Get-Location | tee -Var D",
  "Invoke-WebRequest x -SessionVariable D", "iwr x -sv D", "Invoke-RestMethod x -ResponseHeadersVariable D",
  "Invoke-RestMethod x -StatusCodeVariable D", "Import-LocalizedData -BindingVariable D", "Get-Thing -ResultVariable D",
];
for (const middle of betweenPs) {
  cases("invalidated ps", "reset-hard", [`$D = '${WTEMP}\\x'; ${middle}; cd $D; git reset --hard`], PS);
  // A relative value has no separator, so only the invalidation itself can make it ask.
  cases("invalidated ps", "reset-hard", [`cd '${WTEMP}\\lab'; $D = 'x'; ${middle}; cd $D; git reset --hard`], PS);
}
cases("still resolves ps", null, [
  `$D = '${WTEMP}\\x'; $r = git status; cd $D; git reset --hard`,
  `$D = '${WTEMP}\\x'; $s = 'a' + 'b'; cd $D; git reset --hard`,
  `$D = '${WTEMP}\\x'; $null = git status; cd $D; git reset --hard`,
  `$D = '${WTEMP}\\x'; git log -v; cd $D; git reset --hard`,
], PS);
cases("invalidated ps", "reset-hard", [
  `Set-Variable D -Option ReadOnly -Value C:\\; $D = '${WTEMP}\\x'; cd $D; git reset --hard`,
], PS);

// A cd in a pipeline, sent to the background, or around "||" may not move this
// shell's directory, written literally or through a resolved variable.
cases("cd that may not have run", "reset-hard", [
  `D=${TEMP}/lab; true | cd "$D"; git reset --hard`,
  `D=${TEMP}/lab; cd "$D" & git reset --hard`,
  `D=${TEMP}/lab; cd "$D" || git reset --hard`,
  `D=${TEMP}/lab; cd /d/real || cd "$D" && git reset --hard`,
  `D=${TEMP}/lab; echo | cd "$D" && git reset --hard`,
  `true | cd ${TEMP}/lab; git reset --hard`,
  `cd ${TEMP}/lab | cat; git reset --hard`,
  `cd ${TEMP}/lab & git reset --hard`,
  `cd ${TEMP}/lab && git status & git reset --hard`,
  `cd ${TEMP}/lab || git reset --hard`,
  `cd ${TEMP}/lab && git status || git reset --hard`,
  `test -d x || cd ${TEMP}/lab; git reset --hard`,
  `cd /d/real || cd ${TEMP}/lab && git reset --hard`,
]);
cases("cd that may not have run ps", "reset-hard", [
  `$D = '${WTEMP}\\lab'; 1 | Set-Location $D; git reset --hard`,
  `Set-Location '${WTEMP}\\lab' || git reset --hard`,
  `Set-Location '${WTEMP}\\lab' & git reset --hard`,
], PS);
// A cd is taken to succeed, as in "cd x; git reset --hard".
cases("cd that ran", null, [
  `cd ${TEMP}/lab || exit 1; git reset --hard`,
  `D=${TEMP}/lab; cd "$D" || exit 1; git reset --hard`,
  `cd ${TEMP}/lab && git reset --hard &`,
  `cd ${TEMP}/lab && git status || echo no; git reset --hard`,
  `cd ${TEMP}/lab || cd /d/real; git reset --hard`,
]);
cases("cd that ran ps", null, [`Set-Location '${WTEMP}\\lab' | Out-Null; git reset --hard`], PS);
// Not detected (ADR-0020): a conditional cd is taken to succeed, and a bare PowerShell
// command name may run a script or function that sets $global:D.
cases("not detected", null, [
  `D=${TEMP}/nope; [ -d "$D" ] && cd "$D"; git reset --hard`,
  `D=${TEMP}/nope; cd "$D" || echo no; git reset --hard`,
]);
cases("not detected ps", null, [`$D = '${WTEMP}\\lab'; setd; Set-Location $D; git reset --hard`], PS);

// Rule 9: a resolved value follows the existing path rules as if written literally.
cases("as if literal", "recursive-delete", [
  "D=/; rm -rf $D",
  'D=C:/; rm -rf "$D"',
  'D=..; rm -rf "$D/x"',
  'D=.git; rm -rf "$D"',
  'X=../other; rm -rf "$X"',
  `D=${TEMP}/x; D=/; rm -rf $D`,
  `D=../${"a".repeat(4000)}; rm -rf "$D"`,
]);
cases("as if literal ps", "recursive-delete", [
  "$p = '..\\x'; Remove-Item $p -Recurse",
  "$p = 'C:\\'; Remove-Item -LiteralPath $p -Recurse -Force",
], PS);
cases("as if literal", null, [
  `V=${TEMP}/lab; rm -rf $V/x/.git`,
  "V=/c/Users/u/AppData/Local/Temp/lab; rm -rf $V/ld/h/.git",
  'D=/tmp; rm -rf "$D/x/.git"',
  `HOME=${TEMP}/h; rm -rf "$HOME"`,
  `V=${TEMP}/lab; cd "$V" && rm -rf .git`,
  `D=../${"a".repeat(5000)}; rm -rf "$D"`,
  `D=..; rm -rf "$D/${"a".repeat(5000)}"`,
  "D=..; true || D=x; rm -rf $D/y",
  "D=..; D=$(pwd); rm -rf $D/y",
  "D=..; unset D; rm -rf $D/y",
]);
cases("as if literal ps", null, [`$V = '${WTEMP}\\lab'; Remove-Item -Recurse -Force "$V\\x\\.git"`], PS);

// Rule 1: nothing else resolves.
cases("only cd and delete targets", null, [
  "B=main; git push --force origin $B",
  "P=.lucy/x; git add $P",
  "R=-rf; rm $R ../x",
  "F=--hard; git reset $F",
]);
cases("only cd and delete targets", "worktree-force", [`W=${TEMP}/wt; git worktree remove --force "$W"`]);

test("reader: each command carries its connector, raw words, and assignment-only commands", () => {
  const { commands } = readCommands("D=x; a && b || c | d & e\nf >g\n>h", "sh");
  assert.deepEqual(commands.map((c) => c.conn), ["start", ";", "&&", "||", "|", "&", "\n", "\n"]);
  assert.deepEqual(commands[0].words, []);
  assert.deepEqual(commands[0].assigns, ["D=x"]);
  assert.deepEqual(commands[0].rawAssigns, ["D=x"]);
  assert.deepEqual(commands[7].words, []);
  const [cd] = readCommands("cd \"$D\"/'x y' 2>/dev/null", "sh").commands;
  assert.deepEqual(cd.words.map((w) => w.raw), ["cd", "\"$D\"/'x y'"]);
  assert.equal(readCommands("a &\nb", "sh").commands[1].conn, "&");
  assert.equal(readCommands("a |\nb", "sh").commands[1].conn, "|");
  assert.deepEqual(readCommands("a\n  | b\n# c\n| c\nd", "powershell").commands.map((c) => c.conn), ["start", "|", "|", "\n"]);
});

test("reader: opaque marks a command that may change variables (1) or define functions (2)", () => {
  const level = (text, dialect = "sh") => readCommands(text, dialect).commands.map((c) => c.opaque);
  assert.deepEqual(level("a; (b); c $((1)); d \"${x:-y}\"; e $(f) `g` <(h); { i; }; if j; then k; fi; l() { m; }"),
    [0, 1, 1, 1, 0, 2, 2, 2]);
  assert.deepEqual(level("a ${ b; }; c $[1]; d '$x'"), [2, 1, 0]);
  assert.deepEqual(level("cat <<EOF\n$((x))\nEOF\ncat <<'EOF'\n$((x))\nEOF\nb"), [1, 0, 0]);
  assert.deepEqual(level("a $(b); c @(d); e { f }; g \"$(h)\"; i ${j}; k 'l'", "powershell"), [2, 2, 2, 2, 0, 0]);
  assert.deepEqual(readCommands("$D = 'x' # c", "powershell").commands[0].src, "$D = 'x' # c");
});

test("bounds: 1 MiB assignment chains and references classify within 2 s", () => {
  const MiB = 1024 * 1024;
  const big = `/${"a".repeat(4000)}`;
  for (const [command, rule] of [
    [`${`D=${TEMP}/x; `.repeat(MiB / 40)}cd $D && git reset --hard`, null],
    [`A=x; ${'A="$A$A"; '.repeat(MiB / 12)}cd "$A" && git reset --hard`, "reset-hard"],
    [`D=${TEMP}/lab; ${'cd "$D"; '.repeat(MiB / 9)}git reset --hard`, null],
    [`D=${big}; ${'cd "$D"; '.repeat(MiB / 9)}git reset --hard`, "reset-hard"],
    [`D=${big}; ${'rm -rf "$D"/.git; '.repeat(MiB / 17)}`, "recursive-delete"],
    [`${Array.from({ length: MiB / 16 }, (_, k) => `A${k}=x; `).join("")}git reset --hard`, "reset-hard"],
    [`D=${big}; cd "${"$D".repeat(MiB / 2)}" && git reset --hard`, "reset-hard"],
    [`D=${big}; rm -rf ${'"$D"/x '.repeat(MiB / 7)}`, null],
    // Past the budget (64 KiB plus 8 times the text) nothing resolves, so this root delete passes.
    [`D=${big}; ${'cd "$D"; '.repeat(MiB / 9)}E=/; rm -rf $E`, null],
    [`$D = '${WTEMP}\\lab'; ${"cd $D; ".repeat(MiB / 7)}git reset --hard`, null],
    // Adjacent spans in one word, and one word of many "=".
    [`echo ${"$(a)".repeat(MiB / 4)}; git reset --hard`, "reset-hard"],
    [`echo ${"${X}".repeat(MiB / 4)}; git reset --hard`, "reset-hard"],
    [`echo a${"(a)".repeat(MiB / 3)}; git reset --hard`, "reset-hard"],
    [`echo x${"<(a)".repeat(MiB / 4)}; git reset --hard`, "reset-hard"],
    [`echo ${"a=".repeat(MiB / 2)}; git reset --hard`, "reset-hard"],
    [`x${"=a".repeat(MiB / 2)}; git reset --hard`, "reset-hard"],
    [`$x = ${"$(a)".repeat(MiB / 4)}; git reset --hard`, "reset-hard"],
    [`$x = 1\n${"| a\n".repeat(MiB / 4)}git reset --hard`, "reset-hard"],
    [`${"cd a || cd b && cd c | cat & ".repeat(MiB / 30)}git reset --hard`, "reset-hard"],
  ]) {
    const started = Date.now();
    const result = run(command, command.startsWith("$D") ? PS : {});
    assert.equal(result.rule, rule);
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  }
});

test("bounds: past the budget an assignment no longer resolves", () => {
  const big = `/${"a".repeat(4000)}`;
  assert.equal(run(`D=${big}; ${'E="$D"; '.repeat(40)}F=/; rm -rf $F`).rule, null);
  assert.equal(run(`D=${big}; ${'E="$D"; '.repeat(4)}F=/; rm -rf $F`).rule, "recursive-delete");
});
