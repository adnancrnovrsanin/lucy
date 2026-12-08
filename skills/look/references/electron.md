# Electron apps

An Electron app uses the same scenario, script, record, and verdict as a web app. What differs:

- The profile sets `electron: <main entry>`, the file `package.json` `main` names or the built main process file (often `dist/main.js` or `out/main/index.js`). Build it first if the entry is built output; the probe reports `Electron entry missing` until it exists.
- Playwright launches the binary the project's own `electron` package points to, on that entry, from the project root. This holds when Playwright comes from npx too. Install `electron` in the project; until then the probe and the run report `electron is not installed in the project`.
- There is one viewport, `window`, at the app's own window size; there is no mobile capture. Screenshots land in `window/S<n>.png`.
- The script's `page` is the app's first window. `baseURL` is the profile's `url` when the window loads a dev server, and `null` otherwise.
- A profile with both `electron` and `url` starts or reuses the dev server first, as a web app does.

Only the Playwright driver runs Electron. Without it, the run is Not verified.
