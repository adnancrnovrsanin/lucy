// scan.mjs : the tokenizer of test-integrity.mjs. Dependency-free.
//
// scan(text, path) reads one image (one version of one file) and yields, per
// line: the code with every string, character, and regex literal replaced by
// "" and comments removed; the literal values in order (one per "" in the
// code); the comment text; the column of the first code character (-1 when the
// line holds no code); and, for a line holding block comment text, the line
// the comment opened on. A line holding more than one comment also lists
// them apart (pieces), so each can be read alone. A marker, declaration, or
// assertion inside a string or comment is therefore not code.
//
// Three scanner shapes by extension: slash-comment languages (JS-like, Go,
// Rust, JVM, C#, Swift, PHP, C-like), hash-comment languages (Python, Ruby,
// shell, CoffeeScript, Elixir), and a line-local fallback for every other
// extension that blanks each line on its own, as the hunk rules always have.
//
// Single- and double-quoted strings end at the end of the line in every
// family, so one stray quote poisons one line at most. Only a named table of
// constructs carries state across lines: block comments (nested in Rust,
// Kotlin, Scala, Swift), JS template literals with their ${} holes, triple
// quotes (Python, Java, Kotlin, Groovy, Scala, Swift, Elixir, CoffeeScript),
// Go, Rust, C#, Swift, and C++ raw strings, C# verbatim strings, Ruby and PHP
// heredocs, Ruby =begin comments, CoffeeScript ### comments, and JSX elements
// (in .js, .jsx, .mjs, .cjs, and .tsx files), whose text children are
// literals and whose tags and {} holes are code. An image whose scan ends
// inside one of them is reported in `open` and must not be used.
//
// The code a line yields is final: it must not be blanked again with a quote
// pairing pattern, because a Rust lifetime or label keeps its apostrophe.

const EMPTY = Object.freeze([]);

// Today's per-line blanking: every quoted run on the line becomes "". The
// line-local fallback and the desync floor use it.
export const blankLine = (text) => text.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "\"\"");

const JS_KEYWORDS = new Set(("await break case catch class const continue debugger default delete do else enum export extends " +
  "finally for function if import in instanceof let new of return static switch throw try typeof var void while with yield").split(" "));
const RUBY_KEYWORDS = new Set(("alias and begin break case class def defined? do else elsif end ensure for if in module next not " +
  "or redo rescue retry return then undef unless until when while yield").split(" "));
const GROOVY_KEYWORDS = new Set("assert case def do else for if in instanceof new return switch throw while".split(" "));

const TRIPLE_ESC = (q) => ({ q, escapes: true, greedy: false });
const TRIPLE_RAW = (q) => ({ q, escapes: false, greedy: true });

// sq: what a single quote opens ("string", "char" for the 'x' or '\..' rule,
// "code" when it is never a literal). bt: what a backtick opens. regex: the
// keywords after which a slash starts a regex, for languages with regex
// literals.
const SLASH = { family: "slash", slash: true, nested: false, hash: null, sq: "char", bt: null, triples: [], regex: null };
const HASH = { family: "hash", slash: false, nested: false, hash: "comment", sq: "string", bt: null, triples: [], regex: null };
const LANGS = {
  js: { ...SLASH, sq: "string", bt: "template", regex: JS_KEYWORDS, shebang: true },
  jsx: { ...SLASH, sq: "string", bt: "template", regex: JS_KEYWORDS, shebang: true, jsx: true },
  go: { ...SLASH, bt: "raw", go: true },
  rust: { ...SLASH, nested: true, rustRaw: true },
  java: { ...SLASH, triples: [TRIPLE_ESC("\"\"\"")] },
  kotlin: { ...SLASH, nested: true, triples: [TRIPLE_RAW("\"\"\"")] },
  groovy: { ...SLASH, sq: "string", triples: [TRIPLE_ESC("\"\"\""), TRIPLE_ESC("'''")], regex: GROOVY_KEYWORDS },
  scala: { ...SLASH, nested: true, triples: [TRIPLE_RAW("\"\"\"")] },
  csharp: { ...SLASH, csharp: true },
  swift: { ...SLASH, nested: true, sq: "code", hash: "swift", triples: [TRIPLE_ESC("\"\"\"")] },
  php: { ...SLASH, sq: "string", bt: "string", hash: "php", phpHeredoc: true },
  c: { ...SLASH, cppRaw: true },
  python: { ...HASH, triples: [TRIPLE_ESC("\"\"\""), TRIPLE_ESC("'''")], pyPrefix: true },
  ruby: { ...HASH, bt: "string", regex: RUBY_KEYWORDS, rubyHeredoc: true, rubyPercent: true, charLit: true, rubyBegin: true, rubyIdent: true },
  shell: { ...HASH, hash: "shell", sqRaw: true },
  coffee: { ...HASH, hash: "coffee", triples: [TRIPLE_ESC("\"\"\""), TRIPLE_ESC("'''")] },
  elixir: { ...HASH, triples: [TRIPLE_ESC("\"\"\""), TRIPLE_ESC("'''")], sigil: true, charLit: true },
};
const EXTENSIONS = {
  js: "js", jsx: "js", mjs: "js", cjs: "js", ts: "js", tsx: "js", mts: "js", cts: "js", vue: "js", svelte: "js",
  go: "go", rs: "rust", java: "java", kt: "kotlin", kts: "kotlin", groovy: "groovy", gradle: "groovy", scala: "scala",
  cs: "csharp", swift: "swift", php: "php", c: "c", cc: "c", cpp: "c", cxx: "c", cu: "c", cuh: "c", h: "c", hh: "c", hpp: "c", hxx: "c",
  py: "python", pyi: "python", pyx: "python", rb: "ruby", rake: "ruby", sh: "shell", bash: "shell", zsh: "shell",
  coffee: "coffee", ex: "elixir", exs: "elixir",
};

// Extensions whose JS may hold JSX. TypeScript's .ts, .mts, and .cts cannot
// (there `<T>x` is a type assertion), and .vue and .svelte files hold markup
// around their scripts, so they are read as plain JS.
const JSX_EXTENSIONS = new Set(["js", "jsx", "mjs", "cjs", "tsx"]);

// The scanner language for a path, or null for the line-local fallback.
export function languageOf(path) {
  const base = String(path).split("/").pop();
  const dot = base.lastIndexOf(".");
  if (dot < 0) return null;
  return EXTENSIONS[base.slice(dot + 1).toLowerCase()] || null;
}

function splitLines(text) {
  if (!text) return [];
  const raw = text.split("\n");
  if (raw[raw.length - 1] === "") raw.pop();
  for (let n = 0; n < raw.length; n++) if (raw[n].endsWith("\r")) raw[n] = raw[n].slice(0, -1);
  return raw;
}

const firstNonSpace = (text) => text.search(/\S/);
const PAIRS = { "(": ")", "[": "]", "{": "}", "<": ">" };
const isIdentStart = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c === 36 || c > 127;
const isIdentPart = (c) => isIdentStart(c) || (c >= 48 && c <= 57);
const isDigit = (c) => c >= 48 && c <= 57;
const isSpace = (c) => c === 32 || c === 9 || c === 12 || c === 11;
const WORD_CHAR = /[\w\u0080-\uffff]/;

// Sticky patterns for the per-language openers.
const RUBY_HEREDOC = /<<([~-]?)(["'`]?)([A-Za-z_]\w*)\2/y;
const PHP_HEREDOC = /<<<[ \t]*(["']?)([A-Za-z_]\w*)\1/y;
const RUBY_PERCENT = /%([qQwWiIsxr]?)([^\w\s])/y;
const ELIXIR_SIGIL = /~[A-Za-z]+("""|'''|[/|"'([{<])/y;
const SWIFT_RAW = /(#+)("""|")/y;
const CPP_RAW = /"([^()\\\s]{0,16})\(/y;

const HOLE_SOURCE = 256;
// A regex, %-literal, or sigil that finds no end on its line costs a scan to
// the line end. After this many such misses on one line, further openers on
// that line are read as plain punctuation, so a crafted line stays linear.
const MISSES_PER_LINE = 16;

class Scanner {
  constructor(raw, lang, path) {
    this.raw = raw;
    this.lang = lang;
    this.path = path;
    this.mode = null; // a multi-line comment or string in progress
    this.stack = []; // JS template frames and their ${} holes
    this.pending = []; // heredocs opened on the current line
    this.heredoc = null; // heredoc bodies being read: { queue }
    this.prev = null; // the previous significant token: { t, v }
    this.lines = new Array(raw.length);
    this.n = 0;
    this.missLine = -1; // the line the miss count belongs to
    this.misses = 0;
  }

  // Whether a line-bounded literal may still be scanned for on this line.
  mayScan() {
    if (this.missLine !== this.n) { this.missLine = this.n; this.misses = 0; }
    return this.misses < MISSES_PER_LINE;
  }

  miss() {
    this.misses++;
  }

  run() {
    const { raw, lang } = this;
    for (let n = 0; n < raw.length; n++) {
      this.n = n;
      const line = raw[n];
      const o = { chunks: [], strings: null, comments: null, column: -1, block: 0 };
      let i = 0;
      if (this.heredoc) {
        i = this.heredocLine(line, o);
      } else if (this.mode && this.mode.kind === "begin") {
        this.comment(o, line);
        o.block = this.mode.line;
        if (/^=end(?:\s|$)/.test(line)) this.mode = null;
        i = -1;
      } else if (lang.rubyBegin && !this.mode && !this.stack.length && /^=begin(?:\s|$)/.test(line)) {
        this.mode = { kind: "begin", name: "=begin comment", line: n + 1 };
        this.comment(o, line);
        o.block = n + 1;
        i = -1;
      } else if (n === 0 && lang.shebang && line.startsWith("#!")) {
        this.comment(o, line.slice(2));
        i = -1;
      }
      if (i >= 0) {
        while (i < line.length) {
          if (this.mode) i = this.inMode(line, i, o);
          else if (this.stack.length && this.stack[this.stack.length - 1].kind === "template") i = this.inTemplate(line, i, o);
          else if (this.stack.length && this.stack[this.stack.length - 1].kind === "jsx") i = this.inJsx(line, i, o);
          else i = this.code(line, i, o);
        }
        if (this.mode && this.mode.kind === "string") this.mode.buf.push("\n");
        const top = this.stack[this.stack.length - 1];
        if (!this.mode && top && top.kind === "template") top.buf.push("\n");
      }
      if (this.pending.length) {
        this.heredoc = { queue: this.pending };
        this.pending = [];
      }
      this.lines[n] = this.finish(o);
    }
    let open = null;
    if (this.mode) open = { construct: this.mode.name, line: this.mode.line };
    else if (this.heredoc) open = { construct: "heredoc", line: this.heredoc.queue[0].line };
    else if (this.stack.length) open = { construct: this.stack[0].kind === "jsx" ? "JSX element" : "template literal", line: this.stack[0].line };
    if (lang.go && /_test\.go$/.test(this.path)) this.constraints();
    return { family: lang.family, open, lines: this.lines, raw };
  }

  finish(o) {
    const line = { code: "", strings: o.strings || EMPTY, comment: o.comments ? o.comments.join(" ").trim() : "", column: o.column, block: o.block };
    if (o.column >= 0) line.code = o.chunks.join("").trimEnd();
    if (o.comments && o.comments.length > 1) line.pieces = o.comments;
    return line;
  }

  // A Go build constraint before the package clause of a _test.go file is
  // matched against its comment text, so it is kept on the line.
  constraints() {
    for (let n = 0; n < this.lines.length; n++) {
      const line = this.lines[n];
      if (line.column >= 0) return;
      const text = this.raw[n].trim();
      if (line.block === 0 && /^\/\/(?:go:build\b|\s*\+build\b)/.test(text)) line.constraint = text;
    }
  }

  emit(o, text, at) {
    o.chunks.push(text);
    if (o.column < 0) {
      const k = firstNonSpace(text);
      if (k >= 0) o.column = at + k;
    }
  }

  comment(o, text) {
    (o.comments || (o.comments = [])).push(text.trim());
  }

  // A literal: "" in the code, its value in the line's strings. Returns a
  // reference so a multi-line literal can fill its value when it closes.
  literal(o, at, value) {
    const strings = o.strings || (o.strings = []);
    strings.push(value);
    this.emit(o, "\"\"", at);
    this.prev = { t: "str" };
    return { strings, index: strings.length - 1 };
  }

  operandBefore() {
    const p = this.prev;
    if (!p) return false;
    if (p.t === "ident" || p.t === "num" || p.t === "str" || p.t === "post") return true;
    return p.t === "punct" && (p.v === ")" || p.v === "]" || p.v === "}");
  }

  // A multi-line string opened at `at`; its content starts at `from`.
  openString(o, at, from, spec) {
    const ref = this.literal(o, at, "");
    this.mode = { kind: "string", name: spec.name, close: spec.close, escapes: spec.escapes, doubled: !!spec.doubled, greedy: !!spec.greedy, line: this.n + 1, ref, buf: [] };
    return from;
  }

  openBlock(o, from, close, nested) {
    this.mode = { kind: "block", name: "block comment", close, nested, depth: 1, line: this.n + 1 };
    if (!o.block) o.block = this.n + 1;
    return from;
  }

  inMode(line, i, o) {
    const m = this.mode;
    if (m.kind === "block") {
      if (!o.block) o.block = m.line;
      let j = i;
      while (j < line.length) {
        if (m.nested && line.startsWith("/*", j)) { m.depth++; j += 2; continue; }
        if (line.startsWith(m.close, j)) {
          if (!m.nested || --m.depth === 0) {
            this.comment(o, line.slice(i, j));
            this.mode = null;
            return j + m.close.length;
          }
          j += m.close.length;
          continue;
        }
        j++;
      }
      this.comment(o, line.slice(i));
      return line.length;
    }
    // A multi-line string.
    let j = i;
    while (j < line.length) {
      const c = line[j];
      if (m.escapes && c === "\\") { j += 2; continue; }
      if (m.doubled && c === "\"" && line[j + 1] === "\"") { j += 2; continue; }
      if (line.startsWith(m.close, j)) {
        if (m.greedy) while (line[j + m.close.length] === "\"") j++;
        m.buf.push(line.slice(i, j));
        m.ref.strings[m.ref.index] = m.buf.join("");
        this.mode = null;
        this.prev = { t: "str" };
        return j + m.close.length;
      }
      j++;
    }
    m.buf.push(line.slice(i));
    return line.length;
  }

  inTemplate(line, i, o) {
    const frame = this.stack[this.stack.length - 1];
    let j = i;
    while (j < line.length) {
      const c = line[j];
      if (c === "\\") { j += 2; continue; }
      if (c === "`") {
        frame.buf.push(line.slice(i, j));
        frame.ref.strings[frame.ref.index] = frame.buf.join("");
        this.stack.pop();
        this.prev = { t: "str" };
        return j + 1;
      }
      if (c === "$" && line[j + 1] === "{") {
        frame.buf.push(line.slice(i, j));
        this.stack.push({ kind: "hole", depth: 0, line: this.n, col: j + 2, frame });
        this.emit(o, "${", j);
        this.prev = { t: "punct", v: "{" };
        return j + 2;
      }
      j++;
    }
    frame.buf.push(line.slice(i));
    return line.length;
  }

  // A hole's source goes into its template's value, cut at HOLE_SOURCE
  // characters so nested holes cannot make the copies quadratic.
  closeHole(hole, line, i, o) {
    let source = "";
    for (let n = hole.line; n <= this.n && source.length < HOLE_SOURCE; n++) {
      const text = this.raw[n];
      source += (n > hole.line ? "\n" : "") + text.slice(n === hole.line ? hole.col : 0, n === this.n ? i : text.length);
    }
    if (source.length > HOLE_SOURCE) source = source.slice(0, HOLE_SOURCE) + "...";
    hole.frame.buf.push("${" + source + "}");
    this.stack.pop();
    this.emit(o, "}", i);
    return i + 1;
  }

  // A quoted literal that ends at its closing quote or at the line end.
  lineString(o, line, at, from, quote, escapes) {
    let j = from;
    while (j < line.length) {
      const c = line[j];
      if (escapes && c === "\\") { j += 2; continue; }
      if (c === quote) {
        this.literal(o, at, line.slice(from, j));
        return j + 1;
      }
      j++;
    }
    this.literal(o, at, line.slice(from));
    return line.length;
  }

  // 'x' or '\..' is a character literal; any other apostrophe is code (a Rust
  // lifetime or label, a Scala symbol). Returns the closing quote's index.
  charEnd(line, i) {
    if (line[i + 1] === "\\") {
      for (let k = i + 3; k < line.length && k < i + 14; k++) if (line[k] === "'") return k;
      return -1;
    }
    const cp = line.codePointAt(i + 1);
    if (cp === undefined || line[i + 1] === "'") return -1;
    const close = i + 1 + (cp > 0xffff ? 2 : 1);
    return line[close] === "'" ? close : -1;
  }

  // A regex literal from the slash at i, on this line only; -1 when the line
  // ends first, so the slash is division after all.
  regexEnd(line, i) {
    let inClass = false;
    for (let j = i + 1; j < line.length; j++) {
      const c = line[j];
      if (c === "\\") { j++; continue; }
      if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) return j;
    }
    return -1;
  }

  // A delimited literal (Ruby %-literal, Elixir sigil) closing on this line.
  delimitedEnd(line, from, open) {
    const close = PAIRS[open] || open;
    let depth = 0;
    for (let j = from; j < line.length; j++) {
      const c = line[j];
      if (c === "\\") { j++; continue; }
      if (c === close && depth === 0) return j;
      if (close !== open) {
        if (c === open) depth++;
        else if (c === close) depth--;
      }
    }
    return -1;
  }

  // One line while heredoc bodies are pending. Returns -1 when the line holds
  // no code, or the index where code resumes after a PHP terminator.
  heredocLine(line, o) {
    const queue = this.heredoc.queue;
    const doc = queue[0];
    let end = -1;
    if (doc.php) {
      const m = doc.terminator.exec(line);
      if (m) end = m[0].length;
    } else if ((doc.indent ? line.trim() : line.trimEnd()) === doc.id) {
      end = line.length;
    }
    if (end < 0) {
      doc.buf.push(line);
      return -1;
    }
    doc.ref.strings[doc.ref.index] = doc.buf.join("\n");
    queue.shift();
    if (!queue.length) this.heredoc = null;
    this.prev = { t: "str" };
    return doc.php && !this.heredoc ? end : -1;
  }

  // A JSX tag opening at the `<` at i: the end of its name (just past the `<`
  // for a fragment), or -1. In code position (`first`), a TSX generic arrow
  // (`<T,>`, `<T extends U>`, `<const T,>`) and a name followed by anything a
  // tag cannot hold are not tags.
  jsxTagStart(line, i, first) {
    let j = i + 1;
    if (line[j] === ">") return j;
    if (!isIdentStart(line.charCodeAt(j))) return -1;
    while (j < line.length && (isIdentPart(line.charCodeAt(j)) || line[j] === "." || line[j] === ":" || line[j] === "-")) j++;
    if (!first) return j;
    let k = j;
    while (k < line.length && isSpace(line.charCodeAt(k))) k++;
    if (k >= line.length) return j;
    const c = line[k];
    if (c === ">" || c === "/" || c === "{") return j;
    if (!isIdentStart(line.charCodeAt(k))) return -1;
    if (k > j && (/^extends(?![\w$])/.test(line.slice(k, k + 8)) || line.slice(i + 1, j) === "const")) return -1;
    return k > j ? j : -1;
  }

  openJsx(o, line, i, end) {
    this.stack.push({ kind: "jsx", phase: "tag", line: this.n + 1 });
    this.emit(o, line.slice(i, end), i);
    this.prev = { t: "punct", v: "<" };
    return end;
  }

  // Inside a JSX element: its tag (attributes, strings, {} holes, comments),
  // its text children (one literal per run of text on a line), or its
  // closing tag.
  inJsx(line, i, o) {
    const frame = this.stack[this.stack.length - 1];
    const ch = line[i];
    const openHole = (at) => {
      this.stack.push({ kind: "jsxHole", depth: 0 });
      this.emit(o, "{", at);
      this.prev = { t: "punct", v: "{" };
      return at + 1;
    };
    if (frame.phase === "close") {
      const k = line.indexOf(">", i);
      if (k < 0) { this.emit(o, line.slice(i), i); return line.length; }
      this.emit(o, line.slice(i, k + 1), i);
      this.stack.pop();
      this.prev = { t: "str" };
      return k + 1;
    }
    if (frame.phase === "tag") {
      if (isSpace(line.charCodeAt(i))) {
        let j = i + 1;
        while (j < line.length && isSpace(line.charCodeAt(j))) j++;
        o.chunks.push(line.slice(i, j));
        return j;
      }
      if (ch === "/" && line[i + 1] === ">") {
        this.emit(o, "/>", i);
        this.stack.pop();
        this.prev = { t: "str" };
        return i + 2;
      }
      if (ch === ">") { this.emit(o, ">", i); frame.phase = "text"; return i + 1; }
      if (ch === "{") return openHole(i);
      if (ch === "\"" || ch === "'") return this.lineString(o, line, i, i + 1, ch, false);
      if (ch === "/" && line[i + 1] === "/") { this.comment(o, line.slice(i + 2)); return line.length; }
      if (ch === "/" && line[i + 1] === "*") return this.openBlock(o, i + 2, "*/", false);
      let j = i + 1;
      if (isIdentPart(line.charCodeAt(i))) while (j < line.length && isIdentPart(line.charCodeAt(j))) j++;
      this.emit(o, line.slice(i, j), i);
      return j;
    }
    // Text: up to a hole, a closing tag, or a child tag.
    let j = i;
    while (j < line.length) {
      const c = line[j];
      if (c === "{") break;
      if (c === "<" && (line[j + 1] === "/" || this.jsxTagStart(line, j, false) >= 0)) break;
      j++;
    }
    const run = line.slice(i, j);
    const text = run.trim();
    if (text) {
      const lead = run.length - run.trimStart().length;
      if (lead) o.chunks.push(run.slice(0, lead));
      this.literal(o, i + lead, text);
      const trail = run.length - run.trimEnd().length;
      if (trail) o.chunks.push(run.slice(run.length - trail));
    } else if (run) {
      o.chunks.push(run);
    }
    if (j >= line.length) return j;
    if (line[j] === "{") return openHole(j);
    if (line[j + 1] === "/") {
      this.emit(o, "</", j);
      frame.phase = "close";
      return j + 2;
    }
    return this.openJsx(o, line, j, this.jsxTagStart(line, j, false));
  }

  code(line, i, o) {
    const lang = this.lang;
    const c = line.charCodeAt(i);
    const ch = line[i];

    if (isSpace(c)) {
      let j = i + 1;
      while (j < line.length && isSpace(line.charCodeAt(j))) j++;
      o.chunks.push(line.slice(i, j));
      return j;
    }

    // Comments.
    if (lang.slash && ch === "/") {
      if (line[i + 1] === "/") { this.comment(o, line.slice(i + 2)); return line.length; }
      if (line[i + 1] === "*") return this.openBlock(o, i + 2, "*/", lang.nested);
    }
    if (ch === "#") {
      const hash = lang.hash;
      if (hash === "comment" || (hash === "php" && line[i + 1] !== "[") ||
          (hash === "shell" && (i === 0 || /[\s;&|()]/.test(line[i - 1])))) {
        this.comment(o, line.slice(i + 1));
        return line.length;
      }
      if (hash === "coffee") {
        if (line.startsWith("###", i) && line[i + 3] !== "#") return this.openBlock(o, i + 3, "###", false);
        this.comment(o, line.slice(i + 1));
        return line.length;
      }
      if (hash === "swift") {
        SWIFT_RAW.lastIndex = i;
        const m = SWIFT_RAW.exec(line);
        if (m) {
          const from = i + m[0].length;
          if (m[2] === "\"\"\"") return this.openString(o, i, from, { name: "raw string", close: "\"\"\"" + m[1], escapes: false });
          const close = line.indexOf("\"" + m[1], from);
          if (close >= 0) { this.literal(o, i, line.slice(from, close)); return close + 1 + m[1].length; }
          this.literal(o, i, line.slice(from));
          return line.length;
        }
      }
    }

    // Literals.
    for (const triple of lang.triples) {
      if (line.startsWith(triple.q, i)) {
        return this.openString(o, i, i + 3, { name: "triple-quoted string", close: triple.q, escapes: triple.escapes, greedy: triple.greedy });
      }
    }
    if (lang.csharp && (ch === "\"" || ch === "@" || ch === "$")) {
      let j = i;
      let verbatim = false;
      while (line[j] === "@" || line[j] === "$") { if (line[j] === "@") verbatim = true; j++; }
      if (line[j] === "\"") {
        if (verbatim) return this.openString(o, i, j + 1, { name: "verbatim string", close: "\"", escapes: false, doubled: true });
        let run = 0;
        while (line[j + run] === "\"") run++;
        if (run >= 3) return this.openString(o, i, j + run, { name: "raw string", close: "\"".repeat(run), escapes: false });
        return this.lineString(o, line, i, j + 1, "\"", true);
      }
    }
    if (ch === "\"") return this.lineString(o, line, i, i + 1, "\"", true);
    if (ch === "'") {
      if (lang.sq === "string") return this.lineString(o, line, i, i + 1, "'", !lang.sqRaw);
      if (lang.sq === "char") {
        const end = this.charEnd(line, i);
        if (end >= 0) { this.literal(o, i, line.slice(i + 1, end)); return end + 1; }
      }
      this.emit(o, "'", i);
      this.prev = { t: "punct", v: "'" };
      return i + 1;
    }
    if (ch === "`") {
      if (lang.bt === "template") {
        const ref = this.literal(o, i, "");
        this.stack.push({ kind: "template", ref, buf: [], line: this.n + 1 });
        return i + 1;
      }
      if (lang.bt === "raw") return this.openString(o, i, i + 1, { name: "raw string", close: "`", escapes: false });
      if (lang.bt === "string") return this.lineString(o, line, i, i + 1, "`", true);
    }

    // Words: identifiers, keywords, and literal prefixes.
    if (isIdentStart(c)) {
      let j = i + 1;
      while (j < line.length && isIdentPart(line.charCodeAt(j))) j++;
      if (lang.rubyIdent && (line[j] === "?" || line[j] === "!") && line[j + 1] !== "=") j++;
      const word = line.slice(i, j);
      const next = line[j];
      if (lang.rustRaw) {
        if ((word === "r" || word === "br" || word === "cr") && (next === "\"" || next === "#")) {
          let hashes = 0;
          while (line[j + hashes] === "#") hashes++;
          if (line[j + hashes] === "\"") {
            return this.openString(o, i, j + hashes + 1, { name: "raw string", close: "\"" + "#".repeat(hashes), escapes: false });
          }
        }
        if ((word === "b" || word === "c") && next === "\"") return this.lineString(o, line, i, j + 1, "\"", true);
        if (word === "b" && next === "'") {
          const end = this.charEnd(line, j);
          if (end >= 0) { this.literal(o, i, line.slice(j + 1, end)); return end + 1; }
        }
      }
      if (lang.cppRaw && /^(?:u8|u|U|L)?R$/.test(word) && next === "\"") {
        CPP_RAW.lastIndex = j;
        const m = CPP_RAW.exec(line);
        if (m) return this.openString(o, i, j + m[0].length, { name: "raw string", close: ")" + m[1] + "\"", escapes: false });
      }
      if (lang.pyPrefix && /^[rRbBuUfFtT]{1,2}$/.test(word) && (next === "\"" || next === "'")) {
        for (const triple of lang.triples) {
          if (line.startsWith(triple.q, j)) {
            return this.openString(o, i, j + 3, { name: "triple-quoted string", close: triple.q, escapes: triple.escapes });
          }
        }
        return this.lineString(o, line, i, j + 1, next, true);
      }
      const member = this.prev && this.prev.t === "punct" && this.prev.v === ".";
      const keyword = !member && lang.regex && lang.regex.has(word);
      this.emit(o, word, i);
      this.prev = { t: keyword ? "kw" : "ident", v: word };
      return j;
    }
    if (isDigit(c) || (ch === "." && isDigit(line.charCodeAt(i + 1)))) {
      let j = i + 1;
      while (j < line.length && /[\w.]/.test(line[j]) && !(line[j] === "." && line[j + 1] === ".")) j++;
      this.emit(o, line.slice(i, j), i);
      this.prev = { t: "num" };
      return j;
    }

    // Punctuation, some of it opening a literal.
    if (ch === "/" && lang.regex && !this.operandBefore() && this.mayScan()) {
      const end = this.regexEnd(line, i);
      if (end >= 0) {
        let j = end + 1;
        while (j < line.length && /[A-Za-z]/.test(line[j])) j++;
        this.literal(o, i, line.slice(i + 1, end));
        return j;
      }
      this.miss();
    }
    if (ch === "<" && lang.jsx && !this.operandBefore()) {
      const end = this.jsxTagStart(line, i, true);
      if (end >= 0) return this.openJsx(o, line, i, end);
    }
    if (ch === "<" && lang.phpHeredoc) {
      PHP_HEREDOC.lastIndex = i;
      const m = PHP_HEREDOC.exec(line);
      if (m) {
        const ref = this.literal(o, i, "");
        const terminator = new RegExp("^\\s*" + m[2] + "(?![\\w\\u0080-\\uffff])");
        this.pending.push({ php: true, id: m[2], terminator, ref, buf: [], line: this.n + 1 });
        return i + m[0].length;
      }
    }
    if (ch === "<" && lang.rubyHeredoc) {
      RUBY_HEREDOC.lastIndex = i;
      const m = RUBY_HEREDOC.exec(line);
      if (m) {
        const bare = !m[1];
        const opens = !bare || m[2] || !this.operandBefore() ||
          (this.prev.t === "ident" && isSpace(line.charCodeAt(i - 1)) && /^[A-Z][A-Z0-9_]*$/.test(m[3]));
        if (opens) {
          const ref = this.literal(o, i, "");
          this.pending.push({ php: false, id: m[3], indent: !bare, ref, buf: [], line: this.n + 1 });
          return i + m[0].length;
        }
      }
    }
    if (ch === "%" && lang.rubyPercent && !this.operandBefore() && this.mayScan()) {
      RUBY_PERCENT.lastIndex = i;
      const m = RUBY_PERCENT.exec(line);
      if (m) {
        const from = i + m[0].length;
        const end = this.delimitedEnd(line, from, m[2]);
        if (end >= 0) {
          let j = end + 1;
          if (m[1] === "r") while (j < line.length && /[a-z]/.test(line[j])) j++;
          this.literal(o, i, line.slice(from, end));
          return j;
        }
        this.miss();
      }
    }
    if (ch === "~" && lang.sigil && this.mayScan()) {
      ELIXIR_SIGIL.lastIndex = i;
      const m = ELIXIR_SIGIL.exec(line);
      if (m) {
        const from = i + m[0].length;
        if (m[1].length === 3) return this.openString(o, i, from, { name: "triple-quoted string", close: m[1], escapes: true });
        const end = this.delimitedEnd(line, from, m[1]);
        if (end >= 0) {
          let j = end + 1;
          while (j < line.length && /[a-z]/.test(line[j])) j++;
          this.literal(o, i, line.slice(from, end));
          return j;
        }
        this.miss();
      }
    }
    if (ch === "?" && lang.charLit && !this.operandBefore() && i + 1 < line.length && !isSpace(line.charCodeAt(i + 1))) {
      if (line[i + 1] === "\\" && i + 2 < line.length) { this.literal(o, i, line.slice(i + 1, i + 3)); return i + 3; }
      if (!WORD_CHAR.test(line[i + 2] || "")) { this.literal(o, i, line[i + 1]); return i + 2; }
    }
    if (ch === "{" || ch === "}") {
      const top = this.stack[this.stack.length - 1];
      if (top && (top.kind === "hole" || top.kind === "jsxHole")) {
        if (ch === "{") top.depth++;
        else if (top.depth > 0) top.depth--;
        else if (top.kind === "hole") return this.closeHole(top, line, i, o);
        else {
          this.stack.pop();
          this.emit(o, "}", i);
          this.prev = { t: "punct", v: "}" };
          return i + 1;
        }
      }
    }
    if ((ch === "+" || ch === "-") && line[i + 1] === ch) {
      this.emit(o, ch + ch, i);
      this.prev = this.operandBefore() ? { t: "post" } : { t: "punct", v: ch + ch };
      return i + 2;
    }
    this.emit(o, ch, i);
    this.prev = { t: "punct", v: ch };
    return i + 1;
  }
}

// One image: { family, language, lines, raw, open }. `open` is null, or the
// multi-line construct the scan ended inside ({ construct, line }), in which
// case the image must be reported as not scanned.
export function scan(text, path) {
  const raw = splitLines(text);
  const language = languageOf(path);
  if (!language) {
    const lines = raw.map((line) => {
      const strings = [];
      const code = line.replace(/(["'`])((?:\\.|(?!\1).)*)\1/g, (whole, quote, value) => { strings.push(value); return "\"\""; }).trimEnd();
      return { code, strings: strings.length ? strings : EMPTY, comment: "", column: firstNonSpace(code), block: 0 };
    });
    return { family: "line", language: null, lines, raw, open: null };
  }
  const ext = String(path).split("/").pop().split(".").pop().toLowerCase();
  const lang = language === "js" && JSX_EXTENSIONS.has(ext) ? LANGS.jsx : LANGS[language];
  const result = new Scanner(raw, lang, String(path)).run();
  return { ...result, language };
}

// The desync floor. `match(text)` is today's line-local marker matcher: it is
// called with each raw line, and with each line's tokenized code (or its kept
// Go build constraint). When the line-local count rises from pre to post by
// more than the tokenized count, every post line the line-local matcher sees
// and the tokenizer does not is returned as { line, text }, except as many of
// them as the pre-image held with the same text. `pre` is null for an added
// file.
export function desyncFloor(pre, post, match) {
  const tally = (image) => {
    const result = { local: 0, tokenized: 0, hidden: [] };
    if (!image) return result;
    for (let n = 0; n < image.raw.length; n++) {
      const line = image.lines[n];
      const local = match(image.raw[n]);
      const tokenized = (line.column >= 0 && match(line.code)) || (line.constraint ? match(line.constraint) : false);
      if (local) result.local++;
      if (tokenized) result.tokenized++;
      if (local && !tokenized) result.hidden.push(n);
    }
    return result;
  };
  const before = tally(pre);
  const after = tally(post);
  if (after.local - before.local <= after.tokenized - before.tokenized) return [];
  const key = (text) => text.trim().replace(/\s+/g, " ");
  const seen = new Map();
  for (const n of before.hidden) {
    const k = key(pre.raw[n]);
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  const out = [];
  for (const n of after.hidden) {
    const k = key(post.raw[n]);
    if (seen.get(k)) { seen.set(k, seen.get(k) - 1); continue; }
    out.push({ line: n + 1, text: post.raw[n].trim() });
  }
  return out;
}
