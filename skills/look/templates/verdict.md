# Verdict: <slug>, run <run name>

Driver: <playwright or host tool>. Viewports: <desktop, mobile or window>. Every screenshot in this run was opened.

## Expectations

| Id | Result | Reason | Screenshots |
|----|--------|--------|-------------|
| S1.E1 | pass | <one sentence on what the screenshot shows> | desktop/S1.png, mobile/S1.png |
| S2.E1 | fail | <one sentence; name the viewport when only one fails> | mobile/S2.png |
| S3.E1 | not verifiable | <why: step timed out, image not shown, ...> | desktop/S3.png |

## Hard signals

- Unexpected: <step viewport kind detail>, or none.
- Not captured: <console, pageerror, requests as record.json lists them>, or none.

## Changed after capture

None. <Or: S2.E1 was edited after capture because ...; this run is invalid and a new run follows.>

## Result

<N> passed, <N> failed, <N> not verifiable; <N> unexpected signals. look-check --coverage --fresh: <LOOK-OK or the LOOK-FAIL lines>.
