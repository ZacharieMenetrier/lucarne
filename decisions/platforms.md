# Platforms

- **Pure 2D** (2026-11-17). An early 2.5D plan (three.js) was dropped for good: never bring it
  back or refer to it.
  **Why:** 2.5D was complex and unconvincing; pure 2D is much simpler.
- **The engine and each game are separate repos.** A game folder never lives inside the engine.
- **The local server builds, the browser plays.** Without `lucarne dev`, the editor never
  compiles game code: it plays the committed `game.js`, and still reads sprites and maps live,
  so they can be drawn and tried there. It works from the browser's storage, synced through
  GitHub.
- **Text imports live in `code/`.** Import a `.txt` document by relative path to get its text.
  Edits rebuild the game through the same watcher as TypeScript. The game decides what its
  writing means and how it is shown.
- **Shared on npm as `lucarne2d`** (2026-12-09): `npx lucarne2d dev my-game`; the command
  stays `lucarne`. `lucarne` on npm is an unrelated tool. The release workflow publishes it
  (below; `prepublishOnly` runs `npm run dts`). Never write `npx lucarne` in docs; keep
  `files` and `engines` in package.json right for publishing.
  **Why:** people who code get the engine with nothing more than Node.
- **An app for everyone else** (2026-12-11): `app/` is an Electron shell around this very
  engine, built for Mac (Apple Silicon), Windows and Linux. It opens on a hub (the games of
  `~/Documents/Lucarne Games`, and those opened elsewhere), then the editor of one game at a
  time, on the fixed port 5172 (saves are per origin; not 5173, so it runs next to `lucarne
  dev`). Not `~/Documents/Lucarne`: a Mac's disk does not tell it from a clone of this repo
  at `~/Documents/lucarne`.
  `server/start.mjs` is the one start function of both. The app and the engine are one
  release: updating swaps the whole app (the old one goes to the Trash).
  **Why:** the simplest that works. The engine is small next to Electron, so shipping both
  every release costs downloads, not complexity.
  **Rejected:** a shell that downloads engines on its own (engine packs per platform, a
  contract between shell and engine, a hub inside the engine, a fallback): a whole layer for
  smaller downloads. Apple signing: unsigned apps are fine for this audience; the Mac app is
  signed ad hoc only (without any signature, Apple Silicon calls it damaged), so macOS asks
  once to open it anyway (Privacy & Security).
  **Open:** several engines side by side, as Unity Hub does, if games start breaking across
  versions: a game would remember the engine that last saved it (in `game.json`), upgrade
  only when asked, and never open in an older engine.
- **One release, from a version bump** (2026-12-11): `npm run release` bumps the version and
  commits it; once pushed, `.github/workflows/release.yml` sees a version with no GitHub Release yet, tests,
  builds the three apps under fixed names (so the landing page's `releases/latest/download/…`
  links never change), makes the release, publishes to npm (trusted publishing, no token) and
  deploys the site. The online editor is therefore always the released one.
- **An Android app with nothing to install** (2026-12-18): the Build page's Android tab
  builds an app that is a WebView
  playing the web build (`android/`), compiled once and committed as `server/android-player.apk`
  (and `.aab`); `server/android.mjs` copies it for each game, writes the game's files, id, name,
  version and icon into it, and signs it, all in Node.
  **Why:** the people who make games here do not have Android Studio. A WebView is the browser
  the web build already plays in, so there is no second player to keep working.
  **The key** of each game is in the person's own folder (`~/.lucarne/android/`), not the game's:
  committed, anyone who reads the repo could sign as the game. The cost is a file to copy to
  another computer. **The icon** is the sprite named `icon`: a fixed name, drawn in the editor.
  **Rejected:** Capacitor or a Gradle project written into the game (several GB of tools for
  everyone who builds); a Trusted Web Activity (a site to host, nothing offline); always
  making both, as a build takes half a second and each platform has its own output and sharing steps.
- **Google Play's format comes with the app** (2026-12-20): the store takes new apps only as
  bundles (AAB), so an Android build makes `build/<folder>.aab` next to the `.apk`, with the same
  files, version and key, written in Node too (`server/aab.mjs`).
  **Why:** one tab for Android: which of the two files to use is a question of where it goes, not
  of what to build. Google signs what players install with its own key, so the game's key only
  signs uploads there, and a lost one can be replaced.
  **Rejected:** a Google Play tab (two platforms that are one, built twice for one version);
  bundletool to make the file (Java for everyone who builds; it is used to check ours).
- **A Windows app with nothing to install** (2026-12-21): the Build page's third tab, Windows,
  makes `build/<folder>.exe`, one file. The player (`windows/`, Rust with `wry`) is a window
  holding a WebView2 that plays the web build, compiled once by `npm run windows` and committed
  as `server/windows-player.exe`; `server/windows.mjs` copies it for each game and puts the web
  build after its end, its name and its icon into it, in Node. The page is served from memory
  at an https origin, as on Android, so saves and online play work as in a browser; its saves are
  in `%LOCALAPPDATA%\<id>`, the id the Android app has.
  **Why:** Windows 11 and most Windows 10 PCs already have WebView2, so the game can ship as
  one small file. The player links its C runtime statically to avoid a separate redistributable.
  The people who make games here have no Rust, and the same web build plays everywhere.
  **The files after the end** rather than in a resource: Windows runs a program and
  ignores what follows it, so nothing has to be rewritten but the bytes appended. **The icon**
  is drawn over the player's in place: each size of it is an uncompressed picture, so a game's
  fits exactly where Lucarne's was, with no resource table to rebuild. **The window** is the
  game's screen at the largest whole number of pixels per game pixel that leaves room around it,
  not a size to set.
  **Not signed:** SmartScreen asks once (More info, Run anyway), as the Mac app asks. A
  certificate is bought each year and would belong to the person, not the engine.
  **Rejected:** Electron (a 100 MB folder per game, for the browser Windows already has); a
  shortcut opening Edge with `--app` (no icon of its own, no offline files, Edge's window
  and keys); Tauri's bundler (Rust and its tools for everyone who builds).
- **A Linux app that brings its browser** (2026-12-23): the Build page's Linux tab makes
  `build/<folder>.sh`, one file: a script, Electron, and the web build after them, packed as in the
  `.exe` (`server/packed.mjs`). Opened the first time, it unpacks Electron into the person's own
  folder, where games of one version share it, and starts it on itself. The first build
  downloads Electron (120 MB) from its releases and checks it against the checksum in
  `server/linux.mjs`; it is kept for the next ones. Same page, same origin and same id as on Windows.
  **Why:** games are wanted on a Steam Deck, and the `.exe` does not open there: Proton has no
  WebView2. No Linux has a browser that every other has, so the game brings one. Electron is
  the one the desktop app already uses, and it is the only choice that builds from any system with
  Node alone. It is downloaded because it is over GitHub's limit for a file, and too large to
  give everyone who installs the engine for the few who build for Linux.
  **A script** because Linux runs it with nothing installed, and the file managers and Steam
  take a `.sh` for a program. The player is unpacked once, not at each start.
  **Rejected:** `wry` as on Windows (it needs WebKitGTK, which the player would have to install,
  a different version on each Linux, and a Linux to compile on); an AppImage (a squashfs and a
  second program to download, to get the same single file); a zip or a `.tar.gz` (a folder to
  unpack by hand for each game, and a zip made on Windows does not say which file is a program);
  WebView2 installed in Proton (by hand, for each game, and reported not to work).
- **A Mac app with nothing to install** (2026-12-27): the Build page's Mac tab makes
  `build/<folder>.app.zip`, which a Mac opens into `<folder>.app`. The player (`mac/`, Swift) is a
  window holding the WebKit that comes with macOS, for Apple Silicon and Intel, compiled once by
  `npm run mac` and committed as `server/mac-player.zip`; `server/mac.mjs` writes the web
  build, the name, the icon and the signature into it, in Node, from any system. Same page and same
  packed files as on Windows. Its origin is `lucarne://game`, as WebKit keeps https for itself, and takes
  the app's own scheme for as secure. Its id has "-" where the others have "_", which a Mac's ids do not take.
  **Why:** as on Windows, the system has a browser, so the game ships as a small file. macOS 13.3 is the
  first whose WebKit runs what Vite writes.
  **The signature:** a Mac runs no program without one, and calls damaged an app that differs from
  its own. It is ad hoc: hashes, no certificate. The player is signed by Apple's codesign when it is
  compiled, and a build writes the game's hashes and id over the player's, as long, so nothing
  of a program's format has to be rebuilt.
  **The icon** fills Apple's rounded tile, on black: macOS 26 and later put any other shape on a gray tile.
  **Full screen** is the Mac's own (the green button, ⌃⌘F), not F11 or Alt+Enter, which are not a Mac's keys.
  **Not notarized:** macOS asks once (Privacy & Security, Open Anyway), as for the desktop app. An
  Apple account is paid each year and would belong to the person, not the engine.
  **Rejected:** Electron as on Linux (a 100 MB download for the browser the Mac already has); `wry` as on
  Windows (Rust and a layer over the same WebKit, for a window that is a page of Swift); a disk
  image (made only on a Mac, and one more thing to open); an app per processor (a question
  the player cannot answer, to save 100 KB).
- **The site is a landing page** (2026-12-11): `site/` at the root of GitHub Pages, the editor
  online under `/editor/`. Between releases, a push to main that changes `site/` deploys the
  page alone (`.github/workflows/site.yml`), around the editor built from the latest release's
  tag: the page is not engine code, and a release only for a page would publish an identical
  npm package. **Rejected:** deploying main's editor with it, which would put unreleased
  engine changes online.
- **A game links to the engine's source, it gets no copy** (2026-12-12): the
  generated `lucarne/AGENTS.md` names the tagged release source. When running unreleased
  code, the local engine checkout is the source to consult.
  **Why:** an AI that can read the engine understands it exactly; a link costs nothing to keep
  in sync and adds nothing to a game's history. The guide stays the way in: a question only
  the source answers is a page the guide is missing.
  **Rejected:** putting the game inside the engine (Unreal's native projects) or giving each
  game an editable copy (shadcn, Unity's embedded packages): the AI would patch the engine
  instead of writing the game, and each game would keep its own fork.
  **Open:** a local, read-only copy in `lucarne/source/`, written at each start and not
  committed, if AIs are seen needing the source often or offline.
- **A person and an AI work on one game at once** (2026-12-13): the person draws in the editor
  while the AI writes any file, the art and maps included, and plays the game at `?play`.
  Three rules hold it: the editor saves each edit at once, and every write replaces only the
  version it read (a file changed on disk wins, and the change refused stays in undo, said by
  name). `?play` leaves authored files alone, and the guide tells an AI to read the current
  file before applying a change. Use edit tools that check freshness or a script that reads
  and writes within the same operation.
  **Why:** with autosave, the editor holds an unsaved edit for 0.4 s at most: the risk is not
  the editor, but an AI writing back a copy it read minutes before. Only the AI knows what it
  read, so only how it writes can prevent that.
  **Rejected:** merging both sides of a file (board.json by sprite, maps by cell and actor
  id): it only helps the editor's 0.4 s, and needs undo by changes rather than snapshots. A
  lock the AI takes: one more thing to forget, and the person waits. "Change the art only in
  the editor": the AI could not help with maps, the whole point. Playing the last build that
  type-checked while the code has errors: an AI would test its change on the code before it.
- **Everything in English**: code, comments, docs, UI text, tests, commits.
  **Why:** the engine is open source, for everyone.
