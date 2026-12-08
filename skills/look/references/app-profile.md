# App profile

`.lucy/look/app.md` tells look how to reach the app. It is written once per project and reused by every later run, autonomous ones included. The format is in [../templates/app.md](../templates/app.md).

## Keys

- `start`: the command that starts the dev server, run from the project root through the shell. Look runs it only when `url` does not already answer.
- `url`: the address the app answers on. Any HTTP answer counts as up.
- `ready`: `url` (wait until the URL answers) or `log /<regex>/` (wait for a line of the start command's output, then for the URL).
- `timeout`: seconds to wait for ready, 60 by default. Past it, the run is Not verified with the last 40 log lines.
- `electron`: the Electron main entry, relative to the project root ([electron.md](electron.md)).

Look stops only a server it started, by its process group on POSIX and with `taskkill /T /F` on Windows. A server the user already runs is reused and left running.

## Discovering it

1. **Start command and URL.** Read `package.json` scripts (`dev`, `start`, `serve`, `preview`) and the framework config (`vite.config.*`, `next.config.*`, `astro.config.*`, `angular.json`, `nuxt.config.*`) for the port; a monorepo's app package holds its own. Use the package manager the lockfile names (`pnpm-lock.yaml`, `yarn.lock`, `bun.lockb`, `package-lock.json`).
2. **Ready signal.** `url` unless the server answers before it can serve the app; then the log line the dev server prints when ready, such as Vite's `Local:` or Next's `Ready in`.
3. **Reaching the test state.** Seed and fixture scripts (`db:seed`, `prisma/seed.*`, `fixtures/`), and how to sign in, as numbered steps under "Reaching the test state".
4. **Test values.** Only values the project itself holds for testing: seed users, fixture records, `.env.example` or `.env.test` entries, documented demo accounts. Each row names the file it came from. A value that exists only in `.env`, a password manager, or the user's head is a real credential: leave it out and ask the user for a test account instead.

Ask the user only for what these files do not answer, in one question. Done when `start`, `url`, and `ready` are set, or `electron` is, and every value the flow needs has a source.
