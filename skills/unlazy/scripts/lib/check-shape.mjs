// check-shape.mjs : which CHECK lines cannot fail their gate. Dependency-free,
// Node 16+. Lucy-authored (ADR-0019); gate-lint.mjs is its only caller.
//
// A runnable gate passes only when the CHECK exits 0 and EXPECT matches its
// combined output. checkShapes(check, expectation) reads one CHECK and returns
// a list of { rule, shape, level, message } from a closed shape list:
//
// - blind-check: a branch that runs when the command fails prints EXPECT.
//   B1 `cmd || echo EXPECT`, B2 `cmd & echo EXPECT`, B3 `cmd; echo EXPECT`.
//   B1 and B2 drop to a warning where one shell reads them soundly: printf
//   or a cmdlet, `^&`, an echo cmd.exe prints differently, and for B1 a
//   leading `!` or an earlier `exec`.
// - masked-status: the command's status cannot fail the gate. M1 the failure-
//   masking atoms shared with harness.mjs, M5 a pipeline into a judged stage.
// - discarded-diagnostics: D1, a command's stderr ends at a null device.
//
// The reader is a light sh-style lexical pass, not a shell grammar. Quotes,
// substitutions, `${ }`, backticks, groups, compound commands, and comments
// are opaque: only the operators and redirects at depth 0 are read. A line
// that ends inside an unbalanced opener gives no finding at all. The shell is
// unknown when the linter runs, so a shape is an error only when it is blind,
// or rejected, on every shell gate-check can resolve (sh, bash, dash, cmd.exe,
// PowerShell); everything else is a warning. Each rule gives at most one
// finding, the first in text order. It never runs a CHECK or a regex EXPECT.

// The three failure-masking atoms of harness.mjs's FLAGS, with the same regex
// source. Two lists kept aligned by tests/check-shape-tests.mjs, not a shared
// module (ADR-0018, ADR-0019): change one, change the other and the test.
// `exit\s*(?:\(\s*)?0` matches what `exit\s*\(?\s*0` did, but stays linear on
// the long whitespace run a blanked quote leaves after `exit`.
const MASKING_ATOMS = [
  /\|\|\s*(?:true|:)(?![\w-])/,
  /\|\|\s*exit\s*(?:\(\s*)?0(?!\d)/,
  /;\s*(?:true|exit\s*(?:\(\s*)?0(?!\d))(?![\w-])/,
];

// A pipeline whose last stage is one of these reports that stage's status.
const JUDGED_LAST_STAGES = new Set(["cat", "tee", "tail", "head", "more", "sort", "uniq", "sed", "tr", "cut", "wc"]);

// Reserved words that open a compound command, and the word that closes it.
const OPENERS = { for: "done", while: "done", until: "done", select: "done", if: "fi", case: "esac" };
// Words after which the next word is again in command position.
const KEEPS_COMMAND_POSITION = new Set(["if", "while", "until", "do", "then", "else", "elif"]);

const SPACE = new Set([" ", "\t", "\r"]);
// Characters that end an unquoted word.
const DELIMITERS = new Set([" ", "\t", "\r", "\n", ";", "&", "|", "<", ">", "(", ")"]);
const isDelimiter = (character) => character === undefined || DELIMITERS.has(character);

const ABSENCE_FIX = "let EXPECT come from the oracle's own success output, and write an absence check as a repository Node script,"
  + " or under a POSIX shell (--shell sh or UNLAZY_SHELL) as n=$(grep -c X f); [ \"$n\" = 0 ] && echo CLEAN, which fails on a missing file";

// ------------------------------------------------------------- nested spans

// Skip one opaque span opened just before `start`, with everything nested in
// it. Returns the index after its closer, or -1 when the text ends first.
// Iterative with an explicit stack, so deep nesting costs memory, not the
// call stack, and every character is visited once.
function skipSpan(text, start, kind, closer = null, commandPosition = true) {
  const n = text.length;
  const stack = [{ kind, closer, ws: true, cp: commandPosition, depth: 0 }];
  let i = start;
  const push = (next, at, extra = {}) => { stack.push({ kind: next, closer: null, ws: true, cp: true, depth: 0, ...extra }); i = at; };
  const pushDollar = () => {
    if (text[i + 1] === "(" && text[i + 2] === "(") { push("arith", i + 3); return true; }
    if (text[i + 1] === "(") { push("cmdsub", i + 2); return true; }
    if (text[i + 1] === "{") { push("param", i + 2); return true; }
    return false;
  };
  while (stack.length) {
    if (i >= n) return -1;
    const ctx = stack[stack.length - 1];
    const c = text[i];
    if (ctx.kind === "sq") {
      const end = text.indexOf("'", i);
      if (end === -1) return -1;
      stack.pop();
      i = end + 1;
      continue;
    }
    if (ctx.kind === "dq" || ctx.kind === "bt") {
      if (c === "\\") { i += 2; continue; }
      if ((ctx.kind === "dq" && c === "\"") || (ctx.kind === "bt" && c === "`")) { stack.pop(); i++; continue; }
      if (ctx.kind === "dq" && c === "`") { push("bt", i + 1); continue; }
      if (ctx.kind === "dq" && c === "$" && pushDollar()) continue;
      i++;
      continue;
    }
    if (ctx.kind === "param" || ctx.kind === "arith") {
      if (c === "\\") { i += 2; continue; }
      if (c === "'") { push("sq", i + 1); continue; }
      if (c === "\"") { push("dq", i + 1); continue; }
      if (c === "`") { push("bt", i + 1); continue; }
      if (c === "$" && pushDollar()) continue;
      if (ctx.kind === "param" && c === "}") { stack.pop(); i++; continue; }
      if (ctx.kind === "arith" && c === "(") { ctx.depth++; i++; continue; }
      if (ctx.kind === "arith" && c === ")") {
        if (ctx.depth > 0) { ctx.depth--; i++; continue; }
        stack.pop();
        i += text[i + 1] === ")" ? 2 : 1;
        continue;
      }
      i++;
      continue;
    }

    // A list: a command substitution, process substitution, group, or
    // compound command. Track word starts and command position, which decide
    // what `#`, `(`, `{`, `}`, and reserved words mean.
    const word = () => { ctx.ws = false; ctx.cp = false; };
    if (SPACE.has(c)) { ctx.ws = true; i++; continue; }
    if (c === "\n" || c === ";") { ctx.ws = true; ctx.cp = true; i++; continue; }
    if (c === "&" || c === "|") {
      if (c === "&" && text[i + 1] === ">") { ctx.ws = true; i += 2; continue; }
      ctx.ws = true; ctx.cp = true;
      i += text[i + 1] === c || (c === "|" && text[i + 1] === "&") ? 2 : 1;
      continue;
    }
    if (c === "<" || c === ">") {
      if (text[i + 1] === "(" && ctx.ws) { word(); push("cmdsub", i + 2); continue; }
      ctx.ws = true;
      i += text[i + 1] === "&" || text[i + 1] === c ? 2 : 1;
      continue;
    }
    if (c === "#" && ctx.ws) {
      const end = text.indexOf("\n", i);
      if (end === -1) return -1;
      i = end;
      continue;
    }
    if (c === "\\") { word(); i += 2; continue; }
    if (c === "'") { word(); push("sq", i + 1); continue; }
    if (c === "\"") { word(); push("dq", i + 1); continue; }
    if (c === "`") { word(); push("bt", i + 1); continue; }
    if (c === "$") { word(); if (!pushDollar()) i++; continue; }
    if (c === "(") {
      if (ctx.ws) { word(); push("paren", i + 1); } else i++;
      continue;
    }
    if (c === ")") {
      if (ctx.kind === "cmdsub" || ctx.kind === "paren") { stack.pop(); i++; continue; }
      word(); i++;
      continue;
    }
    if (c === "{" && ctx.ws && ctx.cp && (SPACE.has(text[i + 1]) || text[i + 1] === "\n")) {
      word(); push("brace", i + 1);
      continue;
    }
    if (c === "}" && ctx.kind === "brace" && ctx.ws && ctx.cp && isDelimiter(text[i + 1])) {
      stack.pop(); i++;
      continue;
    }
    if (ctx.ws && ctx.cp && /[a-z]/.test(c)) {
      let j = i;
      while (j < n && /[a-z]/.test(text[j])) j++;
      if (isDelimiter(text[j])) {
        const reserved = text.slice(i, j);
        if (OPENERS[reserved]) {
          word();
          push("compound", j, { closer: OPENERS[reserved], ws: false, cp: KEEPS_COMMAND_POSITION.has(reserved) });
          continue;
        }
        if (ctx.kind === "compound" && reserved === ctx.closer) { stack.pop(); i = j; continue; }
        ctx.ws = false;
        ctx.cp = KEEPS_COMMAND_POSITION.has(reserved);
        i = j;
        continue;
      }
    }
    word();
    i++;
  }
  return i;
}

// ------------------------------------------------------------- depth 0

// Read the CHECK's depth-0 structure: list items joined by `;`, `&&`, `||`,
// and `&`, each a pipeline of stages joined by `|` and `|&`, each stage its
// words and redirects. Returns null when the line ends inside an opener.
function readList(text) {
  const n = text.length;
  const blank = text.split("");
  const blankSpan = (from, to) => { for (let k = from; k < to && k < n; k++) blank[k] = " "; };
  const items = [];
  let item = null;
  let stage = null;
  let word = null;
  let redirect = null;

  // bare: no word other than `!` yet, so the next word is in command position.
  const newStage = (at) => ({ start: at, words: [], redirects: [], group: false, bare: true });
  const newItem = (op, at, caret) => ({ op, at, caret, stages: [], pipes: [] });
  item = newItem(null, 0, false);
  stage = newStage(0);

  const startWord = (at) => {
    if (!word) word = { start: at, raw: "", value: "", literal: true, plain: true };
    return word;
  };
  const finishWord = (at) => {
    if (!word) return;
    word.raw = text.slice(word.start, at);
    if (redirect) {
      redirect.target = word;
      stage.redirects.push(redirect);
      redirect = null;
    } else {
      stage.words.push(word);
      if (word.raw !== "!") stage.bare = false;
    }
    word = null;
  };
  const finishStage = (at) => {
    finishWord(at);
    if (redirect) { stage.redirects.push(redirect); redirect = null; }
    stage.end = at;
    item.stages.push(stage);
  };
  const finishItem = (at, op, caret = false) => {
    finishStage(at);
    items.push(item);
    item = newItem(op, at, caret);
    stage = newStage(at + op.length);
  };
  const commandPosition = () => !word && !redirect && !stage.group && stage.bare;

  let i = 0;
  while (i < n) {
    const c = text[i];
    if (SPACE.has(c)) { finishWord(i); i++; continue; }
    if (c === "\n" || c === ";") { finishItem(i, ";"); i++; continue; }
    if (c === "&") {
      if (text[i + 1] === "&") { finishItem(i, "&&"); i += 2; continue; }
      if (text[i + 1] === ">") {
        finishWord(i);
        const append = text[i + 2] === ">";
        redirect = { fd: "both", op: append ? "&>>" : "&>", at: i };
        i += append ? 3 : 2;
        continue;
      }
      const caret = Boolean(word) && text[i - 1] === "^";
      finishItem(i, "&", caret);
      i++;
      continue;
    }
    if (c === "|") {
      if (text[i + 1] === "|") { finishItem(i, "||"); i += 2; continue; }
      const op = text[i + 1] === "&" ? "|&" : "|";
      finishStage(i);
      item.pipes.push({ op, at: i });
      stage = newStage(i + op.length);
      i += op.length;
      continue;
    }
    if (c === "*" && !word && text[i + 1] === ">") {
      const append = text[i + 2] === ">";
      redirect = { fd: "both", op: append ? "*>>" : "*>", at: i };
      i += append ? 3 : 2;
      continue;
    }
    if (c === "<" && text[i + 1] === "(" && !word) {
      const end = skipSpan(text, i + 2, "cmdsub");
      if (end === -1) return null;
      const w = startWord(i);
      w.literal = false; w.plain = false;
      blankSpan(i, end);
      i = end;
      continue;
    }
    if (c === ">" || c === "<") {
      let fd = c === ">" ? 1 : 0;
      if (word && word.plain && /^\d+$/.test(text.slice(word.start, i))) {
        fd = Number(text.slice(word.start, i));
        word = null;
      } else finishWord(i);
      if (redirect) { stage.redirects.push(redirect); redirect = null; }
      let op = c;
      let j = i + 1;
      if (text[j] === ">" || text[j] === "&" || text[j] === "|" || (c === "<" && text[j] === "<")) { op += text[j]; j++; }
      redirect = { fd, op, at: i };
      i = j;
      continue;
    }
    if (c === "#" && !word) {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      blankSpan(i, stop);
      i = stop;
      continue;
    }
    if (c === "\\") {
      const w = startWord(i);
      w.plain = false;
      w.value += text[i + 1] === undefined ? "\\" : text[i + 1];
      blankSpan(i, i + 2);
      i += 2;
      continue;
    }
    if (c === "'" || c === "\"" || c === "`") {
      const end = skipSpan(text, i + 1, c === "'" ? "sq" : c === "\"" ? "dq" : "bt");
      if (end === -1) return null;
      const w = startWord(i);
      w.plain = false;
      const inner = text.slice(i + 1, end - 1);
      if (c === "`" || (c === "\"" && /[$`]/.test(inner))) w.literal = false;
      w.value += inner;
      blankSpan(i, end);
      i = end;
      continue;
    }
    if (c === "$" && (text[i + 1] === "(" || text[i + 1] === "{")) {
      const kind = text[i + 1] === "{" ? "param" : text[i + 2] === "(" ? "arith" : "cmdsub";
      const end = skipSpan(text, i + (kind === "arith" ? 3 : 2), kind);
      if (end === -1) return null;
      const w = startWord(i);
      w.literal = false; w.plain = false;
      blankSpan(i, end);
      i = end;
      continue;
    }
    if (c === "(" && !word) {
      const end = skipSpan(text, i + 1, "paren");
      if (end === -1) return null;
      blankSpan(i, end);
      if (commandPosition()) stage.group = true;
      else { const w = startWord(i); w.literal = false; w.plain = false; finishWord(end); }
      i = end;
      continue;
    }
    if (c === "{" && commandPosition() && (SPACE.has(text[i + 1]) || text[i + 1] === "\n")) {
      const end = skipSpan(text, i + 1, "brace");
      if (end === -1) return null;
      blankSpan(i, end);
      stage.group = true;
      i = end;
      continue;
    }
    if (commandPosition() && /[a-z]/.test(c)) {
      let j = i;
      while (j < n && /[a-z]/.test(text[j])) j++;
      const reserved = text.slice(i, j);
      if (OPENERS[reserved] && isDelimiter(text[j])) {
        const end = skipSpan(text, j, "compound", OPENERS[reserved], KEEPS_COMMAND_POSITION.has(reserved));
        if (end === -1) return null;
        blankSpan(i, end);
        stage.group = true;
        i = end;
        continue;
      }
    }
    const w = startWord(i);
    if (c === "$") w.literal = false;
    w.value += c;
    i++;
  }
  finishStage(n);
  items.push(item);
  // A trailing `;` or `&` leaves an empty item, which is no command.
  while (items.length > 1) {
    const last = items[items.length - 1];
    if (last.stages.length === 1 && !last.stages[0].group && !last.stages[0].words.length && !last.stages[0].redirects.length) items.pop();
    else break;
  }
  return { items, blank: blank.join("") };
}

// ------------------------------------------------------------- judgements

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// The stage's command word and its arguments, or null for a group.
function command(stage) {
  if (stage.group) return null;
  let k = 0;
  while (k < stage.words.length && stage.words[k].plain && ASSIGNMENT.test(stage.words[k].raw)) k++;
  if (k >= stage.words.length) return null;
  return { name: stage.words[k], args: stage.words.slice(k + 1) };
}

const NULL_DEVICE = (target) => Boolean(target) && (/^\/dev\/null$/.test(target.value) || /^nul$/i.test(target.value) || target.raw === "$null");

// Where fd 1 and fd 2 end after the stage's redirects, read left to right.
// "out" and "err" are gate-check's own streams; anything else is a target word.
function streams(stage) {
  const fds = { 1: "out", 2: "err" };
  for (const r of stage.redirects) {
    if (!r.target) continue;
    if (r.op.startsWith("<")) continue;
    if (r.fd === "both") { fds[1] = r.target; fds[2] = r.target; continue; }
    if (r.op === ">&") {
      const source = r.target.raw;
      if (/^\d+$/.test(source)) { fds[r.fd] = source === "1" || source === "2" ? fds[source] : "other"; continue; }
      if (source === "-") { fds[r.fd] = "closed"; continue; }
      // bash's `>&file` sends both streams to the file.
      if (r.fd === 1) { fds[1] = r.target; fds[2] = r.target; continue; }
    }
    fds[r.fd] = r.target;
  }
  return fds;
}

// The text an EXPECT test can use, or null when EXPECT is a regex that is not
// a plain literal. gate-check tests text EXPECT by substring.
function expectText(expectation) {
  if (!expectation) return null;
  if (expectation.kind === "text") return expectation.value || null;
  if (expectation.kind !== "regex" || expectation.flags) return null;
  const source = String(expectation.source);
  let out = "";
  for (let k = 0; k < source.length; k++) {
    const c = source[k];
    if (c === "\\") {
      const next = source[k + 1];
      if (next === undefined) return null;
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (/[A-Za-z0-9]/.test(next)) return null;
      else out += next;
      k++;
      continue;
    }
    if ("^$.*+?()[]{}|/".includes(c)) return null;
    out += c;
  }
  return out || null;
}

const ECHO_FAMILY = (name) => {
  if (name === "echo" || name === "printf") return name;
  if (/^write-(?:output|host)$/i.test(name)) return name;
  return null;
};

// The last list item, when it is an EXPECT echo: an echo-family command with
// literal arguments that contain EXPECT and whose fd 1 still reaches gate-check.
// Returns { family, cmdSame }; cmdSame is false when cmd.exe would print
// something else: a quoted or escaped name, an assignment prefix (cmd.exe takes
// it as the command), or arguments whose text as written (quotes, backslashes,
// and spacing kept, as cmd.exe's echo prints them) lacks EXPECT.
function expectEcho(item, expected, text) {
  if (item.stages.length !== 1) return null;
  const stage = item.stages[0];
  const cmd = command(stage);
  if (!cmd || !cmd.name.literal) return null;
  const family = ECHO_FAMILY(cmd.name.value);
  if (!family) return null;
  if (!cmd.args.every((w) => w.literal && !/%[A-Za-z_][A-Za-z0-9_]*%/.test(w.raw))) return null;
  const fd1 = streams(stage)[1];
  if (fd1 !== "out" && fd1 !== "err") return null;
  if (!cmd.args.map((w) => w.value).join(" ").includes(expected)) return null;
  const lastArg = cmd.args[cmd.args.length - 1];
  const written = lastArg ? text.slice(cmd.args[0].start, lastArg.start + lastArg.raw.length) : "";
  const cmdSame = cmd.name.plain && cmd.name === stage.words[0] && written.includes(expected);
  return { family, cmdSame };
}

const leadingBang = (item) => Boolean(item.stages[0].words[0]) && item.stages[0].words[0].raw === "!";

// Whether sh reads `... || echo EXPECT` soundly: a `!` leads an item of the
// and-or list before the `||`, or an earlier foreground item is `exec` with a
// command, which replaces the shell so the echo never runs.
function shReadsOrSoundly(items) {
  const n = items.length - 1;
  for (let k = n - 1; k >= 0; k--) {
    if (leadingBang(items[k])) return true;
    if (items[k].op !== "&&" && items[k].op !== "||") break;
  }
  for (let k = 0; k < n; k++) {
    const single = items[k].stages.length === 1 ? command(items[k].stages[0]) : null;
    if (single && single.name.plain && single.name.value === "exec" && single.args.length && items[k + 1].op !== "&") return true;
  }
  return false;
}

function blindCheck(items, expected, text) {
  if (expected === null || items.length < 2) return null;
  const last = items[items.length - 1];
  const echo = expectEcho(last, expected, text);
  if (!echo) return null;
  const { family, cmdSame } = echo;
  const isEcho = family === "echo";
  const shells = family === "printf" ? "sh, bash, and dash, and wherever printf is on PATH" : "PowerShell";
  if (last.op === "||") {
    if (isEcho && !cmdSame) {
      return { shape: "B1", level: "warn", message: "CHECK prints EXPECT with echo from a branch that runs when the command fails (||),"
        + " so a failing oracle passes the gate under sh, bash, and dash (cmd.exe prints this echo differently); " + ABSENCE_FIX };
    }
    if (isEcho && shReadsOrSoundly(items)) {
      return { shape: "B1", level: "warn", message: "CHECK prints EXPECT with echo from a branch that runs when the command fails (||);"
        + " a leading ! or exec makes sh, bash, and dash read it soundly, but cmd.exe runs the echo whatever the command returns,"
        + " so a failing oracle passes the gate there; " + ABSENCE_FIX };
    }
    if (isEcho) {
      return { shape: "B1", level: "error", message: "CHECK prints EXPECT with echo from a branch that runs when the command fails (||),"
        + " so a failing oracle passes the gate on every shell; " + ABSENCE_FIX };
    }
    return { shape: "B1", level: "warn", message: "CHECK prints EXPECT with " + family + " from a branch that runs when the command fails (||),"
      + " so a failing oracle passes the gate under " + shells + "; " + ABSENCE_FIX };
  }
  if (last.op === "&") {
    if (last.caret) {
      return { shape: "B2", level: "warn", message: "CHECK separates the EXPECT " + family + " with ^&, which only cmd.exe reads as intended (a literal &);"
        + " sh, bash, dash, and PowerShell 7 run it whatever the command returns, so a failing oracle passes there; join with && instead" };
    }
    if (isEcho && !cmdSame) {
      return { shape: "B2", level: "warn", message: "CHECK runs the EXPECT echo after a single &, which neither waits for the command nor reads its status,"
        + " so a failing oracle passes the gate under sh, bash, and dash (cmd.exe prints this echo differently); join with && instead" };
    }
    if (isEcho) {
      return { shape: "B2", level: "error", message: "CHECK runs the EXPECT echo after a single &, which neither waits for the command nor reads its status,"
        + " so a failing oracle passes the gate, and under PowerShell 7 the oracle's output may never reach gate-check; join with && instead" };
    }
    return { shape: "B2", level: "warn", message: "CHECK runs the EXPECT " + family + " after a single &, which neither waits for the command nor reads its status,"
      + " so a failing oracle passes the gate under " + shells + "; join with && instead" };
  }
  if (last.op === ";") {
    return { shape: "B3", level: "warn", message: "CHECK ends in a ; list whose last command prints EXPECT, so it runs whatever the earlier commands return,"
      + " and cmd.exe does not split at ; at all, so there the " + family + " becomes arguments to the first command; join with && instead" };
  }
  return null;
}

function maskedStatus(items, blank) {
  const found = [];
  for (const atom of MASKING_ATOMS) {
    const match = atom.exec(blank);
    if (match) found.push({ at: match.index, order: 0, shape: "M1", atom: match[0].trim() });
  }
  // Only the first M5 can be reported, and pipefail is tracked as the list is
  // read, so this stays linear on a long list.
  let pipefail = false;
  for (let k = 0; k < items.length; k++) {
    const item = items[k];
    const single = item.stages.length === 1 ? command(item.stages[0]) : null;
    // `set -o pipefail` (or -eo, -euo) turns it on, `set +o pipefail` off.
    if (single && single.name.value === "set") {
      for (let a = 0; a + 1 < single.args.length; a++) {
        if (single.args[a + 1].value !== "pipefail") continue;
        if (/^-[A-Za-z]*o$/.test(single.args[a].value)) pipefail = true;
        else if (/^\+[A-Za-z]*o$/.test(single.args[a].value)) pipefail = false;
      }
    }
    if (item.stages.length < 2) continue;
    const last = command(item.stages[item.stages.length - 1]);
    if (!last || !last.name.literal) continue;
    const name = last.name.value.slice(last.name.value.lastIndexOf("/") + 1);
    if (!JUDGED_LAST_STAGES.has(name)) continue;
    const next = items[k + 1];
    const nextCmd = next && next.stages.length === 1 ? command(next.stages[0]) : null;
    // A re-raise counts only when it runs after the pipeline (; or &&) and
    // returns the first stage's status.
    const reraised = nextCmd && (next.op === ";" || next.op === "&&") && nextCmd.name.value === "exit" && nextCmd.args.length === 1
      && nextCmd.args[0].raw === "${PIPESTATUS[0]}";
    if (pipefail || reraised) continue;
    const merged = item.pipes.some((p) => p.op === "|&")
      || item.stages.slice(0, -1).some((s) => s.redirects.some((r) => r.fd === 2 && r.op === ">&" && r.target && r.target.raw === "1"));
    found.push({ at: item.pipes[item.pipes.length - 1].at, order: 1, shape: "M5", name, cut: merged && (name === "tail" || name === "head") });
    break;
  }
  if (!found.length) return null;
  found.sort((a, b) => a.at - b.at || a.order - b.order);
  const first = found[0];
  if (first.shape === "M1") {
    return { shape: "M1", level: "warn", message: "CHECK masks the command's exit status with \"" + first.atom + "\", so the gate rests on EXPECT alone;"
      + " remove the mask and let a failing command fail the gate" };
  }
  return { shape: "M5", level: "warn", message: "CHECK pipes into " + first.name + ", whose exit status replaces the command's when pipefail is off,"
    + " so the gate rests on EXPECT alone" + (first.cut ? ", and " + first.name + " after 2>&1 can cut the failure lines from the output" : "")
    + "; run it from a repository Node script, or as bash -o pipefail -c \"...\" with bash declared as a prerequisite"
    + " (double quotes, because cmd.exe splits a single-quoted pipeline)" };
}

function discardedDiagnostics(items) {
  for (const item of items) {
    for (const stage of item.stages) {
      const fd2 = streams(stage)[2];
      if (typeof fd2 === "object" && NULL_DEVICE(fd2)) {
        return { shape: "D1", level: "warn", message: "CHECK sends the command's stderr to a null device, so a failure reaches gate-check without its reason;"
          + " write the output to a file and print it on failure, or let the script print a short failure summary" };
      }
    }
  }
  return null;
}

const RULES = { B: "blind-check", M: "masked-status", D: "discarded-diagnostics" };

export function checkShapes(check, expectation) {
  const read = readList(String(check));
  if (!read) return [];
  const findings = [
    blindCheck(read.items, expectText(expectation), String(check)),
    maskedStatus(read.items, read.blank),
    discardedDiagnostics(read.items),
  ].filter(Boolean);
  return findings.map((f) => ({ rule: RULES[f.shape[0]], shape: f.shape, level: f.level, message: f.message }));
}
