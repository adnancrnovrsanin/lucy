// Lucy's guard (ADR-0020). classify(input, probe) reads every depth-0 simple
// command and returns { rule, reason, suggestion, matches }: the first match in
// text order (stage-lucy wins) or rule null, and every match in text order. Pure:
// probe.lucyState runs only after a lexical stage-lucy match, once per .lucy
// directory, and not after an "unknown". The seven rules, the host mapping, and
// what is not detected on purpose (each pinned by a no-rule test) are in ADR-0020.
// Variables resolve, through shell-vars.mjs, only in the command directory and in
// recursive-delete targets.

import path from "node:path";

import { createVars } from "./shell-vars.mjs";
import { readCommands } from "./shell-words.mjs";

const SAFER = {
  "force-push": "Use --force-with-lease, which refuses when the remote moved, or push to a new branch and open a pull request.",
  "reset-hard": "Save them first with git stash push, or use git reset --keep, which refuses when it would lose changes.",
  "clean-force": "Run it with -n first to list what it would delete, and show the list to the user.",
  "recursive-delete": "Delete only inside the project or under the temp directory, or list the target first and show it to the user.",
  "no-verify": "Run the command without it and fix what the hook reports; if the hook itself is broken, tell the user.",
  "stage-lucy": "Stage the other paths only; to keep a .lucy/ file in the repository, the user runs promote, which moves it into the project.",
};
const CD = new Set(["cd", "chdir", "pushd", "set-location", "sl", "push-location"]), POPD = new Set(["popd", "pop-location"]);
const LIST = new Set(["start", ";", "\n", "&"]);
const PS_DELETE = new Set(["remove-item", "rm", "ri", "del", "erase", "rd", "rmdir"]);
const NO_VERIFY = new Set(["commit", "push", "merge", "rebase", "am", "pull"]);
// Options whose value is the next word: git's global ones, push's, and commit's long ones.
const GIT_VALUE = new Set(["--namespace", "--super-prefix", "--exec-path"]);
const PUSH_VALUE = new Set(["--push-option", "--repo", "--receive-pack", "--exec"]);
const COMMIT_VALUE = new Set(["--author", "--date", "--message", "--file"]);

const hit = (rule, reason, suggestion = SAFER[rule]) => ({ rule, reason, suggestion });

export function classify(input, probe) {
  const win = input.platform === "win32";
  const e = { win, P: win ? path.win32 : path.posix, sh: input.dialect !== "powershell", temps: [] };
  const seen = new Map();
  e.lucyState = (d) => (seen.has(d) || seen.set(d, [...seen.values()].includes("unknown") ? "unknown" : probe.lucyState(d)), seen.get(d));
  e.temps = (input.tempRoots || []).map((r) => absolute(r, e)).filter(Boolean);
  e.projectRoot = input.projectRoot ? absolute(input.projectRoot, e) : null;
  const start = input.cwd ? absolute(input.cwd, e) : null;
  let dir = { abs: start, text: start || input.cwd || "the command's directory" };
  const matches = [];
  const text = String(input.command ?? "");
  const vars = createVars(input.dialect, text.length);
  e.resolve = vars.resolve;
  const commands = readCommands(text, input.dialect).commands;
  // A cd is taken to succeed. A list sent to "&" keeps its cd steps to itself; after
  // "||" a cd in the list may have failed, so the directory is unknown until the list ends.
  let listDir = dir, okDir = null;
  const unknown = (to) => ({ abs: null, text: to.text === dir.text ? to.text : `${dir.text} or ${to.text}` });
  for (const [k, cmd] of commands.entries()) {
    vars.enter(cmd);
    if (LIST.has(cmd.conn)) (dir = cmd.conn === "&" ? listDir : okDir || dir), (listDir = dir), (okDir = null);
    else if (cmd.conn === "||" && dir !== listDir && !okDir) (okDir = dir), (dir = unknown(listDir));
    const [head, ...args] = cmd.words;
    const name = head && head.literal ? head.value.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, "") : "";
    if (CD.has(name) || POPD.has(name)) {
      const to = CD.has(name) ? changeDir(args, dir, e) : { abs: null, text: "the directory popd returns to" };
      // An sh pipeline element runs in a subshell; one after "|" or "||" may not run here at all.
      if (!e.sh || !commands[k + 1] || commands[k + 1].conn !== "|") dir = cmd.conn === "|" || cmd.conn === "||" ? unknown(to) : to;
    } else {
      const found = name === "git" ? git(args, cmd.assigns, dir, e) : [deletion(name, args, dir, e)];
      matches.push(...found.filter(Boolean));
    }
    vars.leave(cmd);
  }
  const first = matches.find((m) => m.rule === "stage-lucy") || matches[0];
  return first ? { ...first, matches } : { rule: null, reason: "", suggestion: "", matches };
}

// Paths use "/" on every platform; a trailing separator stays only on a root.
const clean = (p, e) => e.P.normalize(p).replace(/\\/g, "/").replace(/(?<!^([A-Za-z]:)?)\/+$/, "");
const absolute = (p, e) => ((e.win ? /^[a-z]:[\\/]/i.test(p) : p.startsWith("/")) ? clean(p, e) : null);

// The listed path forms resolve; every other form (UNC, \\?\, X:rest, ~, a variable) is null.
function resolvePath(p, base, e) {
  if (e.win) {
    if (/^[a-z]:[\\/]/i.test(p)) return clean(p, e);
    if (e.sh && /^\/(var\/)?tmp(\/|$)/i.test(p)) return e.temps.length ? clean(e.temps[0] + p.replace(/^\/(var\/)?tmp/i, ""), e) : null;
    if (e.sh && /^\/[a-z](\/|$)/i.test(p)) return clean(`${p[1]}:/${p.slice(3)}`, e);
    if (/^([\\/~$%]|[a-z]:)/i.test(p)) return null;
  } else if (p.startsWith("/")) return clean(p, e);
  else if (/^[~$]/.test(p)) return null;
  // A directory past 4 KiB is unresolved, so a long cd chain costs linear time.
  return base && base.length + p.length < 4096 ? clean(`${base}/${p}`, e) : null;
}

// Strictly under a temp root: the root itself is not temp.
const low = (p, e) => (e.win ? p.toLowerCase() : p).replace(/\/?$/, "/");
function underTemp(abs, e) {
  return !!abs && e.temps.some((root) => low(abs, e).startsWith(low(root, e)) && low(abs, e) !== low(root, e));
}

function moveTo(word, dir, e) {
  word = word && e.resolve(word);
  if (!word || !word.literal || word.value === "-") return { abs: null, text: word ? word.value : "the home directory" };
  const abs = resolvePath(word.value, dir.abs, e);
  return { abs, text: abs || word.value };
}

function changeDir(args, dir, e) {
  let k = 0;
  for (; k < args.length && (e.sh ? /^-[LPe@]+$/ : /^-/).test(args[k].value); k++) {
    if (!e.sh && /^-(path|literalpath|lp|pspath)$/i.test(args[k].value)) return moveTo(args[k + 1], dir, e);
  }
  return moveTo(args[k], dir, e);
}

// Option words before "--", and each short option cluster's letters in order.
const options = (rest) => {
  const end = rest.findIndex((w) => w.value === "--");
  return (end < 0 ? rest : rest.slice(0, end)).map((w) => w.value);
};
const cluster = (v) => (/^-[^-]/.test(v) ? v.slice(1) : "");

function git(args, assigns, dir, e) {
  let cdir = dir;
  let k = 0;
  let voidedBy = assigns.map((a) => /^GIT_(?:WORK_TREE|DIR)=(.*)$/s.exec(a)).filter(Boolean).map((m) => m[1])[0];
  const configs = [];
  const next = () => (args[++k] ? args[k].value : "");
  for (; k < args.length && args[k].value.startsWith("-"); k++) {
    const v = args[k].value;
    const eq = v.indexOf("=");
    const opt = v.startsWith("--") && eq > 0 ? v.slice(0, eq) : v;
    if (v === "-C") cdir = moveTo(args[++k], cdir, e);
    else if (v === "-c") configs.push(next());
    else if (opt === "--config-env") configs.push(opt === v ? next() : v.slice(eq + 1));
    else if (opt === "--git-dir" || opt === "--work-tree") voidedBy = opt === v ? next() : v.slice(eq + 1);
    else if (GIT_VALUE.has(opt) && opt === v) k++;
  }
  const sub = args[k] ? args[k].value : "";
  const rest = args.slice(k + 1);
  const repo = voidedBy === undefined ? cdir : { abs: null, text: voidedBy };
  const first = stageLucy(sub, rest, cdir, e) || forcePush(sub, rest) || resetHard(sub, rest, repo, e)
    || cleanForce(sub, rest, repo, e) || worktreeForce(sub, rest, repo, e);
  return [first, noVerify(sub, rest, configs)];
}

function forcePush(sub, rest) {
  if (sub !== "push") return null;
  let force = false, dry = false, opts = true;
  const positional = [];
  for (let k = 0; k < rest.length; k++) {
    const v = rest[k].value;
    if (opts && v === "--") opts = false;
    else if (opts && v.startsWith("-")) {
      const letters = cluster(v).split("o")[0];
      force = force || v === "--force" || letters.includes("f");
      dry = dry || v === "--dry-run" || letters.includes("n");
      if (PUSH_VALUE.has(v) || (cluster(v).endsWith("o") && letters.length === v.length - 2)) k++;
    } else positional.push(v);
  }
  const refspecs = positional.slice(1);
  const targets = force && !refspecs.length ? ["the current branch"] : [];
  for (const spec of refspecs.filter((r) => force || r.startsWith("+"))) {
    const to = spec.replace(/^\+/, "");
    const dest = to.slice(to.indexOf(":") + 1).replace(/^refs\/heads\//, "");
    if (dest === "HEAD") targets.push("the current branch");
    else if (dest === "main" || dest === "master") targets.push(dest);
  }
  if (dry || !targets.length) return null;
  return hit("force-push", `git push --force to ${targets[0]} replaces the remote branch, and commits only the remote has are lost.`);
}

function resetHard(sub, rest, repo, e) {
  if (sub !== "reset" || !options(rest).some((v) => /^--ha(r|rd)?$/.test(v)) || underTemp(repo.abs, e)) return null;
  return hit("reset-hard", `git reset --hard discards uncommitted changes to tracked files in ${repo.text}, and git cannot bring them back.`);
}

function cleanForce(sub, rest, repo, e) {
  if (sub !== "clean") return null;
  let force = false, dry = false, ignored = false;
  const opts = options(rest);
  for (let k = 0; k < opts.length; k++) {
    const v = opts[k];
    const letters = cluster(v).split("e")[0];
    force = force || v === "--force" || letters.includes("f");
    dry = dry || v === "--dry-run" || letters.includes("n");
    ignored = ignored || /[xX]/.test(letters);
    if (v === "--exclude" || (cluster(v) && v.endsWith("e") && letters.length === v.length - 2)) k++;
  }
  if (!force || dry || underTemp(repo.abs, e)) return null;
  const also = ignored ? " It also deletes ignored files, .lucy/ included." : "";
  return hit("clean-force", `git clean -f deletes untracked files in ${repo.text}, which exist nowhere else.${also}`);
}

function worktreeForce(sub, rest, repo, e) {
  if (sub !== "worktree" || !rest[0] || rest[0].value !== "remove") return null;
  const force = rest.some((w) => w.value === "--force" || /^-f+$/.test(w.value));
  const target = rest.slice(1).find((w) => !w.value.startsWith("-"));
  if (!force || underTemp(repo.abs, e)) return null;
  if (target && target.literal && underTemp(resolvePath(target.value, null, e), e)) return null;
  const shown = (target && target.literal && resolvePath(target.value, repo.abs, e)) || (target ? target.value : "the worktree");
  return hit("worktree-force", `git worktree remove --force deletes ${shown} with its uncommitted and untracked files.`,
    `Run git -C ${shown} status --porcelain -uall, commit or move what matters, then remove the worktree without --force.`);
}

function noVerify(sub, rest, configs) {
  const flagged = (flag) => hit("no-verify", `${flag} skips the repository's git hooks, so the checks they run do not happen.`);
  if (configs.some((c) => c.split("=")[0].toLowerCase() === "core.hookspath")) return flagged("core.hooksPath");
  if (!NO_VERIFY.has(sub)) return null;
  const opts = options(rest);
  for (let k = 0; k < opts.length; k++) {
    const v = opts[k];
    if (/^--no-veri(f|fy)?$/.test(v)) return flagged(v);
    if (sub !== "commit") continue;
    // A commit cluster is scanned up to the first letter that takes a value.
    const stop = cluster(v).search(/[mFcCtuS]/);
    const letters = stop < 0 ? cluster(v) : cluster(v).slice(0, stop);
    if (letters.includes("n")) return flagged("-n");
    if (COMMIT_VALUE.has(v) || (stop >= 0 && stop === v.length - 2 && "mFcCt".includes(v[v.length - 1]))) k++;
  }
  return null;
}

function stageLucy(sub, rest, dir, e) {
  if (sub !== "add" && sub !== "stage") return null;
  let force = false, all = false, dry = false, opts = true;
  const specs = [];
  for (const { value: v } of rest) {
    if (opts && v === "--") opts = false;
    else if (opts && v.startsWith("-")) {
      force = force || v === "--force" || cluster(v).includes("f");
      all = all || v === "--all" || cluster(v).includes("A");
      dry = dry || v === "--dry-run" || cluster(v).includes("n");
    } else specs.push(v);
  }
  if (dry) return null;
  const lucyDirs = force && all && !specs.length ? [resolvePath(".lucy", dir.abs, e)] : [];
  for (const spec of specs) {
    let base = dir.abs, p = spec.replace(/\\/g, "/");
    const top = /^:(\/|\(top\))/.exec(p);
    // `:/` is the top of the command's repository: the project root while the
    // command stays inside it, otherwise unknown; without a root, the directory.
    const inRoot = dir.abs && low(dir.abs, e).startsWith(low(e.projectRoot || dir.abs, e));
    if (top) (base = inRoot ? e.projectRoot || dir.abs : null), (p = p.slice(top[0].length) || ".");
    else if (p.startsWith(":")) continue;
    if (force && (p === "." || p === "*")) lucyDirs.push(resolvePath(".lucy", base, e));
    const segs = path.posix.normalize(p).split("/");
    const at = segs.indexOf(".lucy");
    if (at >= 0) lucyDirs.push(resolvePath(segs.slice(0, at + 1).join("/"), base, e));
  }
  if (!lucyDirs.some((lucyDir) => lucyDir && e.lucyState(lucyDir) === "ignored")) return null;
  return hit("stage-lucy", ".lucy/ is Lucy's git-ignored working area and is never committed.");
}

function deletion(name, args, dir, e) {
  const ps = !e.sh && PS_DELETE.has(name);
  const rd = name === "rd" || name === "rmdir";
  if (name !== "rm" && !ps && !rd) return null;
  let recursive = false, opts = true;
  const targets = [];
  for (let k = 0; k < args.length; k++) {
    const v = args[k].value;
    if (opts && v === "--") opts = false;
    else if (opts && rd && /^\/[sq]$/i.test(v)) recursive = recursive || /s/i.test(v);
    else if (opts && v.length > 1 && v.startsWith("-")) {
      if (name === "rm" && ((/^-[rRfivdI]+$/.test(v) && /r/i.test(v)) || (v.length > 2 && "--recursive".startsWith(v)))) recursive = true;
      if (!ps) continue;
      const [opt, value] = v.toLowerCase().split(/:(.*)/s);
      if (opt.length > 1 && "-recurse".startsWith(opt) && (value === undefined || value === "$true")) recursive = true;
      if (opt.length > 2 && value === undefined && ["-filter", "-include", "-exclude"].some((o) => o.startsWith(opt))) k++;
    } else targets.push(e.resolve(args[k]));
  }
  if (!recursive || underTemp(dir.abs, e)) return null;
  for (const t of targets) {
    const what = reaches(t.value);
    if (!what || (t.literal && underTemp(resolvePath(t.value, null, e), e))) continue;
    return hit("recursive-delete", `A recursive delete of ${t.value} reaches ${what}.`);
  }
  return null;
}

function reaches(v) {
  if (v === "/" || v === "\\") return "the filesystem root";
  if (/^(~|\$HOME|%USERPROFILE%|\$env:USERPROFILE)[\\/]?$/i.test(v)) return "a home directory";
  if (/^([a-z]:[\\/]|\/[a-z]\/?)$/i.test(v)) return "a drive root";
  const segs = v.split(/[\\/]/);
  if (segs.some((s) => s.toLowerCase() === ".git")) return "a .git directory";
  return segs[0] === ".." ? "a path outside the command's directory" : null;
}
