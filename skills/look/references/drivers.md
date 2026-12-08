# Drivers per host

Two drivers leave the same run record. **Playwright** runs the scenario's script through `look.mjs` on every host that can run `node`; it captures console, page errors, and requests, and its run can be repeated as an unlazy check. A **host browser** is the agent following the scenario's steps by hand in the host's own browser tool; use it when Playwright cannot run or the app needs the user's real browser (SSO, an extension, a signed-in profile).

A host browser counts only if it saves each screenshot to a file the checker can read. A browser that shows screenshots only inline serves exploration, never a run.

## Host browser run

1. Create the run directory, named by the current UTC time with `-` for `:` and `.`: `.lucy/look/<slug>/runs/2026-12-08T14-03-09-000Z/`.
2. For each viewport, desktop at 1280x800 and then mobile at 375x812, walk every step: do its action, wait for the screen to settle, scroll so the content the step's expectations name is in view, and save the screenshot as `desktop/S<n>.png` or `mobile/S<n>.png` (`.jpg` when the browser saves JPEG; keep the format it wrote). A step whose action fails gets its screenshot anyway and ends that viewport. An expectation about content the screenshot does not show is not verifiable. When the window cannot reach a viewport's size, capture at the nearest size it reaches; in the verdict, name the width you got and mark not verifiable every expectation that depends on the width you could not reach.
3. Write what the browser exposed to `<run dir>/signals.json`, keeping each list only when you could read it in full:
   `{ "console": [{ "step": "S2", "viewport": "desktop", "text": "...", "url": "..." }], "pageerror": [{ "step", "viewport", "text" }], "requests": [{ "step", "viewport", "url", "status": 500 }] }`
   `console` holds errors only, and `requests` only requests that failed or answered 4xx or 5xx, from the app's own pages; a request the browser's extensions made is not the app's. An empty list means you read it in full and found nothing. A list you leave out is recorded as not captured and reported Not verified.
4. Run `node "<skill-dir>/scripts/look-check.mjs" --record <run dir> --driver <tool name> --signals <run dir>/signals.json --coverage`.

## Claude Code

- **Playwright:** run `look.mjs` with the Bash tool.
- **Host browser:** Claude in Chrome. Console and network tracking start at the first read, so call `read_console_messages` and `read_network_requests` once before you open the app's first screen. Size the window with `resize_window`, capture with the `computer` tool's `screenshot` action and `save_to_disk: true`, then copy the saved file it returns into the run directory as `S<n>.jpg`: it is a JPEG of the viewport only. The window does not shrink to a phone's width (the narrowest viewport seen was 606 px), so the mobile capture's 375 px expectations are not verifiable there; use Playwright when they matter. After each step's screenshot, read console errors with `read_console_messages` (`onlyErrors`) and requests with `read_network_requests`, both with `clear: true` so every entry belongs to that step and `limit: 1000` so a busy step is not cut at the default 100. The network list empties when the page moves to another domain: read it right before a step's action leaves the app's domain, and when a redirect moved it mid-step before you could read, leave `requests` out of signals.json so it is recorded as not captured. Keep only failed requests and leave out `chrome-extension://` URLs.
- **Exploration only:** the desktop app's Browser pane returns screenshots inline and saves no file.
- **Opening a screenshot:** the Read tool on the screenshot's path.

## Codex

- **Playwright:** run `look.mjs` from the shell.
- **Host browser:** the Codex app's browser, when it saves the screenshot to a file.
- **Opening a screenshot:** `view_image` on the screenshot's path. Review sessions turn `view_image` off; there, every expectation is not verifiable.

## OpenCode

- **Playwright:** run `look.mjs` with the bash tool.
- **Host browser:** the desktop app's browser, when it saves the screenshot to a file.
- **Opening a screenshot:** the read tool on the screenshot's path, which attaches the image.

## Antigravity

- **Playwright:** run `look.mjs` with the terminal tool.
- **Host browser:** the browser subagent, told to save each screenshot to the step's path in the run directory.
- **Opening a screenshot:** the file viewer on the screenshot's path.

## When no image reaches you

If opening a screenshot returns its bytes, a description, or an error instead of the picture, the host cannot show images to you: write the verdict with every expectation not verifiable and say so in the report. Never judge a screen from the DOM, the accessibility tree, or the page text in place of its screenshot.
