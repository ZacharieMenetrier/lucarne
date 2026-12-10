# tests/

`npm test` runs every `*.test.ts` and `*.test.mjs` here with vitest, in about 5 seconds: run it
whole after every change. A test file is named after what it tests (`world.test.ts` the World
page's logic, `engine.test.ts` actors, services, scripts and saves, `runtime.test.ts` drawing,
maps and walls, `core.test.ts` the board and its tools); `grep -l` the function you changed.

- `browser.ts` fakes the browser APIs and a canvas for node: import it first in a test of the
  runtime. `memory.ts` is a game folder in memory that refuses writes as the server does, and
  plays another app changing files (`outside`).
- `example-game/` is a small game played through by `example.test.mjs`, as an AI plays a game
  with `window.lucarne`. It is checked with a game's own tsconfig, not this repo's.
- `.mjs` tests run plain node: the build, the web build, the rules, the types games get
  (`types.test.mjs`, which also fails while `runtime/lucarne.d.ts` is out of date: run
  `npm run dts`), and anything that reads files.
- `docs.test.mjs` checks that every link and every engine path named in the docs and the
  CLAUDE.md files exists.
- `sing-takes/` are recorded voices the singing transcription is scored on.
- `bench/` is `npm run bench`, not part of `npm test`: what the engine and the editor cost at
  the size of a large game (`scripts/fake-game.mjs`, 150 maps, 15,000 actors), each with its
  budget. `biggame.ts` loads that game to play or profile frame by frame.
