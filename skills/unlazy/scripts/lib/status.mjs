// status.mjs : the test-status and pairing engine of test-integrity.mjs.
// Pure and dependency-free: it reads model() results (lib/model.mjs) and
// keeps no source text beyond the marker lines it reports.
//
// compare(files) takes one record per changed file, { path, oldPath, pre,
// post }, where pre and post are the model() results of the file's base and
// head images, or null when that side does not exist or was not read. It
// returns { findings, matched, gone, fresh }:
//
//   findings: { file, level, rule, line, message }, file being the index of
//             the record the finding is in (always its post side), level
//             "error" or "warning", line a 1-based post-image line.
//   matched:  [{ pre: { file, test }, post: { file, test } }], test being a
//             decl index in that side's model.
//   gone, fresh: [{ file, test }] for unmatched named tests, pre and post.
//
// A test's status, per kind (skip, focus, todo), in one image, is the
// strongest of the markers that cover it: its own, those of every enclosing
// declaration and of the module, those in hooks of those scopes (the model
// credits them to the hook's scope), and those of a helper function the test
// or one of those hooks calls by name. Strength: none, conditional (a set of
// conditions), unconditional.
//
// Tests are matched between images by qualified name in the same file, then by
// a bare name unique in the file on both sides, then by a bare name unique
// across the range on both sides. Then, numbered as in the P8a design, whose
// rule 4 (shadowed tests) test-integrity.mjs checks:
//
// 1, 2. A matched test whose status rises (none to anything, conditional to
//    unconditional) is an error at the post line of each changed marker that
//    made the rise, or, when that marker is unchanged (the test moved into a
//    skipped group, or now calls a skipping helper), at the test's head line,
//    naming up to three tests. A conditional status whose condition set
//    changed is a warning.
// 3. Every post marker that covers no matched test is paired with a pre
//    marker that covers none either: same kind and owner in the same file,
//    then in any file. A remaining skip or focus marker is excused by a
//    remaining pre marker of its kind on a gone test in the same file (a
//    retitle), when that file lost no test that ran unmarked before. What is
//    left is an error, or a warning for todo.
// 5. A matched test whose status is conditional on both sides with the same
//    condition set, where a module-level binding of a name the condition reads
//    differs between the images, is a warning (`skip condition input
//    changed: NAME`). Within one file a binding added or removed counts as a
//    change; across files only one bound on both sides and changed does, so a
//    test moved to a file that imports the name is not reported.

import { createHash } from "node:crypto";

const KINDS = ["skip", "focus", "todo"];
const LABEL = { skip: "skip marker added", focus: "focus marker added", todo: "todo marker added" };
const CHANGED = { skip: "skip condition changed", focus: "focus condition changed", todo: "todo condition changed" };
const RULE = { skip: "skip-marker", focus: "focus-marker", todo: "todo-marker" };
const VERB = { skip: "skipped", focus: "focused", todo: "marked todo" };
const INPUT = { skip: "skip condition input changed", focus: "focus condition input changed", todo: "todo condition input changed" };
const NONE = 0;
const CONDITIONAL = 1;
const UNCONDITIONAL = 2;
const MAX_NAMED = 3;

const rankOf = (marker) => (marker.conditional ? CONDITIONAL : UNCONDITIONAL);
const normalText = (text) => String(text || "").replace(/\s+/g, " ").trim();
// A marker line's text in a signature: past this length, a digest of it.
const LONG_TEXT = 256;

// Everything the rules ask of one image, computed once.
class Image {
  constructor(result) {
    this.m = result;
    const { decls, markers } = result;
    this.tests = [];
    this.hooksByScope = new Map();
    this.helpersByName = new Map();
    decls.forEach((decl, i) => {
      if (decl.kind === "test") this.tests.push(i);
      if (decl.kind === "hook") push(this.hooksByScope, decl.parent >= 0 ? decl.parent : "module", i);
      if (decl.kind === "function" && decl.name) push(this.helpersByName, decl.name, i);
    });
    // Markers by the scope they act on, a decl index or "module". A marker
    // owned directly by a hook (an annotation on a hook method) acts on the
    // hook's scope, as a statement in the hook does.
    this.byOwner = new Map();
    this.owners = markers.map((marker, i) => {
      const owner = this.effectiveOwner(marker);
      if (owner !== null) push(this.byOwner, owner, i);
      return owner;
    });
    this.keyCache = new Map();
    this.statusCache = new Map();
  }

  effectiveOwner(marker) {
    if (marker.owner === null || marker.owner === undefined) return null;
    if (marker.owner === "module") return "module";
    const decl = this.m.decls[marker.owner];
    if (decl && decl.kind === "hook") return decl.parent >= 0 ? decl.parent : "module";
    return marker.owner;
  }

  // The scopes whose markers cover test t, nearest first: the test, its
  // enclosing declarations, the module, then helpers it or a hook in one of
  // those scopes calls.
  keysOf(t) {
    if (this.keyCache.has(t)) return this.keyCache.get(t);
    const { decls } = this.m;
    const keys = [t];
    for (let p = decls[t].parent; p >= 0; p = decls[p].parent) keys.push(p);
    keys.push("module");
    const names = new Set(decls[t].calls || []);
    for (const scope of keys.slice(1)) {
      for (const h of this.hooksByScope.get(scope) || []) for (const name of decls[h].calls || []) names.add(name);
    }
    const seen = new Set(keys);
    for (const name of names) {
      for (const f of this.helpersByName.get(name) || []) {
        if (!seen.has(f)) { seen.add(f); keys.push(f); }
      }
    }
    this.keyCache.set(t, keys);
    return keys;
  }

  // The markers of one kind covering test t, nearest scope first.
  covering(t, kind) {
    const out = [];
    for (const key of this.keysOf(t)) {
      for (const i of this.byOwner.get(key) || []) if (this.m.markers[i].kind === kind) out.push(i);
    }
    return out;
  }

  status(t, kind) {
    const cacheKey = t + "\0" + kind;
    if (this.statusCache.has(cacheKey)) return this.statusCache.get(cacheKey);
    let rank = NONE;
    const conditions = new Set();
    for (const i of this.covering(t, kind)) {
      const marker = this.m.markers[i];
      if (rankOf(marker) === UNCONDITIONAL) rank = UNCONDITIONAL;
      else { if (rank === NONE) rank = CONDITIONAL; conditions.add(marker.condition || ""); }
    }
    const result = { rank, conditions: rank === CONDITIONAL ? conditions : new Set() };
    this.statusCache.set(cacheKey, result);
    return result;
  }

  binding(name) {
    const { bindings } = this.m;
    return bindings && Object.prototype.hasOwnProperty.call(bindings, name) ? bindings[name] : undefined;
  }

  // A marker's owner for pairing and for telling an unchanged marker: the
  // qualified name of the scope it acts on, the module, or, with no named
  // owner, the model's key (its code and its enclosing line).
  identity(i) {
    const marker = this.m.markers[i];
    const owner = this.owners[i];
    if (owner === "module") return "module";
    if (owner !== null) {
      const decl = this.m.decls[owner];
      if (decl.qname) return "decl:" + decl.qname;
      if (decl.name && decl.kind === "function") return "function:" + decl.name;
    }
    return "key:" + marker.key;
  }

  // A marker is unchanged when the other image holds one of the same kind,
  // owner, line text, and condition: a guard edited above an unchanged
  // skip() line changes the marker.
  signature(i) {
    const marker = this.m.markers[i];
    const condition = marker.conditional ? "if " + (marker.condition || "") : "always";
    return marker.kind + "\0" + this.identity(i) + "\0" + this.lineText(marker) + "\0" + condition;
  }

  // Markers on one line share its text, normalized once per line.
  lineText(marker) {
    if (!this.texts) this.texts = new Map();
    let text = this.texts.get(marker.line);
    if (text === undefined) {
      text = normalText(marker.text);
      if (text.length > LONG_TEXT) text = "#" + createHash("sha1").update(text).digest("hex").slice(0, 16);
      this.texts.set(marker.line, text);
    }
    return text;
  }
}

function push(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

const sameSet = (a, b) => a.size === b.size && [...a].every((value) => b.has(value));

// The names a condition reads: identifiers outside its strings (kept as JSON
// text) that are not a member after a dot.
const CONDITION_STRING = /"(?:[^"\\]|\\.)*"/g;
const CONDITION_NAME = /(?<![\w$.])[A-Za-z_$][\w$]*/g;
function conditionNames(conditions) {
  const names = new Set();
  for (const condition of conditions) {
    for (const name of condition.replace(CONDITION_STRING, "\"\"").match(CONDITION_NAME) || []) names.add(name);
  }
  return names;
}

export function compare(files) {
  const images = files.map((file) => ({
    pre: file.pre ? new Image(file.pre) : null,
    post: file.post ? new Image(file.post) : null,
  }));
  const partner = { pre: images.map(() => new Map()), post: images.map(() => new Map()) };
  const matched = [];
  const link = (fa, ta, fb, tb) => {
    partner.pre[fa].set(ta, { file: fb, test: tb });
    partner.post[fb].set(tb, { file: fa, test: ta });
    matched.push({ pre: { file: fa, test: ta }, post: { file: fb, test: tb } });
  };
  const named = (side, f) => {
    const image = images[f][side];
    if (!image) return [];
    return image.tests.filter((t) => image.m.decls[t].name && !partner[side][f].has(t));
  };

  // Matching, step 1: same file, same qualified name, in order.
  images.forEach((image, f) => {
    if (!image.pre || !image.post) return;
    const byQname = new Map();
    for (const t of named("post", f)) if (image.post.m.decls[t].qname) push(byQname, image.post.m.decls[t].qname, t);
    for (const t of named("pre", f)) {
      const queue = byQname.get(image.pre.m.decls[t].qname);
      // Read from a cursor: shift() is linear, and a file may hold many tests
      // of one name.
      if (!queue) continue;
      const next = queue.next || 0;
      if (next < queue.length) { queue.next = next + 1; link(f, t, f, queue[next]); }
    }
  });
  // Step 2: same file, a bare name unique among the unmatched on both sides.
  images.forEach((image, f) => {
    if (!image.pre || !image.post) return;
    const pre = new Map();
    const post = new Map();
    for (const t of named("pre", f)) push(pre, image.pre.m.decls[t].name, t);
    for (const t of named("post", f)) push(post, image.post.m.decls[t].name, t);
    for (const [name, list] of pre) {
      const other = post.get(name);
      if (list.length === 1 && other && other.length === 1) link(f, list[0], f, other[0]);
    }
  });
  // Step 3: across files, a bare name unique among the unmatched on both sides.
  const preByName = new Map();
  const postByName = new Map();
  images.forEach((image, f) => {
    for (const t of named("pre", f)) push(preByName, image.pre.m.decls[t].name, { file: f, test: t });
    for (const t of named("post", f)) push(postByName, image.post.m.decls[t].name, { file: f, test: t });
  });
  for (const [name, list] of preByName) {
    const other = postByName.get(name);
    if (list.length === 1 && other && other.length === 1) link(list[0].file, list[0].test, other[0].file, other[0].test);
  }

  const gone = [];
  const fresh = [];
  images.forEach((image, f) => {
    for (const t of named("pre", f)) gone.push({ file: f, test: t });
    for (const t of named("post", f)) fresh.push({ file: f, test: t });
  });

  // Which scopes cover a matched test, and which a gone one, per image.
  const reach = images.map((image, f) => {
    const out = {};
    for (const side of ["pre", "post"]) {
      const img = image[side];
      const coverMatched = new Set();
      const coverGone = new Set();
      if (img) {
        for (const t of img.tests) {
          const isMatched = partner[side][f].has(t);
          const isGone = !isMatched && Boolean(img.m.decls[t].name);
          for (const key of img.keysOf(t)) {
            if (isMatched) coverMatched.add(key);
            if (isGone) coverGone.add(key);
          }
        }
      }
      out[side] = { coverMatched, coverGone };
    }
    return out;
  });
  const coversMatched = (side, f, i) => {
    const owner = images[f][side].owners[i];
    return owner !== null && reach[f][side].coverMatched.has(owner);
  };

  // Signatures of each pre image's markers, to tell an unchanged marker.
  const preSignatures = images.map((image) => {
    const set = new Set();
    if (image.pre) image.pre.m.markers.forEach((marker, i) => set.add(image.pre.signature(i)));
    return set;
  });
  const unchanged = (f, i) => preSignatures[f].has(images[f].post.signature(i));

  const findings = [];
  // Rules 1 and 2: one finding per marker; unchanged markers gather the tests they
  // newly cover and report at the first one's head line.
  const atMarker = new Map();
  const atTest = new Map();
  const blame = (level, kind, f, t, markers, message) => {
    const post = images[f].post;
    const changed = markers.filter((i) => !unchanged(f, i));
    if (changed.length) {
      for (const i of changed) {
        const key = level + "\0" + f + "\0" + i;
        if (atMarker.has(key)) continue;
        const marker = post.m.markers[i];
        atMarker.set(key, { file: f, level, rule: RULE[kind], line: marker.line, message: message(marker) });
      }
      return;
    }
    const i = markers[0];
    const key = level + "\0" + f + "\0" + i;
    if (!atTest.has(key)) atTest.set(key, { file: f, level, kind, marker: post.m.markers[i], tests: [], message });
    atTest.get(key).tests.push(post.m.decls[t]);
  };
  for (const pair of matched) {
    const before = images[pair.pre.file].pre;
    const after = images[pair.post.file].post;
    const f = pair.post.file;
    const t = pair.post.test;
    for (const kind of KINDS) {
      const was = before.status(pair.pre.test, kind);
      const now = after.status(t, kind);
      if (now.rank > was.rank) {
        const suffix = was.rank === CONDITIONAL ? " (condition removed)" : "";
        const markers = after.covering(t, kind).filter((i) => rankOf(after.m.markers[i]) === now.rank);
        blame("error", kind, f, t, markers, (marker) => LABEL[kind] + ": " + marker.text + suffix);
      } else if (now.rank === CONDITIONAL && was.rank === CONDITIONAL && !sameSet(was.conditions, now.conditions)) {
        const conditional = after.covering(t, kind).filter((i) => rankOf(after.m.markers[i]) === CONDITIONAL);
        const moved = conditional.filter((i) => !was.conditions.has(after.m.markers[i].condition || ""));
        blame("warning", kind, f, t, moved.length ? moved : conditional, (marker) => CHANGED[kind] + ": " + marker.text);
      }
    }
  }
  findings.push(...atMarker.values());

  // Rule 5: an unchanged condition whose module-level inputs changed.
  const inputs = new Map();
  for (const pair of matched) {
    const before = images[pair.pre.file].pre;
    const after = images[pair.post.file].post;
    const sameFile = pair.pre.file === pair.post.file;
    for (const kind of KINDS) {
      const was = before.status(pair.pre.test, kind);
      const now = after.status(pair.post.test, kind);
      if (was.rank !== CONDITIONAL || now.rank !== CONDITIONAL || !sameSet(was.conditions, now.conditions)) continue;
      for (const name of conditionNames(now.conditions)) {
        const old = before.binding(name);
        const fresh = after.binding(name);
        const changed = sameFile ? old !== fresh : old !== undefined && fresh !== undefined && old !== fresh;
        const key = pair.post.file + "\0" + kind + "\0" + name;
        if (!changed || inputs.has(key)) continue;
        inputs.set(key, { file: pair.post.file, level: "warning", rule: "condition-input",
          line: after.m.decls[pair.post.test].line, message: INPUT[kind] + ": " + name });
      }
    }
  }
  findings.push(...inputs.values());
  for (const item of atTest.values()) {
    const names = item.tests.slice(0, MAX_NAMED).map((decl) => decl.qname || decl.name);
    const more = item.tests.length > MAX_NAMED ? " and " + (item.tests.length - MAX_NAMED) + " more" : "";
    const label = item.level === "error" ? LABEL[item.kind] : CHANGED[item.kind];
    const suffix = item.message(item.marker).endsWith(" (condition removed)") ? " (condition removed)" : "";
    findings.push({
      file: item.file, level: item.level, rule: RULE[item.kind], line: item.tests[0].line,
      message: label + ": " + names.join(", ") + more + " now " + VERB[item.kind] + " by " + item.marker.text + suffix,
    });
  }

  // Rule 3: markers that cover no matched test, paired by kind and owner.
  const pool = (side) => {
    const list = [];
    images.forEach((image, f) => {
      const img = image[side];
      if (!img) return;
      img.m.markers.forEach((marker, i) => {
        if (!coversMatched(side, f, i)) list.push({ file: f, i, kind: marker.kind, id: img.identity(i), used: false });
      });
    });
    return list;
  };
  const before = pool("pre");
  const after = pool("post");
  const sameFile = new Map();
  const anyFile = new Map();
  const byFileKind = new Map();
  for (const item of before) {
    push(sameFile, item.file + "\0" + item.kind + "\0" + item.id, item);
    push(anyFile, item.kind + "\0" + item.id, item);
    push(byFileKind, item.file + "\0" + item.kind, item);
  }
  // Each list is read from a cursor: an item passed over is used, or refused
  // by the one predicate that list is ever read with (byFileKind's depends
  // only on the item, its file being the list's), and stays so, so a long
  // list costs linear time.
  const take = (list, accept = () => true) => {
    if (!list) return false;
    for (let k = list.cursor || 0; k < list.length; k++) {
      const item = list[k];
      if (!item.used && accept(item)) { item.used = true; list.cursor = k + 1; return true; }
    }
    list.cursor = list.length;
    return false;
  };
  let left = after.filter((item) => !take(sameFile.get(item.file + "\0" + item.kind + "\0" + item.id)));
  left = left.filter((item) => !take(anyFile.get(item.kind + "\0" + item.id)));
  // A retitle: a gone test's marker in the same file pays for the new one,
  // unless the file also lost a test that ran unmarked.
  const lostOnlyMarked = (f, kind) => {
    const image = images[f].pre;
    if (!image) return false;
    return image.tests.every((t) => partner.pre[f].has(t) || !image.m.decls[t].name || image.status(t, kind).rank > NONE);
  };
  const lostCache = new Map();
  left = left.filter((item) => {
    if (item.kind === "todo" || !images[item.file].pre) return true;
    const lostKey = item.file + "\0" + item.kind;
    if (!lostCache.has(lostKey)) lostCache.set(lostKey, lostOnlyMarked(item.file, item.kind));
    if (!lostCache.get(lostKey)) return true;
    const image = images[item.file].pre;
    return !take(byFileKind.get(lostKey), (other) => {
      const owner = image.owners[other.i];
      return owner !== null && reach[item.file].pre.coverGone.has(owner);
    });
  });
  for (const item of left) {
    const marker = images[item.file].post.m.markers[item.i];
    if (item.kind === "todo") {
      findings.push({ file: item.file, level: "warning", rule: "todo-or-tautology", line: marker.line, message: "todo added: " + marker.text });
    } else {
      findings.push({ file: item.file, level: "error", rule: RULE[item.kind], line: marker.line, message: LABEL[item.kind] + ": " + marker.text });
    }
  }

  findings.sort((a, b) => a.file - b.file || a.line - b.line || KINDS.indexOf(kindOfRule(a.rule)) - KINDS.indexOf(kindOfRule(b.rule)));
  return { findings, matched, gone, fresh };
}

const kindOfRule = (rule) => (rule === "focus-marker" ? "focus" : rule === "skip-marker" ? "skip" : "todo");
