# tests/

`npm test` runs every `*.test.ts` and `*.test.mjs` here with vitest, in about 5 seconds: run it
whole after every change. A test file is named after what it tests (`world.test.ts` the World
page's logic, `engine.test.ts` actors, services, scripts and saves, `runtime.test.ts` drawing,
maps and walls, `render.test.ts` the frame and the pipeline, `core.test.ts` the board and its
tools); `grep -l` the function you changed.

- `browser.ts` fakes the browser APIs and a canvas for node: import it first in a test of the
  runtime. Node has no WebGL2: there the runner paints with the 2D canvas painter, whose fake
  context records each image and fill; `painter.ts` records what a frame did instead (clears,
  quads, passes, by target) and writes the WebGL2 painter's vertices (the bench's CPU side).
  What the GPU draws is checked in a browser, against the 2D painter. `memory.ts` is a game
  folder in memory that refuses writes as the server does, and plays another app changing
  files (`outside`); `storage.test.mjs` holds it to what the real storages do.
- `folders.mjs` makes folders on disk (`newFolder(files)`), removed after the test: never call
  `mkdtemp` in a test. `gameserver.mjs` serves one with the editor's file server, over real HTTP.
- Wait for what should happen with `vi.waitFor`, not for a time; give x and y different values,
  or a mistake on one axis passes.
- `example-game/` is a small game played through by `example.test.mjs`, as an AI plays a game
  with `window.lucarne`. It is checked with a game's own tsconfig, not this repo's.
- `example-store/` is the sample store for `lucarne dev --local-store tests/example-store`.
  Its items are checked as any store's.
- `.mjs` tests run plain node: the build, the web build, the rules, the types games get
  (`types.test.mjs`, which also fails while `runtime/lucarne.d.ts` is out of date: run
  `npm run dts`), and anything that reads files.
- `docs.test.mjs` checks links and engine paths in the docs, `AGENTS.md` files, and skills.
  `agents.test.mjs` checks the compatibility shims and preview entries.
- `sing-takes/` are recorded voices the singing transcription is scored on.
- `bench/` is `npm run bench`, not part of `npm test`: what the engine and the editor cost at
  the size of a large game (`scripts/fake-game.mjs`, 150 maps, 15,000 actors), each with its
  budget. `biggame.ts` loads that game to play or profile frame by frame.
