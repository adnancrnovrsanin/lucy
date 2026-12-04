// Same-command variables for the guard (ADR-0020, amended 2026-12-04).
// createVars(dialect, size) walks the depth-0 commands of readCommands in text
// order: enter(cmd) before a command is judged, leave(cmd) after it. Between the
// two, resolve(word) turns $NAME and ${NAME} into the value of a literal
// assignment made earlier in the same text, but only where that assignment ran
// in this shell on every path to the word. Whatever it cannot prove leaves the
// word as the reader gave it: a wrong value is a miss, an unresolved one at worst
// a false ask. After a span or command that could define a function, set an
// attribute, or run unseen code in this shell, nothing resolves for the rest of
// the text. Linear: a value stops at 4 KiB, and all resolved text at 64 KiB plus
// eight times the command's length. Pure, zero dependencies, Node 16+.

const MAX = 4096;
const LIST_START = new Set(["start", ";", "\n", "&"]);
// Names the shell sets itself, or that change how later words split.
const SH_KEEP = /^(IFS|PWD|OLDPWD|CDPATH|RANDOM|SRANDOM|SECONDS|LINENO|BASHPID|PPID|REPLY|OPTARG|OPTIND|PIPESTATUS|DIRSTACK|FUNCNAME|EPOCH\w+|HIST\w*|COLUMNS|LINES|E?UID|GROUPS|SHLVL|BASH\w*|COMP\w*|_)$/;
const PS_KEEP = /^(_|psitem|pwd|args|input|this|matches|lastexitcode|true|false|null|home|error|foreach|switch|myinvocation|psboundparameters|executioncontext|host|pid|psscriptroot|pscommandpath|stacktrace|sender|eventargs|event|ofs)$/i;
// Commands that can set or unset a variable here (clear every name), and those that
// can also define a function, alias, trap, or attribute, or run unseen code (stop).
const SH_CLEAR = new Set(["read", "unset", "export", "mapfile", "readarray", "getopts", "let", "set", "shift", "wait", "[["]);
const SH_STOP = new Set(["eval", "source", ".", "declare", "typeset", "local", "readonly", "alias", "trap", "builtin", "command", "exec", "enable", "coproc", "!", "time", "fc"]);
const SPECIAL = new Set([":", "break", "continue", "exit", "export", "return", "set", "shift", "times", "unset"]);
const PS_STOP = new Set(["set-variable", "new-variable", "remove-variable", "clear-variable", "sv", "nv", "rv", "clv", "set", "invoke-expression", "iex", ".", "import-module", "ipmo", "add-type", "set-alias", "new-alias", "sal", "nal", "invoke-command", "icm"]);
const PS_OUTVAR = /^-(outvariable|ov|errorvariable|ev|warningvariable|wv|informationvariable|iv|pipelinevariable|pv)(:|$)/i;
const REF = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/y;
const PS_ASSIGN = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))[ \t]*=(?!=)[ \t]*([\s\S]*)$/;
const PS_STRING = /^('[^'‘’‚‛]*(?:''[^'‘’‚‛]*)*'|"[^"“”„`]*(?:""[^"“”„`]*)*")(?:\s+#[\s\S]*|\s*)$/;

export function createVars(dialect, size) {
  const ps = dialect === "powershell";
  const key = (name) => (ps ? name.toLowerCase() : name);
  // map: values every later command sees; pending: assignments of the and-or list
  // in progress, valid while only "&&" follows them, kept at its end if first in it.
  let map = new Map(), pending = new Map(), stopped = false, split = false, budget = 65536 + 8 * size;
  const kill = (name) => (map.delete(key(name)), pending.delete(key(name)), name === "IFS" && (split = true));
  // After a command that may have set IFS, unquoted references stay unresolved.
  const clear = (splits = true) => ((map = new Map()), (pending = new Map()), (split = split || splits));
  const lookup = (name) => (pending.has(key(name)) ? pending.get(key(name)).value : map.get(key(name)));

  // Expands a raw word, or an assignment value (sh), to its literal text, or null.
  function expand(raw, value) {
    let out = "", i = 0;
    const ref = (quoted) => {
      REF.lastIndex = i;
      const m = REF.exec(raw);
      const v = m ? lookup(m[1] || m[2]) : undefined;
      const next = raw[REF.lastIndex] || "";
      if (v === undefined || out.length + v.length > MAX) return false;
      if (ps && (quoted ? /[:?]/.test(next) : (next && !"/\\".includes(next)) || v === "" || /[*?[]/.test(v))) return false;
      if (!ps && !quoted && (value || split || v === "" || /[\s*?[]/.test(v))) return false;
      return (out += v), (i = REF.lastIndex), true;
    };
    while (i < raw.length) {
      const c = raw[i];
      if (c === "'") {
        for (i++; raw[i] !== "'" || (ps && raw[i + 1] === "'"); i++) {
          if (i >= raw.length) return null;
          out += raw[i];
          if (raw[i] === "'") i++;
        }
        i++;
      } else if (c === '"') {
        for (i++; raw[i] !== '"' || (ps && raw[i + 1] === '"'); ) {
          const d = raw[i];
          if (i >= raw.length || d === "`") return null;
          if (d === "$" && !ref(true)) return null;
          if (d === "$") continue;
          if (ps && d === '"') (out += '"'), (i += 2);
          else if (!ps && d === "\\" && '$`"\\\n'.includes(raw[i + 1] || "x")) (out += raw[i + 1] === "\n" ? "" : raw[i + 1]), (i += 2);
          else (out += d), i++;
        }
        i++;
      } else if (c === "$") {
        if (!ref(false)) return null;
      } else if (!ps && c === "\\") (out += raw[i + 1] === "\n" ? "" : raw[i + 1] || ""), (i += 2);
      else if ("`*?[]{}()~@,‘’‚‛“”„".includes(c)) return null;
      else (out += c), i++;
    }
    return out.length > MAX ? null : out;
  }

  function settle(name, value, first) {
    if (value === null || (ps ? PS_KEEP : SH_KEEP).test(name) || (budget -= value.length) < 0) return kill(name);
    pending.set(key(name), { value, first });
  }

  // sh NAME=value: unquoted text with no expansion, quoted text, and "$NAME" of a resolved name.
  const assign = (raw, first, ok) => settle(raw.slice(0, raw.indexOf("=")), ok ? expand(raw.slice(raw.indexOf("=") + 1), true) : null, first);

  function resolve(word) {
    if (stopped || !word || !word.raw || !word.raw.includes("$")) return word;
    const value = expand(word.raw, false);
    if (value === null || (budget -= value.length) < 0) return word;
    return { value, literal: true, raw: word.raw };
  }

  function enter(cmd) {
    if (stopped) return;
    if (LIST_START.has(cmd.conn)) {
      for (const [k, p] of pending) cmd.conn !== "&" && p.first ? map.set(k, p.value) : map.delete(k);
      pending.clear();
    } else if (ps || cmd.conn !== "&&") {
      // In PowerShell an assignment followed by && or | takes the whole chain's output.
      for (const k of pending.keys()) map.delete(k);
      pending.clear();
    }
    if (cmd.opaque > 1) stopped = true;
    else if (cmd.opaque) clear();
  }

  function leave(cmd) {
    if (stopped) return;
    const first = LIST_START.has(cmd.conn);
    // An assignment in a pipeline or after || may not have run in this shell.
    const ok = cmd.conn !== "|" && cmd.conn !== "||";
    const [head, ...args] = cmd.words;
    if (!ps && !head) return cmd.rawAssigns.forEach((raw) => assign(raw, first, ok));
    if (!head) return;
    const m = ps && PS_ASSIGN.exec(cmd.src);
    const string = m && PS_STRING.exec(m[3]);
    if (m) return settle(m[1] || m[2], string && ok ? expand(string[1], true) : null, first);
    if (ps && /^\$env:/i.test(head.raw)) return;
    const word = resolve(head);
    const path = word.value;
    const name = path.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, "");
    // A prefix assignment sets nothing later, but dash and POSIX bash keep it on a special builtin.
    if (!ps && SPECIAL.has(name)) cmd.rawAssigns.forEach((raw) => kill(raw.slice(0, raw.indexOf("="))));
    if (/[$`]/.test(head.raw) && !word.literal) stopped = true;
    else if (ps && (PS_STOP.has(name) || /[\\/]/.test(path) || /\.psm?1$/.test(name))) stopped = true;
    else if (ps && args.some((w) => /variable:/i.test(w.raw))) stopped = true;
    else if (ps) args.some((w) => PS_OUTVAR.test(w.value)) && clear();
    else if (SH_STOP.has(name)) stopped = true;
    else if (/^[A-Za-z_]\w*(\[|\+=)/.test(head.raw)) clear();
    else if (name === "export" && args.length && args.every((w) => /^[A-Za-z_]\w*=/.test(w.raw))) {
      args.forEach((w) => assign(w.raw, first, ok));
    } else if (SH_CLEAR.has(name) || (name === "printf" && args.some((w) => w.value.startsWith("-v")))) {
      clear(!/^(set|shift|unset)$/.test(name));
    }
  }

  return { enter, leave, resolve };
}
