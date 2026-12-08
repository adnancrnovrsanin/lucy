// compareCheck: one look-compare check, from request to exit code. It owns
// every gate, finding, summary, and exit rule. All effects (files, hashing,
// pixels, the Judge) arrive through deps, so the module is tested with fakes
// and the command only wires the real ones.

import { resolve } from "node:path";
import { parseRubric, checkIgnoreBounds } from "./rubric.mjs";

export const LOOK_COMPARE_VERSION = "1.0.0";

const ISOLATION_MODES = ["legacy-port", "clean-room"];
const slash = (path) => path.replaceAll("\\", "/");
const percent = (ratio) => `${(ratio * 100).toFixed(2)}%`;
const isNonEmptyString = (value) => typeof value === "string" && value.length > 0;
const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;
const isCheckId = (value) => isNonEmptyString(value) && !/[/\\]/.test(value) && value !== "." && value !== "..";

// A step that cannot run: its message becomes the exit-2 summary and reason.
class CheckFailure extends Error {}

function validateRequest(request) {
  if (typeof request !== "object" || request === null || Array.isArray(request)) throw new CheckFailure("request must be a JSON object");
  if (request.schema_version !== 1) throw new CheckFailure("request: schema_version must be 1");
  if (!isNonEmptyString(request.slice_id)) throw new CheckFailure("request: slice_id must be a non-empty string");
  if (!isCheckId(request.check_id)) throw new CheckFailure("request: check_id must be a non-empty name without path separators");
  for (const key of ["baseline_image", "candidate_image", "rubric_path"]) {
    if (!isNonEmptyString(request[key])) throw new CheckFailure(`request: ${key} must be a non-empty string`);
  }
  if (!ISOLATION_MODES.includes(request.isolation_mode)) throw new CheckFailure("request: isolation_mode must be legacy-port or clean-room");
  const { viewport } = request;
  if (viewport !== undefined) {
    if (typeof viewport !== "object" || viewport === null || Array.isArray(viewport)) throw new CheckFailure("request: viewport must be an object");
    for (const key of ["width", "height"]) {
      if (!isPositiveInteger(viewport[key])) throw new CheckFailure(`request: viewport.${key} must be a positive integer`);
    }
  }
}

function sizeFindings(rubric, viewport, baseline, candidate) {
  const findings = [];
  if (viewport) {
    if (candidate.width !== viewport.width) {
      findings.push({ id: "viewport-width", severity: "error", expected: `width ${viewport.width} px (viewport)`, actual: `width ${candidate.width} px` });
    }
    const heightFails = rubric.full_page ? candidate.height < viewport.height : candidate.height !== viewport.height;
    if (heightFails) {
      const expected = rubric.full_page ? `height at least ${viewport.height} px (viewport, full page)` : `height ${viewport.height} px (viewport)`;
      findings.push({ id: "viewport-height", severity: "error", expected, actual: `height ${candidate.height} px` });
    }
  }
  const sameSize = baseline.width === candidate.width && baseline.height === candidate.height;
  if (rubric.pixel.max_diff_ratio !== null && !sameSize) {
    findings.push({ id: "baseline-size", severity: "error", expected: `${baseline.width}x${baseline.height} (Baseline)`, actual: `${candidate.width}x${candidate.height}` });
  }
  return findings;
}

function diffStep(pixels, images, rubric, checkId, state) {
  const result = pixels.diff(images.baseline, images.candidate, { threshold: rubric.pixel.threshold, ignore: rubric.pixel.ignore });
  const ratio = result.total > 0 ? result.differing / result.total : 0;
  const gate = rubric.pixel.max_diff_ratio;
  state.pixel = { ratio, differing: result.differing, total: result.total, diff_image: `${checkId}-diff.png` };
  const actual = `${percent(ratio)} of pixels differ (${result.differing} of ${result.total})`;
  const hint = `diff image: ${state.pixel.diff_image}`;
  if (gate === null) {
    state.findings.push({ id: "pixel-diff", severity: "info", actual, hint });
    return { png: result.png, part: `pixel diff ${percent(ratio)}` };
  }
  if (ratio > gate) state.findings.push({ id: "pixel-diff", severity: "error", expected: `at most ${percent(gate)} of pixels differ`, actual, hint });
  return { png: result.png, part: `pixel diff ${percent(ratio)} (gate ${percent(gate)})` };
}

async function judgeStep(deps, rubric, buffers, state) {
  let run;
  try {
    run = await deps.judge(rubric.expectations, { baseline: buffers.baseline, candidate: buffers.candidate });
  } catch (error) {
    throw new CheckFailure(error.message);
  }
  state.judge = run;
  if (run.error) throw new CheckFailure(run.error);
  let held = 0;
  for (const expectation of rubric.expectations) {
    const answer = run.answer.answers.find((item) => item.id === expectation.id);
    if (answer?.holds === true) {
      held += 1;
      continue;
    }
    const finding = { id: expectation.id, severity: "error", expected: expectation.text, actual: answer?.actual ?? "the Judge gave no answer for this expectation" };
    if (answer?.region) finding.region = answer.region;
    state.findings.push(finding);
  }
  return `${held} of ${rubric.expectations.length} expectations hold`;
}

async function runChecks(request, root, deps, state) {
  validateRequest(request);
  try {
    state.rubric = parseRubric(request.rubric);
  } catch (error) {
    throw new CheckFailure(error.message);
  }
  const { rubric } = state;

  const buffers = {};
  for (const [side, key] of [["baseline", "baseline_image"], ["candidate", "candidate_image"]]) {
    const absolute = resolve(root, request[key]);
    state[side].path = slash(absolute);
    try {
      buffers[side] = deps.readFile(absolute);
    } catch {
      throw new CheckFailure(`${side} image not found: ${state[side].path}`);
    }
    state[side].sha256 = deps.hash(buffers[side]);
  }

  if (state.baseline.sha256 === state.candidate.sha256) {
    state.findings.push({ id: "candidate-is-baseline", severity: "error", expected: "a Candidate that differs from the Baseline", actual: "the Candidate has the Baseline's sha256" });
    return { exit: 1, summary: "the Candidate is a byte copy of the Baseline" };
  }

  const pixels = await deps.loadPixels();
  const images = {};
  for (const side of ["baseline", "candidate"]) {
    try {
      images[side] = pixels.decode(buffers[side]);
    } catch (error) {
      throw new CheckFailure(`${side} image is not a PNG look-compare can decode: ${state[side].path} (${error.message})`);
    }
    state[side].width = images[side].width;
    state[side].height = images[side].height;
  }
  try {
    checkIgnoreBounds(rubric, images.baseline);
  } catch (error) {
    throw new CheckFailure(error.message);
  }

  const sizeGates = sizeFindings(rubric, request.viewport, images.baseline, images.candidate);
  state.findings.push(...sizeGates);

  let pixelPart;
  let diffImage = null;
  if (images.baseline.width === images.candidate.width && images.baseline.height === images.candidate.height) {
    ({ png: diffImage, part: pixelPart } = diffStep(pixels, images, rubric, request.check_id, state));
  } else {
    if (rubric.pixel.max_diff_ratio === null) {
      state.findings.push({ id: "pixel-diff", severity: "info", actual: `diff skipped: the Candidate is ${images.candidate.width}x${images.candidate.height}, the Baseline ${images.baseline.width}x${images.baseline.height}` });
    }
    pixelPart = "pixel diff skipped (sizes differ)";
  }

  const expectationPart = rubric.expectations.length > 0 ? await judgeStep(deps, rubric, buffers, state) : null;
  const failedSizes = sizeGates.map((finding) => finding.id);
  const sizePart = failedSizes.length > 0 ? `size: ${failedSizes.join(", ")}` : null;
  return {
    exit: state.findings.some((finding) => finding.severity === "error") ? 1 : 0,
    summary: [expectationPart, pixelPart, sizePart].filter(Boolean).join("; "),
    diffImage,
  };
}

export async function compareCheck(request, root, deps) {
  const checkId = isCheckId(request?.check_id) ? request.check_id : null;
  const state = {
    baseline: { path: null, sha256: null, width: null, height: null },
    candidate: { path: null, sha256: null, width: null, height: null },
    rubric: null,
    pixel: null,
    judge: null,
    findings: [],
  };
  let outcome;
  let reason = null;
  try {
    outcome = await runChecks(request, root, deps, state);
  } catch (error) {
    reason = error.message;
    outcome = { exit: 2, summary: reason };
  }
  const { exit, summary, diffImage = null } = outcome;

  const response = { schema_version: 1, passed: exit === 0, summary, findings: state.findings };
  const record = checkId === null ? null : {
    look_compare_version: LOOK_COMPARE_VERSION,
    slice_id: isNonEmptyString(request.slice_id) ? request.slice_id : null,
    check_id: checkId,
    isolation_mode: ISOLATION_MODES.includes(request.isolation_mode) ? request.isolation_mode : null,
    viewport: request.viewport ?? null,
    baseline: state.baseline,
    candidate: state.candidate,
    rubric: state.rubric,
    pixel: state.pixel,
    judge: state.judge,
    findings: state.findings,
    exit,
    reason,
  };
  return { exit, response, record, diffImage };
}
