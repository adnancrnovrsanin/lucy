// Hard signals: console errors, uncaught page errors, and requests that fail or
// answer 400 or above. A signal is expected only when its own step declares it.

const FAILED_RESOURCE = /^Failed to load resource: the server responded with a status of (\d{3})\b/;

// Listens on a Playwright page and pushes every hard signal onto `signals`,
// tagged with the step and viewport `where()` names when it arrives.
export function attachSignals(page, signals, where) {
  const push = (signal) => {
    const { step, viewport } = where();
    signals.push({ step, viewport, ...signal });
  };
  page.on("console", (message) => {
    if (message.type() === "error") push({ kind: "console", text: message.text(), url: message.location()?.url ?? "" });
  });
  page.on("pageerror", (error) => push({ kind: "pageerror", text: error.message }));
  page.on("response", (response) => {
    if (response.status() >= 400) push({ kind: "request", url: response.url(), status: response.status() });
  });
  page.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText ?? "failed";
    push({ kind: "request", url: request.url(), status: null, failure, aborted: failure === "net::ERR_ABORTED" });
  });
}

// Navigation aborts requests routinely, so net::ERR_ABORTED never fails a run.
export function isAborted(signal) {
  return signal.kind === "request" && (signal.aborted === true || signal.failure === "net::ERR_ABORTED");
}

export function signalDeclared(signal, declared) {
  return declared.some((d) => matches(signal, d));
}

function matches(signal, d) {
  if (signal.kind === "request") {
    return d.kind === "request" && signal.status === d.status && String(signal.url ?? "").includes(d.match);
  }
  if (signal.kind === "pageerror") return d.kind === "pageerror" && String(signal.text ?? "").includes(d.match);
  if (signal.kind !== "console") return false;
  if (d.kind === "console") return String(signal.text ?? "").includes(d.match);
  // A declared status also covers the console line Chromium prints for that response.
  const resource = String(signal.text ?? "").match(FAILED_RESOURCE);
  return d.kind === "request" && Boolean(resource) && Number(resource[1]) === d.status && String(signal.url ?? "").includes(d.match);
}
