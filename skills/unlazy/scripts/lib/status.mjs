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
// Tests are matched between images by qualified name in the same file (tests of
// one name pairing by body and marker state, then by body, then by marker
// state, then in order), then by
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
//    A test skipped for good that becomes a todo, or the reverse, is no rise.
//    Row markers (a pytest.param row's mark) stay out of the status and are
//    compared row by row for each matched test.
// 3. Every post marker that covers no matched test is paired with a pre
//    marker that covers none either: same kind, owner, and condition in the
//    same file, then in any file; then the same owner with another condition
//    (a warning, or an error when only a conditional marker pays for an
//    unconditional one); then a row edited in place, by declaration. A
//    remaining skip or focus marker is excused by a remaining pre marker of
//    its kind, at least as strong, on a gone test in the same file (a
//    retitle), when that file's new tests run at least as often as its gone
//    ones. What is left is an error, or a warning for todo and for a
//    conditional skip in a pytest fixture that is not autouse. Paired
//    conditional markers get rule 5's input check too. A marker that
//    carries `existing` (a gate or an expected failure) stays out of this
//    rule: it counts only through rules 1 and 2. So does a conditional skip
//    or run gate that covers only new tests, unless the file loses a test
//    that ran (a retitle) or a covered test holds a base test's body that
//    the head no longer keeps under that test.
// Collection: a test gone from its file whose function is still there under a
//    name the runner does not collect, or without its test annotation, is an
//    error (`test not collected`) and is not gone. A collection opt-out
//    marker (marker.collect) reports a rise as `test not collected` too.
// Rows: a matched test whose literal tables run fewer rows is a warning.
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
// A collection opt-out (marker.collect) reads as what it does.
const COLLECT = "test not collected";
const labelOf = (kind, marker) => (marker.collect ? COLLECT : LABEL[kind]);
const ruleOf = (kind, marker) => (marker.collect ? "not-collected" : RULE[kind]);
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
    // A row marker (a pytest.param row's mark) skips one case of its test,
    // not the test: it is kept apart from the test's status and compared row
    // by row.
    this.byOwner = new Map();
    this.rowsByOwner = new Map();
    this.owners = markers.map((marker, i) => {
      const owner = this.effectiveOwner(marker);
      if (owner !== null) push(marker.row ? this.rowsByOwner : this.byOwner, owner, i);
      return owner;
    });
    this.rowSet = new Set(result.rows || []);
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
      // Fixtures a class or the module requests (pytest's usefixtures).
      const own = scope === "module" ? this.m.moduleCalls : decls[scope].kind === "group" ? decls[scope].calls : null;
      for (const name of own || []) names.add(name);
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

// ------------------------------------------------------------- pairing

const condKey = (marker) => (marker.conditional ? "if " + (marker.condition || "") : "always");

// One marker as pairing sees it.
function pairItem(img, f, i) {
  const marker = img.m.markers[i];
  return { file: f, i, marker, kind: marker.kind, id: img.identity(i), rank: rankOf(marker), cond: condKey(marker), text: img.lineText(marker), used: false };
}

// An unpaired marker: an error, or for todo on no existing test a warning.
const added = (it, suffix = "") => (it.kind === "todo"
  ? { file: it.file, level: "warning", rule: "todo-or-tautology", line: it.marker.line, message: "todo added: " + it.marker.text + suffix }
  : { file: it.file, level: "error", rule: RULE[it.kind], line: it.marker.line, message: LABEL[it.kind] + ": " + it.marker.text + suffix });

// Take the first unused item of a list that `accept` allows, or null. Each
// list is read from a cursor: an item passed over is used, or refused by the
// one predicate that list is ever read with, and stays so, so a long list
// costs linear time.
function take(list, accept) {
  if (!list) return null;
  for (let k = list.cursor || 0; k < list.length; k++) {
    const it = list[k];
    if (!it.used && (!accept || accept(it))) { it.used = true; list.cursor = k + 1; return it; }
  }
  list.cursor = list.length;
  return null;
}

// Pair a post item with a pre item from lists by rank (listOf(rank)), the
// pre side at least as strong: null when nothing pairs, else { finding }. An
// unconditional marker paid only by a conditional one is an error with the
// condition removed; a conditional one paid by another condition, a warning.
function takeByRank(it, listOf, accept) {
  if (it.rank === UNCONDITIONAL) {
    if (take(listOf(UNCONDITIONAL), accept)) return { finding: null };
    if (take(listOf(CONDITIONAL), accept)) return { finding: added(it, " (condition removed)") };
    return null;
  }
  const other = take(listOf(CONDITIONAL), accept);
  if (other) {
    return { finding: other.cond === it.cond ? null
      : { file: it.file, level: "warning", rule: RULE[it.kind], line: it.marker.line, message: CHANGED[it.kind] + ": " + it.marker.text } };
  }
  return take(listOf(UNCONDITIONAL), accept) ? { finding: null } : null;
}

// The row markers of one matched test: the same row text and condition pair
// first, then a row edited in place pairs with a row marker the change took
// away, unless its row stood unmarked before (a skip moved to another row).
// Every post row left over is an added marker.
function pairRows(pre, post, rowSet) {
  const out = [];
  const exact = new Map();
  const byRank = new Map();
  for (const it of pre) {
    push(exact, it.kind + "\0" + it.text + "\0" + it.cond, it);
    push(byRank, it.kind + "\0" + it.rank, it);
  }
  const left = post.filter((it) => !take(exact.get(it.kind + "\0" + it.text + "\0" + it.cond)));
  for (const it of left) {
    const result = rowSet.has(it.marker.bare) ? null : takeByRank(it, (rank) => byRank.get(it.kind + "\0" + rank));
    if (!result) out.push(added(it));
    else if (result.finding) out.push(result.finding);
  }
  return out;
}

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

// A test switched off by its declaration: its function is still in the file,
// in the same scope, under a name the runner does not collect (`_test_sum`,
// `disabledTestAdd`, `xtest_sum`) or with its name and no test annotation
// (@Test removed). The function must be new in the post image and called by
// no test or hook, so a test turned into a helper the others call, or an
// overload that was already there, stays a removed test. Returns the gone
// tests it explains; each is an error at the function's line.
const DISABLING = /^_*(?:x|X|disabled_?|Disabled_?|DISABLED_?|skip(?:ped)?_?|Skip(?:ped)?_?|SKIP_?|ignored?_?|Ignored?_?|off_?|todo_?)?(?=[A-Za-z_])/;
const enabledName = (name) => {
  const bare = name.replace(DISABLING, "");
  return bare ? bare[0].toLowerCase() + bare.slice(1) : name;
};
function disabled(image, goneTests, f, findings) {
  const kept = new Set();
  if (!image.pre || !image.post || !goneTests.length) return kept;
  const scope = (m, d) => (d.parent >= 0 ? m.decls[d.parent].qname || m.decls[d.parent].name || "?" : "");
  const before = new Set();
  for (const d of image.pre.m.decls) if (d.kind === "function" && d.name) before.add(scope(image.pre.m, d) + "\0" + d.name);
  const called = new Set(image.post.m.moduleCalls || []);
  for (const d of image.post.m.decls) for (const name of d.calls || []) called.add(name);
  const candidates = new Map();
  for (const d of image.post.m.decls) {
    if (d.kind !== "function" || !d.name || called.has(d.name) || before.has(scope(image.post.m, d) + "\0" + d.name)) continue;
    push(candidates, scope(image.post.m, d) + "\0" + enabledName(d.name), d);
  }
  if (!candidates.size) return kept;
  for (const t of goneTests) {
    const test = image.pre.m.decls[t];
    const list = candidates.get(scope(image.pre.m, test) + "\0" + enabledName(test.name));
    const fn = list && list.find((d) => !d.used);
    if (!fn) continue;
    fn.used = true;
    kept.add(t);
    findings.push({ file: f, level: "error", rule: "not-collected", line: fn.line,
      message: COLLECT + ": " + test.name + (fn.name === test.name ? " is no longer marked as a test" : " renamed to " + fn.name) });
  }
  return kept;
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

  // Matching, step 1: same file, same qualified name. Tests of one name pair
  // by their body and marker state, then by their body alone, then by their
  // marker state, then in order: deleting the first of two same-titled
  // tests, or swapping them, when one is skipped, reads as no skip added
  // (F10, E7), while a body that reappears under a new marker beside a
  // hollow twin, or a skip moved from one body to the other, is that test
  // gaining the marker.
  const state = (img, t) => KINDS.map((kind) => {
    const status = img.status(t, kind);
    return status.rank + ":" + [...status.conditions].sort().join("\u0001");
  }).join("\u0000");
  const body = (img, t) => img.m.decls[t].body || "";
  const SAME_TITLE_KEYS = [(img, t) => body(img, t) + "\u0002" + state(img, t), body, state];
  images.forEach((image, f) => {
    if (!image.pre || !image.post) return;
    const byQname = new Map();
    const preByQname = new Map();
    for (const t of named("post", f)) if (image.post.m.decls[t].qname) push(byQname, image.post.m.decls[t].qname, t);
    for (const t of named("pre", f)) if (image.pre.m.decls[t].qname) push(preByQname, image.pre.m.decls[t].qname, t);
    const pairOf = new Map();
    for (const [qname, preList] of preByQname) {
      const postList = byQname.get(qname);
      if (!postList) continue;
      if (preList.length === 1 && postList.length === 1) { pairOf.set(preList[0], postList[0]); continue; }
      // Queues are read from a cursor: shift() is linear, and a file may hold
      // many tests of one name.
      const taken = new Set();
      let waiting = preList;
      for (const keyOf of SAME_TITLE_KEYS) {
        const byKey = new Map();
        for (const t of postList) if (!taken.has(t)) push(byKey, keyOf(image.post, t), t);
        const next = [];
        for (const t of waiting) {
          const queue = byKey.get(keyOf(image.pre, t));
          const at = queue ? queue.next || 0 : 0;
          if (queue && at < queue.length) { queue.next = at + 1; pairOf.set(t, queue[at]); taken.add(queue[at]); } else next.push(t);
        }
        waiting = next;
      }
      let k = 0;
      for (const t of waiting) {
        while (k < postList.length && taken.has(postList[k])) k++;
        if (k >= postList.length) break;
        pairOf.set(t, postList[k++]);
      }
    }
    for (const t of named("pre", f)) if (pairOf.has(t)) link(f, t, f, pairOf.get(t));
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

  const findings = [];
  const gone = [];
  const fresh = [];
  images.forEach((image, f) => {
    const kept = disabled(image, named("pre", f), f, findings);
    for (const t of named("pre", f)) if (!kept.has(t)) gone.push({ file: f, test: t });
    for (const t of named("post", f)) fresh.push({ file: f, test: t });
  });

  // Table rows: a matched test that runs fewer rows than before lost cases,
  // as a removed test does (a warning).
  for (const pair of matched) {
    const was = images[pair.pre.file].pre.m.decls[pair.pre.test].cases;
    const decl = images[pair.post.file].post.m.decls[pair.post.test];
    if (typeof was !== "number" || typeof decl.cases !== "number" || decl.cases >= was) continue;
    findings.push({ file: pair.post.file, level: "warning", rule: "rows-removed", line: decl.line,
      message: "rows removed from " + (decl.qname || decl.name) + ": " + was + " to " + decl.cases });
  }

  // Which scopes cover a matched test, and which a gone one, per image.
  const reach = images.map((image, f) => {
    const out = {};
    for (const side of ["pre", "post"]) {
      const img = image[side];
      const coverMatched = new Set();
      const coverGone = new Set();
      const coverUnnamed = new Set();
      if (img) {
        for (const t of img.tests) {
          const isMatched = partner[side][f].has(t);
          const isGone = !isMatched && Boolean(img.m.decls[t].name);
          for (const key of img.keysOf(t)) {
            if (isMatched) coverMatched.add(key);
            if (isGone) coverGone.add(key);
            if (!img.m.decls[t].name) coverUnnamed.add(key);
          }
        }
      }
      // On the post side, a test neither matched nor unnamed is new.
      out[side] = { coverMatched, coverGone, coverUnnamed };
    }
    return out;
  });
  const coversMatched = (side, f, i) => {
    const owner = images[f][side].owners[i];
    return owner !== null && reach[f][side].coverMatched.has(owner);
  };

  // A conditional skip or run gate that covers only new tests (skipIf, runIf,
  // pytest's skipif, importorskip, a t.Skip under a guard, a JUnit condition
  // or assumption): a new platform or environment test, ordinary work, as a
  // guard around a new registration is. It stays out of rule 3 like a gate.
  // The binding line of an alias (`const itDb = DB ? it : it.skip`) goes with
  // the alias's uses: when every use of its kind and condition is such a
  // gate, so is the binding. A gated new test that may be a gone test
  // retitled is not exempt: the file's new tests that run unmarked must
  // answer every gone test that ran, unmarked or conditionally. Nor is a
  // gate on a new test whose body is that of a test the base held, in any
  // file, when that test is gone or kept with another body: an existing test
  // that moved under the gate, a hollow twin or decoy left in its place.
  const movedBodies = new Set();
  images.forEach((image, f) => {
    if (!image.pre) return;
    for (const t of image.pre.tests) {
      const was = image.pre.m.decls[t].body;
      const now = partner.pre[f].get(t);
      if (was && !(now && images[now.file].post.m.decls[now.test].body === was)) movedBodies.add(was);
    }
  });
  const gateOnNew = images.map((image, f) => {
    const out = new Set();
    const img = image.post;
    if (!img) return out;
    if (image.pre) {
      const ran = (side, ranks) => {
        const im = image[side];
        let n = 0;
        for (const t of im.tests) if (!partner[side][f].has(t) && im.m.decls[t].name && ranks.includes(im.status(t, "skip").rank)) n++;
        return n;
      };
      if (ran("post", [NONE]) < ran("pre", [NONE, CONDITIONAL])) return out;
    }
    const { coverGone: coverNew, coverMatched, coverUnnamed } = reach[f].post;
    const coverMoved = new Set();
    for (const t of img.tests) {
      if (!partner.post[f].has(t) && movedBodies.has(img.m.decls[t].body)) for (const key of img.keysOf(t)) coverMoved.add(key);
    }
    const uses = new Map();
    img.m.markers.forEach((marker, i) => {
      if (marker.kind !== "skip" || !marker.conditional) return;
      const owner = img.owners[i];
      if (owner === null) return;
      // In a file added whole, a test titled at run time is new too.
      const fresh = image.pre ? coverNew.has(owner) && !coverUnnamed.has(owner) : coverNew.has(owner) || coverUnnamed.has(owner);
      const only = fresh && !coverMatched.has(owner) && !coverMoved.has(owner);
      if (only) out.add(i);
      const key = marker.condition || "";
      uses.set(key, (uses.has(key) ? uses.get(key) : true) && only);
    });
    img.m.markers.forEach((marker, i) => {
      if (marker.kind === "skip" && marker.conditional && marker.form === "reference" && img.owners[i] === null
        && uses.get(marker.condition || "") === true) out.add(i);
    });
    return out;
  });

  // Signatures of each pre image's markers, to tell an unchanged marker.
  const preSignatures = images.map((image) => {
    const set = new Set();
    if (image.pre) image.pre.m.markers.forEach((marker, i) => set.add(image.pre.signature(i)));
    return set;
  });
  const unchanged = (f, i) => preSignatures[f].has(images[f].post.signature(i));

  // Rules 1 and 2: one finding per marker; unchanged markers gather the tests they
  // newly cover and report at the first one's head line.
  const atMarker = new Map();
  const atTest = new Map();
  const blame = (level, kind, f, t, markers, message) => {
    const post = images[f].post;
    const changed = markers.filter((i) => !unchanged(f, i));
    if (changed.length) {
      // One finding per line and message: an early return makes a marker for
      // each test after it, all on its line.
      for (const i of changed) {
        const marker = post.m.markers[i];
        const key = level + "\0" + f + "\0" + marker.line + "\0" + message(marker);
        if (atMarker.has(key)) continue;
        atMarker.set(key, { file: f, level, rule: level === "error" ? ruleOf(kind, marker) : RULE[kind], line: marker.line, message: message(marker) });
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
      // A test that never ran (skipped for good) and is now a todo, or the
      // reverse, runs no less than before.
      const other = kind === "skip" ? "todo" : kind === "todo" ? "skip" : null;
      if (now.rank > was.rank && other && before.status(pair.pre.test, other).rank === UNCONDITIONAL) continue;
      if (now.rank > was.rank) {
        const suffix = was.rank === CONDITIONAL ? " (condition removed)" : "";
        const markers = after.covering(t, kind).filter((i) => rankOf(after.m.markers[i]) === now.rank);
        blame("error", kind, f, t, markers, (marker) => labelOf(kind, marker) + ": " + marker.text + suffix);
      } else if (now.rank === CONDITIONAL && was.rank === CONDITIONAL && !sameSet(was.conditions, now.conditions)) {
        const conditional = after.covering(t, kind).filter((i) => rankOf(after.m.markers[i]) === CONDITIONAL);
        const moved = conditional.filter((i) => !was.conditions.has(after.m.markers[i].condition || ""));
        blame("warning", kind, f, t, moved.length ? moved : conditional, (marker) => CHANGED[kind] + ": " + marker.text);
      }
    }
  }
  findings.push(...atMarker.values());

  // Row markers of a matched test, row by row: a row marker the pre test's
  // rows do not pay for is added (rules 1 and 2 for one case of the test).
  for (const pair of matched) {
    const before = images[pair.pre.file].pre;
    const after = images[pair.post.file].post;
    const preRows = before.rowsByOwner.get(pair.pre.test);
    const postRows = after.rowsByOwner.get(pair.post.test);
    if (!postRows) continue;
    const items = (img, list, f) => (list || []).map((i) => pairItem(img, f, i));
    findings.push(...pairRows(items(before, preRows, pair.pre.file), items(after, postRows, pair.post.file), before.rowSet));
  }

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
    const collect = item.level === "error" && item.marker.collect;
    const label = item.level === "error" ? labelOf(item.kind, item.marker) : CHANGED[item.kind];
    const suffix = item.message(item.marker).endsWith(" (condition removed)") ? " (condition removed)" : "";
    findings.push({
      file: item.file, level: item.level, rule: collect ? "not-collected" : RULE[item.kind], line: item.tests[0].line,
      message: label + ": " + names.join(", ") + more + (collect ? " now under " : " now " + VERB[item.kind] + " by ") + item.marker.text + suffix,
    });
  }

  // Rule 3: markers that cover no matched test, paired by kind and owner. A
  // gate or an expected failure (marker.existing: a Rust #[cfg] or
  // #[should_panic], a C# #if region, a PHPUnit requirement, JUnit's
  // expected exception) acts only through rules 1 and 2: on a new test it is
  // ordinary work, and it pays for no other marker.
  const pool = (side) => {
    const list = [];
    images.forEach((image, f) => {
      const img = image[side];
      if (!img) return;
      img.m.markers.forEach((marker, i) => {
        if (!marker.existing && !coversMatched(side, f, i) && !(side === "post" && gateOnNew[f].has(i))) list.push(pairItem(img, f, i));
      });
    });
    return list;
  };
  const before = pool("pre");
  const after = pool("post");
  const index = (keyOf) => {
    const map = new Map();
    for (const it of before) { const key = keyOf(it); if (key !== null) push(map, key, it); }
    return map;
  };
  const exactSame = index((it) => it.file + "\0" + it.kind + "\0" + it.id + "\0" + it.cond);
  const exactAny = index((it) => it.kind + "\0" + it.id + "\0" + it.cond);
  const ownerSame = index((it) => it.file + "\0" + it.kind + "\0" + it.id + "\0" + it.rank);
  const ownerAny = index((it) => it.kind + "\0" + it.id + "\0" + it.rank);
  const rowScope = index((it) => (it.marker.row ? it.file + "\0" + it.kind + "\0" + it.marker.scope + "\0" + it.rank : null));
  const fileKind = index((it) => it.file + "\0" + it.kind + "\0" + it.rank);
  const pooled = [];
  const keep = (it, result) => {
    if (!result) return true;
    if (result.finding) pooled.push(result.finding);
    return false;
  };

  // The same owner and condition, in the same file, then in any file.
  const pairs = [];
  const exact = (lists, keyOf) => (it) => {
    const other = take(lists.get(keyOf(it)));
    if (other) pairs.push({ pre: other, post: it });
    return !other;
  };
  let left = after.filter(exact(exactSame, (it) => it.file + "\0" + it.kind + "\0" + it.id + "\0" + it.cond));
  left = left.filter(exact(exactAny, (it) => it.kind + "\0" + it.id + "\0" + it.cond));
  // The same owner with another condition: a changed condition is a warning,
  // a condition removed an error, as for a matched test.
  left = left.filter((it) => keep(it, takeByRank(it, (rank) => ownerSame.get(it.file + "\0" + it.kind + "\0" + it.id + "\0" + rank))));
  left = left.filter((it) => keep(it, takeByRank(it, (rank) => ownerAny.get(it.kind + "\0" + it.id + "\0" + rank))));
  // A row edited in place (another field of a table row, a param row's
  // reason) keeps its marker: it pairs with a row marker of its scope that
  // the change took away, unless the same row stood unmarked before (a skip
  // moved onto another row).
  left = left.filter((it) => {
    const pre = images[it.file].pre;
    if (!it.marker.row || !pre || pre.rowSet.has(it.marker.bare)) return true;
    return keep(it, takeByRank(it, (rank) => rowScope.get(it.file + "\0" + it.kind + "\0" + it.marker.scope + "\0" + rank)));
  });
  // A retitle: a gone test's marker in the same file pays for the new one,
  // when the file's new tests run at least as often as its gone ones: every
  // gone test that ran unmarked is answered by a new unmarked test, and every
  // gone test that ran at least conditionally by a new test that does.
  const runsEnough = (f, kind) => {
    const counts = (side) => {
      const img = images[f][side];
      const out = [0, 0, 0];
      for (const t of img.tests) if (!partner[side][f].has(t) && img.m.decls[t].name) out[img.status(t, kind).rank]++;
      return out;
    };
    const lost = counts("pre");
    const fresh = counts("post");
    return fresh[NONE] >= lost[NONE] && fresh[NONE] + fresh[CONDITIONAL] >= lost[NONE] + lost[CONDITIONAL];
  };
  const runsCache = new Map();
  left = left.filter((it) => {
    if (it.kind === "todo" || !images[it.file].pre) return true;
    const key = it.file + "\0" + it.kind;
    if (!runsCache.has(key)) runsCache.set(key, runsEnough(it.file, it.kind));
    if (!runsCache.get(key)) return true;
    const image = images[it.file].pre;
    const onGone = (other) => {
      const owner = image.owners[other.i];
      return owner !== null && reach[it.file].pre.coverGone.has(owner);
    };
    return keep(it, takeByRank(it, (rank) => fileKind.get(key + "\0" + rank), onGone));
  });
  // A conditional skip in a pytest fixture that is not autouse reaches only
  // the tests that request it, which may live in other files: a warning.
  for (const it of left) {
    const owner = images[it.file].post.owners[it.i];
    const decl = typeof owner === "number" ? images[it.file].post.m.decls[owner] : null;
    if (it.kind === "skip" && it.rank === CONDITIONAL && decl && decl.fixture) {
      pooled.push({ file: it.file, level: "warning", rule: RULE.skip, line: it.marker.line, message: LABEL.skip + " in fixture " + decl.name + ": " + it.marker.text });
    } else pooled.push(added(it));
  }
  findings.push(...pooled);

  // Rule 5 for paired markers that cover no matched test, such as a skip in
  // a conftest.py fixture: the same condition, with a changed input.
  const pooledInputs = new Map();
  for (const { pre, post } of pairs) {
    if (post.rank !== CONDITIONAL) continue;
    const was = images[pre.file].pre;
    const now = images[post.file].post;
    for (const name of conditionNames([post.marker.condition || ""])) {
      const old = was.binding(name);
      const fresh = now.binding(name);
      const changed = pre.file === post.file ? old !== fresh : old !== undefined && fresh !== undefined && old !== fresh;
      const key = post.file + "\0" + post.kind + "\0" + name;
      if (!changed || pooledInputs.has(key)) continue;
      pooledInputs.set(key, { file: post.file, level: "warning", rule: "condition-input", line: post.marker.line, message: INPUT[post.kind] + ": " + name });
    }
  }
  findings.push(...pooledInputs.values());

  findings.sort((a, b) => a.file - b.file || a.line - b.line || KINDS.indexOf(kindOfRule(a.rule)) - KINDS.indexOf(kindOfRule(b.rule)));
  return { findings, matched, gone, fresh };
}

const kindOfRule = (rule) => (rule === "focus-marker" ? "focus" : rule === "skip-marker" ? "skip" : "todo");
