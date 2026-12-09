# Lucarne

A pixel art game engine: an editor to draw, compose, code and play, and the runtime games
import (`runtime/`). The README documents the API, the file formats and the code layout.

## Convention over configuration

Lucarne is an opinionated engine about how a game is set up and run: its scaling, frame
rate, keys, file layout, where actors are found. These have one right behavior, and a game
never configures them. This is a requirement for every change.

- Before adding an option, a parameter, a flag or a setting, find the one right behavior
  and make it the only one. Decide; write why in a comment. If the right choice is unclear,
  ask the user rather than letting each game choose.
- When a setting really belongs to the game (its resolution), it gets one obvious default,
  so that leaving it out is the usual case.
- Files and folders have fixed names and places. The engine finds them; nothing points to
  them.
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
  templates copied into games.

## The code declares, the editor sets

An actor is `actors/<name>.ts` alone: its class, named after its file in PascalCase. Its
header, `Actor.with({ … })`, declares what the editor can set (`number`, `text`, `flag`,
`lines`, `place`, `oneOf`, `link`, a sprite) and its box; its plain fields are its own state,
never shown. A map holds where each placed actor starts, its id and its own values. A value is
the header's default, then the map, then `spawn`'s values: the last set wins
(`runtime/values.ts`). What is drawn belongs to the art: a sprite's boxes are drawn on its
frames, each with a tag (`sprites/<name>.json`, tags named in game.json), and an actor has a
physics box only when its header takes one (`box: sprite('hero').box('solid')`), never by its
name. Other boxes (a blade, where it is hurt) are areas its scripts `occupy` every update.

- Anything the editor sets is data, never written into the code; anything the code declares
  gets its default in the header, never in a file. Nothing becomes editable unless declared.
  A new engine-level fact about actors becomes a field on `Actor` (like `box`, `id`, `map`),
  not a new file or setting.
- A default in the header may not be what the game uses: check the maps, or
  `lucarne.actors()`, before reasoning from it.
- Nothing runs because of its name except `create()`, `draw()` and the game service's `ui()`.
  There is no `update()`: scripts (`function*`, started with `start()`) are the only way to
  run over time. An actor without `draw()` draws nothing.
- Services (`services/<name>.ts`, reached with `use()`) are the only singletons: no module
  state, no invisible "director" actors. Only `services/game.ts` draws (its `draw()` the
  ground, its `ui()` the UI).
- Reuse goes through inheritance (`extends` another actor, `Guard.with({ … })`) and plain
  functions in `code/`. There are no components.
- What only stands there (a table, a tree) is no actor: the map places its sprite, drawn by
  `y` among the actors and solid by its drawn box (README: "Placing sprites on maps"). Write
  an actor only for something with behavior.
- Misuse fails loudly: at build time when possible (`server/rules.mjs`, then `tsc`), otherwise
  at the line that did it, naming the actor or service and what to do instead
  (`runtime/phase.ts`). Game code has no `async`, no `Math.random`, no timers, no DOM.

## Working with AI

Lucarne is developed AI first: an AI must be able to run, play and check everything itself.

- The user keeps `lucarne dev` running on port 5173 for their game, and uses it as a web app
  installed from Safari. Never start a server on 5173 and never stop theirs. If it is not
  running, ask the user.
- Editors don't sync with each other: an editor that is open next to the user's would
  overwrite their sprites and board with an older copy. So never edit a real game's sprites,
  palette or board in the browser (ask the user first if one must change).
- To test the editor itself (tools, interface), run a separate server on a throwaway game
  folder, which `lucarne dev` creates: the `test-editor` preview config, i.e.
  `npm run dev -- "$TMPDIR/lucarne-test-game" --port 5174`. That is why `--port` exists.
- To check a web build (the Build page, `server/export.mjs`), unzip it into
  `$TMPDIR/lucarne-test-build` and start the `web-build` preview config (port 5175).
- Test editor logic with vitest first (`editor.ts` has no DOM). Use the browser only for what
  the interface shows.
- To check a game, play it at `localhost:5173/?play` (`?play&seed=42` with a fixed seed;
  the game's own CLAUDE.md says how). Playing reads the game folder and writes nothing but
  saves, which live in the browser. In play mode, `window.lucarne` drives the game without
  the keyboard or screenshots (README: "Driving a game from a script"):
  `await lucarne.step(n, buttons)` runs n updates with those buttons held (exact, works with
  the page hidden), `lucarne.actors()` lists the actors and their state, `lucarne.boxes()`
  their boxes and the areas they occupied (hits checked without a picture), `lucarne.services()`
  the services', `lucarne.ui()` the text on screen, `lucarne.scripts()` what each script waits
  on, `lucarne.saves()` the saves,
  `lucarne.typeErrors()` what blocks Play, `await lucarne.play({ seed })` a fresh start, and
  `await lucarne.picture()` the frame at game resolution. `lucarne.join()` adds a player, and
  `step(n, { 2: ['right'] })` holds their buttons: coop is tested without a network.
  `step(1, { pointers: [{ x, y }] })` is a finger on the screen (game pixels), and `device`
  sets `input.device`: touch controls are tested without a touch screen.
- To test playing online between two pages, the Browser pane cannot (its WebRTC never
  connects): drive two headless Chrome processes, one page each (a hidden page gets no
  frames), with `--allow-loopback-in-peer-connection` and
  `--disable-features=WebRtcHideLocalIpsWithMdns` (otherwise macOS asks for local network
  access), through the DevTools protocol. Pages meet through the real meeting point online
  (`https://lucarne-meet.lucarne.workers.dev`, shared with every player: open a few rooms,
  never many). To try a change to `server/meet.mjs` or `server/worker.mjs` before it is
  deployed, start the test editor with `--local-meet`. Deploying (`npx wrangler deploy`) is
  the user's call.
- A game folder type-checks on its own: `lucarne dev` writes `tsconfig.json` and
  `lucarne.d.ts` there. After changing what `runtime/index.ts` exports, run `npm run dts`
  (a test fails while `runtime/lucarne.d.ts` is out of date).
- The browser pane only follows `.claude/launch.json` of the session's working folder: from
  a game's folder, start the test editor with Bash, in the background.
