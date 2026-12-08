#!/usr/bin/env node
// The look helper: runs a scenario's script.mjs in Chromium (or an Electron
// app) at each viewport, screenshots every step, records hard signals, and
// writes the run's record.json with the code fingerprint.
//
//   node look.mjs <scenario dir>             run it; prints LOOK-RAN <run dir> and the record summary
//   node look.mjs --probe [<scenario dir>]   prints LOOK-READY playwright <version> <project|npx>
//
// Either prints LOOK-NOT-VERIFIED <reason> and exits 3 when it cannot observe.
//
// script.mjs exports `default async ({ page, step, values, baseURL })`. The
// helper calls it once per viewport; `await step("S1", async () => {...})`
// runs the action under the step timeout, screenshots after it (or at the
// timeout), and tags every hard signal seen meanwhile with S1. After a
// timeout or an error the rest of that viewport is not run. Nothing retries.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { ELECTRON_MISSING, electronLaunchOptions, parseAppProfile, resolveElectron, startApp, viewportsFor } from "./lib/app.mjs";
import { computeFingerprint, projectRoot } from "./lib/fingerprint.mjs";
import { loadPlaywright, resolvePlaywright } from "./lib/playwright.mjs";
import { RECORD_VERSION, writeRecord } from "./lib/record.mjs";
import { createRunDir, pruneRuns } from "./lib/runs.mjs";
import { parseScenario, scenarioDigest } from "./lib/scenario.mjs";
import { attachSignals, signalDeclared } from "./lib/signals.mjs";

export const PLAYWRIGHT_VERSION = "1.61.1";
export const STEP_TIMEOUT_MS = 15000;

const notVerified = (reason) => ({ status: "not-verified", reason });
const shown = (text) => String(text).replaceAll("\\", "/");

// found is the Playwright that failed to launch: the download that can fix it
// is that Playwright's browser, not the pin's.
export function launchFailure(error, found) {
  const message = String(error?.message ?? error);
  if (/Executable doesn't exist/.test(message)) {
    if (found.source === "project") {
      return `browser download needed: Chromium for the project's Playwright ${found.version} is not installed; ask before running npx playwright install chromium from the project root`;
    }
    return `browser download needed: Chromium for Playwright ${found.version} is not installed; ask before running npx -y playwright@${found.version} install chromium`;
  }
  return `the browser did not launch: ${message.split("\n")[0]}`;
}

function readProfile(scenarioDir) {
  const path = join(dirname(scenarioDir), "app.md");
  if (!existsSync(path)) return { error: `no app profile at ${shown(path)}` };
  try {
    return { profile: parseAppProfile(readFileSync(path, "utf8")) };
  } catch (error) {
    return { error: error.message };
  }
}

function rootOf(dir) {
  try {
    return projectRoot(dir);
  } catch {
    return dir;
  }
}

export async function probe(dir = process.cwd(), deps = {}) {
  const root = rootOf(resolve(dir));
  let profile = null;
  if (deps.scenarioDir) {
    const read = readProfile(resolve(deps.scenarioDir));
    if (read.error) return notVerified(read.error);
    profile = read.profile;
    if (profile.electron && !existsSync(join(root, profile.electron))) return notVerified(`Electron entry missing: ${profile.electron}`);
    if (profile.electron && !resolveElectron(root)) return notVerified(ELECTRON_MISSING);
  }
  const found = await resolvePlaywright(root, { version: PLAYWRIGHT_VERSION });
  if (!found) return notVerified(`no Playwright: the project has none and npm could not fetch playwright@${PLAYWRIGHT_VERSION}`);
  if (!profile?.electron) {
    try {
      const { chromium } = await loadPlaywright(found);
      const browser = await chromium.launch();
      await browser.close();
    } catch (error) {
      return notVerified(launchFailure(error, found));
    }
  }
  return { status: "ready", version: found.version, source: found.source };
}

const TIMEOUT = Symbol("timeout");

function withTimeout(promise, ms) {
  let timer;
  const guarded = promise.then(
    () => ({ ok: true }),
    (error) => ({ ok: false, error }),
  );
  const timeout = new Promise((done) => (timer = setTimeout(() => done(TIMEOUT), ms)));
  return Promise.race([guarded, timeout]).finally(() => clearTimeout(timer));
}

async function openViewport(pw, browser, profile, root, viewport, electron) {
  if (viewport.name === "window") {
    const app = await pw._electron.launch(electronLaunchOptions(profile, root, electron));
    return { page: await app.firstWindow(), close: () => app.close() };
  }
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    isMobile: viewport.isMobile,
    hasTouch: viewport.hasTouch,
  });
  return { page: await context.newPage(), close: () => context.close() };
}

export async function runScenario(scenarioDir, opts = {}) {
  scenarioDir = resolve(scenarioDir);
  const scriptPath = join(scenarioDir, "script.mjs");
  if (!existsSync(scriptPath)) return notVerified("no script.mjs; a host browser run yields only the manual gate");
  let scenario;
  let digest;
  let root;
  try {
    const text = readFileSync(join(scenarioDir, "scenario.md"), "utf8");
    scenario = parseScenario(text);
    digest = scenarioDigest(text);
    root = projectRoot(scenarioDir);
  } catch (error) {
    return notVerified(error.code === "ENOENT" ? `no scenario.md in ${shown(scenarioDir)}` : error.message);
  }
  const read = readProfile(scenarioDir);
  if (read.error) return notVerified(read.error);
  const { profile } = read;
  if (profile.electron && !existsSync(join(root, profile.electron))) return notVerified(`Electron entry missing: ${profile.electron}`);
  const electron = profile.electron ? resolveElectron(root) : null;
  if (profile.electron && !electron) return notVerified(ELECTRON_MISSING);

  const found = await resolvePlaywright(root, { version: PLAYWRIGHT_VERSION });
  if (!found) return notVerified(`no Playwright: the project has none and npm could not fetch playwright@${PLAYWRIGHT_VERSION}`);
  const pw = await loadPlaywright(found);
  const fingerprint = computeFingerprint(scenarioDir);

  const app = await startApp(profile, root);
  if (app.status === "not-verified") return app;
  let browser = null;
  try {
    if (!profile.electron) {
      try {
        browser = await pw.chromium.launch();
      } catch (error) {
        return notVerified(launchFailure(error, found));
      }
    }
    const run = createRunDir(scenarioDir, opts.now);
    const script = (await import(`${pathToFileURL(scriptPath).href}?run=${run.name}`)).default;
    if (typeof script !== "function") return notVerified("script.mjs must export a default async function");
    const stepIds = new Set(scenario.steps.map((step) => step.id));
    const steps = {};
    const signals = [];
    const errors = [];
    const viewports = viewportsFor(profile);

    for (const viewport of viewports) {
      mkdirSync(join(run.dir, viewport.name), { recursive: true });
      const session = await openViewport(pw, browser, profile, root, viewport, electron);
      const state = { step: null, viewport: viewport.name, halted: false };
      attachSignals(session.page, signals, () => state);
      const mark = (id, entry) => ((steps[id] ??= {})[viewport.name] = entry);

      const step = async (id, action) => {
        if (!stepIds.has(id)) throw new Error(`step ${id} is not in scenario.md`);
        if (state.halted) return mark(id, { status: "not-run", screenshot: null });
        state.step = id;
        const outcome = await withTimeout(Promise.resolve().then(action), opts.stepTimeoutMs ?? STEP_TIMEOUT_MS);
        const screenshot = `${viewport.name}/${id}.png`;
        let shot = screenshot;
        try {
          await session.page.screenshot({ path: join(run.dir, screenshot), fullPage: true, timeout: 10000 });
        } catch (error) {
          shot = null;
          errors.push({ viewport: viewport.name, step: id, message: `screenshot failed: ${error.message.split("\n")[0]}` });
        }
        let status = "captured";
        if (outcome === TIMEOUT) status = "timeout";
        else if (!outcome.ok) {
          status = "error";
          errors.push({ viewport: viewport.name, step: id, message: String(outcome.error?.message ?? outcome.error).split("\n")[0] });
        } else if (!shot) status = "error";
        mark(id, { status, screenshot: shot });
        if (status !== "captured") state.halted = true;
      };

      try {
        await script({ page: session.page, step, values: profile.values, baseURL: profile.url });
      } catch (error) {
        errors.push({ viewport: viewport.name, step: state.step, message: String(error?.message ?? error).split("\n")[0] });
      }
      for (const id of stepIds) if (!steps[id]?.[viewport.name]) mark(id, { status: "not-run", screenshot: null });
      await session.close().catch(() => {});
    }

    const declared = new Map(scenario.steps.map((step) => [step.id, step.signals]));
    for (const signal of signals) signal.expected = signalDeclared(signal, declared.get(signal.step) ?? []);
    const record = {
      version: RECORD_VERSION,
      scenarioDigest: digest,
      driver: "playwright",
      target: profile.electron ? "electron" : "web",
      viewports: viewports.map((viewport) => viewport.name),
      steps,
      signals,
      notCaptured: [],
      errors,
      fingerprint,
      timestamp: new Date().toISOString(),
      playwright: `${found.version} ${found.source}`,
    };
    writeRecord(run.dir, record);
    pruneRuns(scenarioDir);
    return { status: "ran", runDir: run.dir, record };
  } finally {
    await browser?.close().catch(() => {});
    if (app.status === "started") await app.stop();
  }
}

function summary(result) {
  const lines = [`LOOK-RAN ${shown(result.runDir)}`];
  for (const [id, byViewport] of Object.entries(result.record.steps)) {
    for (const [viewport, capture] of Object.entries(byViewport)) {
      lines.push(`${id} ${viewport} ${capture.status}${capture.screenshot ? ` ${capture.screenshot}` : ""}`);
    }
  }
  for (const signal of result.record.signals) {
    const what = signal.kind === "request" ? `${signal.status ?? signal.failure} ${signal.url}` : String(signal.text).split("\n")[0];
    const verdict = signal.aborted ? "aborted" : signal.expected ? "expected" : "unexpected";
    lines.push(`signal ${signal.step ?? "-"} ${signal.viewport} ${signal.kind} ${what} (${verdict})`);
  }
  for (const error of result.record.errors) lines.push(`error ${error.step ?? "-"} ${error.viewport}: ${error.message}`);
  return lines.join("\n");
}

async function main(argv) {
  if (argv[0] === "--probe") {
    if (argv.length > 2) return usage();
    const result = await probe(process.cwd(), { scenarioDir: argv[1] });
    if (result.status !== "ready") return console.log(`LOOK-NOT-VERIFIED ${shown(result.reason)}`), 3;
    console.log(`LOOK-READY playwright ${result.version} ${result.source}`);
    return 0;
  }
  if (argv.length !== 1 || argv[0].startsWith("--")) return usage();
  const result = await runScenario(argv[0]);
  if (result.status !== "ran") return console.log(`LOOK-NOT-VERIFIED ${shown(result.reason)}`), 3;
  console.log(summary(result));
  return 0;
}

function usage() {
  process.stderr.write("usage: node look.mjs <scenario dir>\n       node look.mjs --probe [<scenario dir>]\n");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.log(`LOOK-NOT-VERIFIED ${shown(error?.message ?? error)}`);
      process.exit(3);
    },
  );
}
