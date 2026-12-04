import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

// template.sh is a bash library; without bash there is nothing to run.
const BASH = spawnSync("bash", ["--version"], { encoding: "utf8" }).status === 0;
const OPTS = BASH ? {} : { skip: "bash is not available" };

const slash = (p) => p.replace(/\\/g, "/");
const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "..", "skills", "wizard", "template.sh");

// The library is everything above the STAGES marker; the stages below it would
// prompt, so the test sources only the library.
function library() {
  const text = readFileSync(TEMPLATE, "utf8");
  const at = text.indexOf("# STAGES:");
  assert.ok(at > 0, "template.sh has a STAGES marker");
  return text.slice(0, at);
}

const VALUES = {
  SPACED: "hello world",
  HASHED: "abc #def",
  DOLLAR: "pa$sword",
  QUOTED: "it's",
  // Written last, so a quoting break that swallows the rest of the file shows.
  AFTER: "after",
};

test("write_env values survive sourcing the .env and the Enter-keeps-current read (mattpocock #770, #1220, #1041)", OPTS, (t) => {
  const dir = slash(mkdtempSync(join(tmpdir(), "lucy-wizard-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "lib.sh"), library());
  const keys = Object.keys(VALUES);
  const script = [
    `source "${dir}/lib.sh"`,
    `ENV_FILE="${dir}/scratch.env"`,
    ...keys.map((k) => `write_env ${k} "$V_${k}" >/dev/null`),
    ...keys.map((k) => `printf 'shell %s=[%s]\\n' ${k} "\${${k}-<unset>}"`),
    ...keys.map((k) => `printf 'existing %s=[%s]\\n' ${k} "$(_existing ${k})"`),
    // write_env also sets each key in this shell, so the subshell unsets them
    // first: the sourced values must come from the .env alone.
    `( unset ${keys.join(" ")}; set +eu; source "$ENV_FILE" 2>/dev/null; ${keys.map((k) => `printf 'sourced %s=[%s]\\n' ${k} "\${${k}-<unset>}"`).join("; ")} )`,
    "",
  ].join("\n");
  writeFileSync(join(dir, "run.sh"), script);
  const env = { ...process.env };
  for (const k of keys) env[`V_${k}`] = VALUES[k];
  const r = spawnSync("bash", [`${dir}/run.sh`], { encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  for (const k of keys) {
    assert.match(r.stdout, new RegExp(`^shell ${k}=\\[${escape(VALUES[k])}\\]$`, "m"), `write_env sets ${k}`);
    assert.match(r.stdout, new RegExp(`^existing ${k}=\\[${escape(VALUES[k])}\\]$`, "m"), `_existing ${k}`);
    assert.match(r.stdout, new RegExp(`^sourced ${k}=\\[${escape(VALUES[k])}\\]$`, "m"), `sourced ${k}`);
  }
});

function escape(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
