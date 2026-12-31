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
- **`gametypes.mjs` writes into each game.** It refreshes `tsconfig.json`, `lucarne/lucarne.d.ts`,
  `lucarne/shaders/` and `lucarne/render.ts` at startup and on type checks. Startup also refreshes
  `lucarne/docs/` and `lucarne/AGENTS.md`. The first guide seeds the root `AGENTS.md` and its
  `CLAUDE.md` import. The game owns both root files.
- **The file server is reachable from this computer only**, and guards it: paths stay inside
  the game folder, hidden entries (`.git`, `.env`) are refused, so are requests from another
  site, and a write over another version than the one it names (`version.mjs`) is refused.
- **Checking a game's code** is three layers that each block Play: `rules.mjs` (with
  `file:line:col`), the build (`build.mjs`, rolldown), then `tsc` (TypeScript 7). A rule
  belongs in `rules.mjs` when a mistake would otherwise fail later, quietly or far from its
  cause; its message says what to do instead.
- **Plugins** are `plugins.mjs`: folders of web pages in `~/.lucarne/plugins/`, never the game's.
  Their pages are sandboxed and must stay so (`decisions/plugins.md`). A test or a preview gives
  `start` a `pluginsDir` of its own.
- **The meeting point** is `meet.mjs`, run online by `worker.mjs` (a Cloudflare Worker, one
  Durable Object for every room) and locally by `lucarne dev --local-meet`, to try a change
  before it is deployed. Open to anyone, it keeps its limits (rooms per address, codes tried
  per minute, request size, rooms, joins, inbox: the constants at the top of `meet.mjs`) and
  its secrets (128 random bits for a host's key and a guest's name). Deploying is the user's
  call (`npx wrangler deploy`); see `decisions/online.md` for why there is no relay.
- **`lucarne host`** is `host.mjs`: the game's page (`?play&host`) in the computer's own Chrome,
  Edge or Chromium, without a window, served by `start.mjs`; the page tells the command its code
  and its players (`/__lucarne/hosting`), and that it is alive; the command keeps the server's
  key (`~/.lucarne/host/<game>/key`), which gives it the same code at every run (`meet.mjs`): once a room was open, the
  command starts the game again whenever it stops. The engine has one way to run a game, a
  browser page, and a server is one more (`decisions/online.md`).
- **The store** is `store.mjs`. It serves a local store with `lucarne dev --local-store <folder>`
  and builds static files for Cloudflare with `lucarne store`. The online worker is
  `storeworker.mjs`, and `storesubmit.mjs` commits submissions to the store repo.
  `storeformat.mjs` validates items and is shared with the editor. See `decisions/store.md`.

## Checking a web build

The Build page calls `export.mjs`, which writes `build/<folder>.zip` in the game folder. Unzip
it and run `npm run preview:web-build -- "path/to/export"` from the engine checkout. It serves
the extracted folder on port 5175 over HTTP, as itch.io would. The `web-build` launch entry
uses `lucarne-test-build` in the system's temporary directory.

## Checking an Android app

From the **Android** tab, the Build page writes `build/<folder>.apk` and `.aab` (`android.mjs`),
from `android-player.apk` and `.aab`: compiled from `android/` by `npm run android` (Android
Studio needed) and committed, so commit them with it. With Android's build tools, `apksigner verify -v` and `aapt2 dump badging` read an app
as a phone does; `adb install -r` puts it on one. A build signs with a key in `~/.lucarne/android/`,
made when missing: never delete one that is not a test game's, its game could not be updated.

Google's [bundletool](https://github.com/google/bundletool) reads an `.aab` as Google Play does
(Unity's Android support has a copy): `validate --bundle=…`, then `build-apks` and
`install-apks` put on a phone what the store would. `jarsigner -verify` checks its signature.

## Checking a Windows app

From the **Windows** tab, the Build page writes `build/<folder>.exe` (`windows.mjs`), from
`windows-player.exe`: compiled from `windows/` by `npm run windows` (Rust and the Visual Studio
C++ build tools needed) and committed, so commit both together. The exe runs on Windows only:
open it there, and close it when done. The player alone says it holds no game.

## Checking a Mac app

From the **Mac** tab, the Build page writes `build/<folder>.app.zip` (`mac.mjs`), from
`mac-player.zip`: compiled from `mac/` by `npm run mac` (a Mac with Xcode or its Command Line Tools
needed) and committed, so commit both together. `codesign --verify --strict` on the unpacked app
says what a Mac thinks of its signature, and `tests/mac.test.mjs` runs it. `spctl` rejects it, as it does
any app Apple has not notarized. An app built on the Mac opens at once; to see what a player
sees, download it with a browser.

## Checking a Linux app

From the **Linux** tab, the Build page writes `build/<folder>.sh` (`linux.mjs`): a script, Electron
with `linux-player.mjs` in it, then the game. Electron is downloaded once into `~/.lucarne/linux/`;
its version and checksum are in `linux.mjs`. On a Linux, `tests/linux.test.mjs` runs the script
with a stand-in for Electron. The game itself is checked on a Linux or a Steam Deck. The player
runs in any Electron, whatever the system: give `electron` a folder with `linux-player.mjs`,
`packed.mjs` and a `package.json` whose `main` is the first and `type` is `module`, and the `.sh`'s
path in `LUCARNE_GAME`.
