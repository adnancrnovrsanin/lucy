// prettier-layout.mjs : rewrites a JS test file's titled test and group calls
// in the layout Prettier gives a call whose arguments do not fit one line:
// the open paren ends its line, each argument sits on a line of its own with
// a trailing comma, and the close paren starts the last line.
//
//   it('adds', () => { expect(add(1, 2)).toBe(3); });
//
// becomes
//
//   it(
//     'adds',
//     () => { expect(add(1, 2)).toBe(3); },
//   );
//
// The status and integrity suites run their body-pairing and gate cases in
// both layouts and require the same verdict from each (layout fixes, stage 1).

const WORD = /(?<![\w$.])(?:it|test|describe)(?![\w$])/g;
const JS_FILE = /\.[cm]?[jt]sx?$/;

// The offset after the string literal opening at i.
function stringEnd(text, i) {
  const quote = text[i];
  for (let k = i + 1; k < text.length; k++) {
    if (text[k] === "\\") { k++; continue; }
    if (text[k] === quote) return k + 1;
  }
  return text.length;
}

// The offset of the bracket closing the one at `open`, strings skipped.
function closeOf(text, open) {
  let depth = 0;
  for (let k = open; k < text.length; k++) {
    const c = text[k];
    if (c === "'" || c === "\"" || c === "`") { k = stringEnd(text, k) - 1; continue; }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { depth--; if (depth === 0) return k; }
  }
  return -1;
}

// Top-level argument texts of the call whose paren opens at `open`.
function argsOf(text, open, close) {
  const out = [];
  let from = open + 1;
  for (let k = open + 1; k < close; k++) {
    const c = text[k];
    if (c === "'" || c === "\"" || c === "`") { k = stringEnd(text, k) - 1; continue; }
    if (c === "(" || c === "[" || c === "{") { k = closeOf(text, k); continue; }
    if (c === ",") { out.push(text.slice(from, k).trim()); from = k + 1; }
  }
  const last = text.slice(from, close).trim();
  if (last) out.push(last);
  return out;
}

// The paren of the last call in the chain starting at `at` (the titled call
// of it.skipIf(c)(, test.each([...])(, describe.only(), or -1.
function titledCall(text, at) {
  let k = at;
  let last = -1;
  for (let step = 0; step < 8; step++) {
    const member = /^\.[A-Za-z_$][\w$]*/.exec(text.slice(k, k + 40));
    if (member) { k += member[0].length; continue; }
    if (text[k] !== "(") break;
    const close = closeOf(text, k);
    if (close < 0) return -1;
    last = k;
    k = close + 1;
  }
  return last;
}

function relayout(text) {
  const starts = [];
  for (let m = WORD.exec(text); m; m = WORD.exec(text)) starts.push(m.index + m[0].length);
  let out = text;
  for (const at of starts.reverse()) {
    const open = titledCall(out, at);
    if (open < 0) continue;
    const close = closeOf(out, open);
    if (close < 0) continue;
    const args = argsOf(out, open, close);
    if (args.length < 2) continue;
    const lineStart = out.lastIndexOf("\n", at) + 1;
    const indent = /^[ \t]*/.exec(out.slice(lineStart))[0];
    const inner = indent + "  ";
    const body = args.map((a) => inner + a.replace(/\n/g, "\n  ") + ",\n").join("");
    out = out.slice(0, open + 1) + "\n" + body + indent + out.slice(close);
  }
  return out;
}

// The lines of `rows` in Prettier's broken-call layout; any file but JS and
// TS is returned as it is.
export function prettierLayout(path, rows) {
  if (!rows || !JS_FILE.test(path)) return rows;
  return relayout(rows.join("\n")).split("\n");
}

// A finding's verdict without its line number and the line it quotes: its
// level (status suite) or rule (integrity suite), its path, and its message.
// Status findings read "level path:line message: text", integrity findings
// "path:line: message: text  [rule]".
export function verdictOf(text) {
  const rule = (/ {2}\[[\w-]+\]$/.exec(text) || [""])[0];
  const t = text.slice(0, text.length - rule.length).replace(/:\d+(?=[: ])/, "");
  const lead = (/^[^ :]+: |^\S+ \S+ /.exec(t) || [""])[0];
  return lead + t.slice(lead.length).replace(/(?:: | now \w+ by ).*$/, "") + rule;
}
