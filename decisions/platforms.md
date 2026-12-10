# Platforms

- **Pure 2D** (2026-11-17). An early 2.5D plan (three.js) was dropped for good: never bring it
  back or refer to it.
  **Why:** 2.5D was complex and unconvincing; pure 2D is much simpler.
- **The engine and each game are separate repos.** A game folder never lives inside the engine.
- **The local server builds, the browser plays.** Without `lucarne dev`, the editor never
  compiles game code: it plays the committed `game.js`, and still reads sprites and maps live,
  so they can be drawn and tried there. It works from the browser's storage, synced through
  GitHub.
- **Shared on npm as `lucarne2d`** (2026-12-09): `npx lucarne2d dev my-game`; the command
  stays `lucarne`. `lucarne` on npm is an unrelated tool. The user publishes from their own
  npm account (`prepublishOnly` runs `npm run dts`). Never write `npx lucarne` in docs; keep
  `files` and `engines` in package.json right for publishing.
  **Why:** early users code; an app needs Apple signing ($99 a year) and a release process.
- **Open: an Electron app**, once people who don't code drop off at the install. What an
  earlier study found: one shared start function, spawn TypeScript 7's native `tsc` directly
  (not `process.execPath`), Vite's `cacheDir` in `userData`, no asar, one fixed port (saves are
  per origin).
- **Everything in English**: code, comments, docs, UI text, tests, commits.
  **Why:** the engine is open source, for everyone.
