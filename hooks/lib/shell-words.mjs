// The guard's reader (ADR-0020). readCommands(text, dialect) splits a shell
// command into its depth-0 simple commands, each { words, assigns, rawAssigns,
// conn, opaque, src }. A word carries its value after quote removal, whether it
// is literal (no expansion, no unquoted glob character), and its raw text; assigns
// are the leading NAME=value words (sh), rawAssigns their raw text. conn is the
// connector before the command ("start", ";", "\n", "&&", "||", "|", "&"); opaque
// is 1 when its text holds a span that may change variables in this shell, 2 when
// one may also define a function, 0 otherwise; src is its raw text; call is true
// after PowerShell's call operator, which is not a word. A command with
// no words (assignments or redirections only) is kept for conn and opaque.
// Quotes, groups, substitutions, compound commands, script blocks, here-strings,
// and heredoc bodies are opaque spans: skipped to their closer and never read as
// commands. On unbalanced input sh keeps the commands of the complete lines
// before the line where the unclosed span opened, and PowerShell reads nothing,
// as each shell runs it. Iterative and linear. Pure, zero dependencies, Node 16+.

const OPENERS = { if: "fi", for: "done", while: "done", until: "done", select: "done", case: "esac" };
const KEYWORD = /(if|for|while|until|select|case|fi|done|esac|then|do|else|elif)(?=[\s;&|()<>]|$)/y;
const COMMAND_FOLLOWS = new Set(["if", "while", "until", "then", "do", "else", "elif"]);
const SPACE = " \t\r\f\v";
const DELIM = " \t\r\n;&|()<>";
const PS_SQ = "'‘’‚‛";
const PS_DQ = "\"“”„";
// sh text that may assign in this shell: ${ cmd; } (2); $(( )), $[ ], or ${...} with an operator (1).
const codeLevel = (s) => (/\$\{[\s|]/.test(s) ? 2 : /\$\(\(|\$\[|\$\{(?![A-Za-z_]\w*\})/.test(s) ? 1 : 0);

export function readCommands(text, dialect) {
  const ps = dialect === "powershell";
  const esc = ps ? "`" : "\\";
  const sq = ps ? PS_SQ : "'";
  const dq = ps ? PS_DQ : '"';
  const n = text.length;
  const commands = [];
  const fresh = (conn) => ({ conn, opaque: 0, start: -1, rawAssigns: [] });
  let words = [], assigns = [], heredocs = [], meta = fresh("start");
  let word = null, redirect = false, cont = false, safe = 0, i = 0;

  const begin = (at = i) => {
    if (!word) word = { value: "", literal: true, quoted: false, assign: false, eq: false, start: at, level: 0 };
    if (meta.start < 0) meta.start = at;
    cont = false;
  };
  const endWord = () => {
    if (!word) return;
    const raw = text.slice(word.start, i);
    meta.opaque = Math.max(meta.opaque, word.level, ps || !raw.includes("$") ? 0 : codeLevel(raw));
    if (redirect) redirect = false;
    else if (!ps && !words.length && word.assign) assigns.push(word.value), meta.rawAssigns.push(raw);
    else words.push({ value: word.value, literal: word.literal, raw });
    word = null;
  };
  // An empty segment keeps the connector before it, so "a &\nb" reads b after "&".
  const endCommand = (next) => {
    endWord();
    if (meta.start >= 0) commands.push(Object.assign(meta, { words, assigns, src: text.slice(meta.start, i) })), (meta = fresh(next));
    (words = []), (assigns = []), (redirect = false);
  };
  const finish = (unbalanced) => {
    if (unbalanced) return { commands: ps ? [] : commands.slice(0, safe), unbalanced };
    endCommand();
    return { commands, unbalanced };
  };
  const toLineEnd = () => {
    const e = text.indexOf("\n", i);
    i = e < 0 ? n : e;
  };

  // After "<<" or "<<-": read the delimiter word and queue its body.
  function heredoc() {
    const strip = text[i] === "-";
    if (strip) i++;
    while (i < n && SPACE.includes(text[i])) i++;
    let tag = "", quoted = false;
    while (i < n && !DELIM.includes(text[i])) {
      const c = text[i];
      quoted = quoted || "'\"\\".includes(c);
      const j = c === "'" || c === '"' ? text.indexOf(c, i + 1) : -2;
      if (j === -2) (tag += c === "\\" ? text[i + 1] || "" : c), (i += c === "\\" ? 2 : 1);
      else (tag += text.slice(i + 1, j < 0 ? n : j)), (i = j < 0 ? n : j + 1);
    }
    heredocs.push({ tag, strip, quoted, owner: meta });
  }

  // Just after a newline: skip every queued heredoc body. An unterminated body
  // runs to the end of the text, as bash runs it.
  function bodies() {
    for (const { tag, strip, quoted, owner } of heredocs) {
      while (i < n) {
        const e = text.indexOf("\n", i) < 0 ? n : text.indexOf("\n", i);
        const line = text.slice(i, e).replace(/\r$/, "").replace(strip ? /^\t+/ : /^(?!)/, "");
        i = Math.min(e + 1, n);
        if (line === tag) break;
        if (!quoted && line.includes("$")) owner.opaque = Math.max(owner.opaque, codeLevel(line));
      }
    }
    heredocs = [];
  }

  // PowerShell block comments and here-strings: 1 skipped, 0 none here, -1 unclosed.
  function atomic() {
    const c = text[i];
    const d = text[i + 1];
    let close;
    if (c === "<" && d === "#") close = /#>/g;
    else if (c === "@" && d && (sq + dq).includes(d) && /^[ \t]*\r?\n/.test(text.slice(i + 2, i + 64))) {
      close = new RegExp(`\\n[${sq.includes(d) ? sq : dq}]@`, "g");
    } else return 0;
    close.lastIndex = i + 2;
    if (!close.exec(text)) return -1;
    i = close.lastIndex;
    return 1;
  }

  // At i, the opener of an opaque span? Advance past it and return its closer.
  function opener(braceOpens) {
    const c = text[i];
    const d = text[i + 1];
    let frame = null, len = 1;
    if (sq.includes(c)) frame = "sq";
    else if (dq.includes(c)) frame = "dq";
    else if (!ps && c === "$" && (d === "'" || d === '"')) (frame = d === "'" ? "ansi" : "dq"), (len = 2);
    else if (d === "(" && (c === "$" || (ps ? c === "@" : c === "<" || c === ">"))) (frame = ")"), (len = 2);
    else if (d === "{" && (c === "$" || (ps && c === "@"))) (frame = "}"), (len = 2);
    else if (c === "(") frame = ")";
    else if (c === "{" && braceOpens) frame = "}";
    else if (!ps && c === "`") frame = "bt";
    if (frame) i += len;
    return frame;
  }

  // Skips to the end of the span whose closer is on the stack. False at the end of the text.
  function skip(stack) {
    let atCmd = true, delim = true;
    while (stack.length) {
      if (i >= n) return false;
      const top = stack[stack.length - 1];
      const c = text[i];
      const d = text[i + 1];
      if (top === "sq") {
        if (sq.includes(c)) ps && d && sq.includes(d) ? i++ : stack.pop();
        i++;
      } else if (top === "ansi" || top === "bt") {
        if (c === "\\") i++;
        else if (c === (top === "bt" ? "`" : "'")) stack.pop();
        i++;
      } else if (top === "dq") {
        if (c === esc) i++;
        else if (dq.includes(c)) ps && d && dq.includes(d) ? i++ : stack.pop();
        else if (c === "$" && (d === "(" || (!ps && d === "{"))) stack.push(d === "(" ? ")" : "}"), i++;
        else if (!ps && c === "`") stack.push("bt");
        i++;
      } else if (c === "\n") {
        i++;
        if (heredocs.length) bodies();
        atCmd = delim = true;
      } else if (SPACE.includes(c)) (i++), (delim = true);
      else if (c === esc) (i += 2), (delim = atCmd = false);
      else if (c === "#" && delim) toLineEnd();
      else {
        const a = ps ? atomic() : 0;
        if (a < 0) return false;
        if (a > 0) continue;
        if (!ps && c === "<" && d === "<" && text[i + 2] !== "<") {
          i += 2;
          heredoc();
          continue;
        }
        const frame = opener(true);
        if (frame) {
          stack.push(frame);
          atCmd = delim = true;
          continue;
        }
        if (c === ")" || c === "}" || ";&|".includes(c)) {
          if (c === top) stack.pop();
          i++;
          atCmd = delim = true;
          continue;
        }
        KEYWORD.lastIndex = i;
        const m = !ps && delim ? KEYWORD.exec(text) : null;
        if (m && atCmd && OPENERS[m[1]]) stack.push(OPENERS[m[1]]);
        else if (m && atCmd && m[1] === top) stack.pop();
        atCmd = !!m && COMMAND_FOLLOWS.has(m[1]);
        i += m ? m[1].length : 1;
        delim = false;
      }
    }
    return true;
  }

  // Adds the text of a closed span to the current word.
  function piece(start, frame) {
    const inner = text.slice(start + (frame === "ansi" || text[start] === "$" ? 2 : 1), i - 1);
    if (frame === "sq") word.value += ps ? inner.replace(/(['‘-‛])['‘-‛]/g, "$1") : inner;
    else if (frame === "ansi") word.value += inner.replace(/\\([\s\S])/g, "$1");
    else if (frame === "dq") {
      if (/[$`]/.test(inner)) word.literal = false;
      if (ps && inner.includes("$(")) word.level = 2;
      word.value += ps ? inner.replace(/`([\s\S])/g, "$1") : inner.replace(/\\([$`"\\\n])/g, "$1");
    } else {
      // PowerShell runs every span but ${name} in this scope. In sh a group, compound
      // command, or function body may define a function (2), a subshell may not (1);
      // substitutions are read from the raw word by codeLevel.
      const lead = text[start];
      // Read the text, not the growing value, so adjacent spans cost linear time.
      const sub = word.start === start || text[start - 1] === "=" ? 1 : 2;
      const level = ps ? (lead === "$" && text[start + 1] === "{" ? 0 : 2) : lead === "(" ? sub : /[{\w]/.test(lead) ? 2 : 0;
      return (word.level = Math.max(word.level, level)), (word.value += text.slice(start, i)), (word.literal = false);
    }
    word.quoted = true;
  }

  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === "\n") {
      endWord();
      i++;
      if (heredocs.length) bodies();
      if (!cont) endCommand("\n"), (safe = commands.length);
    } else if (SPACE.includes(c)) endWord(), i++;
    else if (c === esc && (d === "\n" || (d === "\r" && text[i + 2] === "\n"))) {
      if (ps) endWord();
      i += d === "\n" ? 2 : 3;
    } else if (c === esc) begin(), (word.value += d || ""), (i += 2);
    else if (c === "#" && !word) toLineEnd();
    else if (ps && c === "<" && d === "#") {
      endWord();
      if (atomic() < 0) return finish(true);
    } else if (c === ";" || c === "|" || (c === "&" && d === "&")) {
      const conn = c === ";" ? ";" : c === "&" ? "&&" : d === "|" ? "||" : "|";
      // PowerShell 7 continues a pipeline or chain on a line that starts with its operator.
      if (ps && meta.start < 0 && conn !== ";") meta.conn = conn;
      endCommand(conn);
      cont = c !== ";";
      i += (c === "|" && (d === "|" || (!ps && d === "&"))) || c === "&" ? 2 : 1;
    } else if (c === "&" && !ps && d === ">") {
      endWord();
      redirect = true;
      i += text[i + 2] === ">" ? 3 : 2;
    } else if (c === "&") {
      if (!ps || word || words.length) endCommand("&"), (cont = false);
      else meta.call = true;
      i++;
    } else if (!ps && c === "<" && d === "<" && text[i + 2] !== "<") {
      endWord();
      if (meta.start < 0) meta.start = i;
      i += 2;
      heredoc();
    } else if ((c === "<" || c === ">") && (ps || d !== "(")) {
      if (word && !word.quoted && /^(\d+|\*)$/.test(word.value)) word = null;
      else endWord();
      i++;
      for (let k = 0; k < 2 && i < n && "<>&|".includes(text[i]); k++) i++;
      redirect = true;
    } else if (ps && c === ",") endWord(), i++;
    else {
      const start = i;
      let frame = null;
      if (!ps && !word && !words.length) {
        KEYWORD.lastIndex = i;
        const m = KEYWORD.exec(text);
        if (m && OPENERS[m[1]]) (frame = OPENERS[m[1]]), (i += m[1].length);
      }
      const here = ps && c === "@" ? atomic() : 0;
      if (here < 0) return finish(true);
      begin(start);
      if (here > 0) {
        (word.value += text.slice(start, i)), (word.literal = false);
        if (PS_DQ.includes(d) && text.slice(start, i).includes("$(")) word.level = 2;
        continue;
      }
      if (!frame) frame = opener(ps || (word.value === "" && (d === undefined || " \t\r\n".includes(d))));
      if (frame) {
        if (!skip([frame])) return finish(true);
        piece(start, frame);
        continue;
      }
      if ("*?[{$".includes(c) || (c === "~" && !word.value)) word.literal = false;
      // Only a word's first "=" can make it an assignment, so a word of many costs linear time.
      if (!ps && c === "=" && !word.quoted && !word.eq && /^[A-Za-z_]\w*$/.test(word.value)) word.assign = true;
      if (c === "=") word.eq = true;
      word.value += c;
      i++;
    }
  }
  return finish(false);
}
