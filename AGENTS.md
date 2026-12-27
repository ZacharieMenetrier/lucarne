# Lucarne

A pixel art game engine: an editor to draw, compose, code and play (`editor/`, served by
`lucarne dev`: `bin/`, `server/`), and the runtime games import (`runtime/`). Games live in
their own folders and repos, never in this one. `app/` is the desktop app (Electron around
this engine), `site/` the landing page; both are released by one workflow
(`decisions/platforms.md`), and the page alone between releases. `android/` is the player inside every game's Android app, `windows/` the one inside its Windows app, `mac/` the one inside its Mac app, `server/linux-player.mjs` the one inside its Linux app.

- `docs/`: the [game guide](docs/README.md). `lucarne dev` copies it into each game folder so
  it describes the engine the game runs on.
- `decisions/`: why the engine is the way it is, and what was rejected. Read the area's file
  before proposing a change to how something works.
- Read the relevant area instructions before changing code, even when your tool starts here:
  [runtime/AGENTS.md](runtime/AGENTS.md), [editor/AGENTS.md](editor/AGENTS.md),
  [server/AGENTS.md](server/AGENTS.md) (also `bin/` and `app/`), or [tests/AGENTS.md](tests/AGENTS.md).

```bash
npm test            # ~5 s, every test; run it and the type check after every change
npm run typecheck   # ~1 s
npm run dts         # after changing what runtime/index.ts exports (a test fails until then)
npm run bench       # what the engine and the editor cost at the size of a large game
npm run icons       # after changing the logo: scripts/icons.mjs draws every icon and favicon
npm run og          # after changing the landing page's title: draws site/og.png
npm run android     # after changing android/: compiles the player every game's .apk and .aab are made from
npm run windows     # after changing windows/: compiles the player every game's .exe is made from (Rust)
npm run mac         # after changing mac/: compiles the player every game's Mac app is made from (a Mac)
npm run app         # the desktop app from this checkout (installs Electron in app/ only)
npm run release     # bumps the version and commits it: pushing it releases (release.yml)
```

## Convention over configuration

Lucarne is an opinionated engine about how a game is set up and run: its scaling, frame
rate, keys, file layout, where actors are found. These have one right behavior, and a game
never configures them. This is a requirement for every change.

- Before adding an option, a parameter, a flag or a setting, find the one right behavior
  and make it the only one. Decide; write why in a comment. If the right choice is unclear,
  ask the user rather than letting each game choose.
- When a setting really belongs to the game (its resolution), it gets one obvious default,
  so that leaving it out is the usual case.
- Files and folders have fixed names and places (`server/layout.mjs`). The engine finds them;
  nothing points to them.
- When you notice an existing option that a convention could replace, propose removing it.

## The engine gives building blocks, the game writes itself

Conventions are for setup, not for what a game does. What a game does and how it looks is
its own code: its dialogue, menus, HUD and rules. Every game wants these differently, so the
engine never ships a ready-made version of them, with or without options, and offers no
presets to copy. It provides what a game cannot write itself, or what only works one way:
the loop, time, input, drawing, the store, waiting.

- Before adding something to the engine, ask whether a game could write it in its own code.
  If it could, and two games would want it differently, it is not the engine's.
- Engine code or game code, nothing in between: no defaults meant to be overridden, no
  templates copied into games. One exception: the drawing pipeline and its base shaders,
  readable in `lucarne/` and replaced by a game's file of the same name (`decisions/drawing.md`).
- Simple means minimal: the fewest controls, marks and settings, in the editor as in the API;
  never guides or safeguards that a beginner did not ask for.

## The code declares, the editor sets

The [game guide](docs/README.md) says how a game is written. On the engine's side:

- Anything the editor sets is data, never written into the code; anything the code declares
  gets its default in the header, never in a file. Nothing becomes editable unless declared
  (`runtime/values.ts`). A new engine-level fact about actors becomes a field on `Actor` (like
  `box`, `id`, `map`), not a new file or setting.
- What is drawn belongs to the art: a sprite's boxes are drawn on its frames, each with a tag
  (tags named in game.json); an actor has a physics box only when its header takes one, never
  because of its name.
- Misuse fails loudly: at build time when possible (`server/rules.mjs`, then `tsc`), otherwise
  at the line that did it, naming the actor or service and what to do instead
  (`runtime/phase.ts`).

## Working here

- The user keeps `lucarne dev` running on port 5173 for their game, as a web app installed
  from Safari. Never start a server on 5173 and never stop theirs; if it is not running, ask.
  The desktop app uses 5172: never start it while the user has it open.
- Editors don't sync with each other: an editor open next to the user's would overwrite their
  sprites and board with an older copy. Never edit a real game's sprites, palette or board in
  the browser (ask first if one must change).
- To check a game, follow [the testing guide](docs/testing.md). To test this engine checkout,
  `npm run preview:test-editor` runs a disposable game at `http://localhost:5174`.
  `npm run preview:web-build` serves a web export on port 5175 and `npm run preview:site`
  serves the built site on port 5176. Open the reported address in a browser.
- `npm run smoke:browser` checks a game and local multiplayer in Chromium. The
  [online-test skill](.agents/skills/online-test/SKILL.md) explains how to run it.
- Deploying the meeting point (`npx wrangler deploy`) and releasing (`npm run release`, which
  publishes to npm) are the user's; never bump the version otherwise.
- Everything in English: code, comments, docs, UI text, tests, commits.

## Docs stay true

A change that changes what a game or a person sees updates its page of `docs/` (and the
documentation comment in `runtime/`, which becomes `lucarne.d.ts`) in the same change; a new
decision goes to `decisions/`. Explain a part of the engine once, where it lives: the guide
says what a game sees, a file's header comment how it works inside, a folder's `AGENTS.md`
only what neither can. `tests/docs.test.mjs` checks every link and every path the docs name.

## Agent setup

Project instructions live in `AGENTS.md`. Each adjacent `CLAUDE.md` imports that file for
Claude Code. Reusable procedures live in `.agents/skills/`, with discovery wrappers in
`.claude/skills/`. Keep shared workflows usable from a terminal and a browser.
