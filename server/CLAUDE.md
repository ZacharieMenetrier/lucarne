# server/ (and bin/)

`bin/lucarne.mjs` is `lucarne dev`, and `app/main.mjs` the desktop app: both call `start.mjs`,
which writes the engine's files into the game folder (`gametypes.mjs`), then serves the
editor with Vite and the game folder through `fs-plugin.mjs`, whose header lists every route.
Inside the app, `process.execPath` is Electron, not Node: start programs directly (as
`tscPath()` does), never through it. Every file starts with a comment saying what
it is. A `.d.mts` next to a `.mjs` gives its types to the TypeScript that imports it (the
editor, the tests): change both together.

- **The game folder is `layout.mjs`.** Every file the engine knows has its fixed name and place
  there, shared with the editor; a new one is added there, never written as a string elsewhere.
  Names follow `names.mjs`, the one rule for every name.
- **`gametypes.mjs` writes into each game**, at every start and before each type check:
  `tsconfig.json`, `lucarne/lucarne.d.ts` (the engine's types, with the game's tags,
  layers, tilesets, shaders and render.ts's values), `lucarne/docs/` (the guide, `docs/`), `lucarne/shaders/`
  (`runtime/shaders/`, to read), `lucarne/render.ts` (`runtime/render.ts`, word for word)
  and `.claude/rules/lucarne.md` (its index, which Claude Code loads in the game folder). Nothing else of a game is ever written by the server
  on its own.
- **The file server is reachable from this computer only**, and guards it: paths stay inside
  the game folder, hidden entries (`.git`, `.env`) are refused, so are requests from another
  site, and a write over another version than the one it names (`version.mjs`) is refused.
- **Checking a game's code** is three layers that each block Play: `rules.mjs` (with
  `file:line:col`), the build (`build.mjs`, rolldown), then `tsc` (TypeScript 7). A rule
  belongs in `rules.mjs` when a mistake would otherwise fail later, quietly or far from its
  cause; its message says what to do instead.
- **The meeting point** is `meet.mjs`, run online by `worker.mjs` (a Cloudflare Worker, one
  Durable Object for every room) and on the Mac by `lucarne dev --local-meet`, to try a change
  before it is deployed. Open to anyone, it keeps its limits (rooms per address, codes tried
  per minute, request size, rooms, joins, inbox: the constants at the top of `meet.mjs`) and
  its secrets (128 random bits for a host's key and a guest's name). Deploying is the user's
  call (`npx wrangler deploy`); see `decisions/online.md` for why there is no relay.
- **The store** is `store.mjs`, which reads a folder of items, takes submissions (served by
  `lucarne dev --local-store <folder>`), and builds it into static files for Cloudflare
  (`lucarne store`), as the store's own repo does (`decisions/store.md`), with
  `storeworker.mjs`, its program online that takes submissions into the repo (`storesubmit.mjs`). What an item may be is
  checked in `storeformat.mjs` alone, shared with the editor: no Node in it.

## Checking a web build

The Build page calls `export.mjs`, which writes `build/<folder>.zip` in the game folder. To
check one, unzip it into `$TMPDIR/lucarne-test-build` and start the `web-build` preview config
(port 5175): it serves that folder as itch.io would. Opened from the disk (`file://`), a build
cannot read its files.
