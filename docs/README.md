# Lucarne: the guide

Lucarne is a pixel art game engine: an editor to draw, compose, code and play, and the runtime a
game imports (`import … from 'lucarne'`). This guide is for whoever makes a game, a person or
an AI. In a game folder it is `lucarne/docs/`, next to `lucarne/lucarne.d.ts`, the types of
everything a game imports, each documented: both are written by `lucarne dev` for the engine
the game runs on, so they never disagree with it. Never edit `lucarne/`.

## How a game works

- A game is **actors**, the things in the world (`actors/<name>.ts`), and **services**, its
  singletons (`services/<name>.ts`, reached with `use()`). Each file's default export is a
  class named after the file in PascalCase (`big-slime.ts`: `BigSlime`).
- An actor's header, `Actor.with({ … })`, declares what the editor can set (`number`, `string`,
  `text`, `flag`, `place`, `oneOf`, `link`, a sprite) and its box. Its plain fields are its own
  state, never shown. A value is the header's default, then the map's, then `spawn`'s: the last
  set wins. So a default in the header may not be what the game uses: check the maps, or
  `lucarne.actors()`, before reasoning from it.
- Nothing runs because of its name but `create()`, `draw()`, the game service's `ui()` and
  `render.ts`'s `render()`; and, in the editor only, an actor's `preview()` and `gizmos()`. Give
  every actor a `preview()`, or it shows there as a dashed frame: `preview() { this.draw() }` when
  `draw()` needs nothing `create()` sets.
  There is no `update()`: what runs over time is a script, a `function*` started with
  `this.start()`, which yields what it waits for (`wait()`, `press('south')`, `until(…)`).
- An actor draws only itself; only `services/game.ts` draws the ground (`draw()`) and the UI
  (`ui()`). The engine has no dialogue box, menu or HUD: they are the game's own code.
- `draw()` says how a thing looks: a color, or a shader (`shaders/<name>.glsl`) wherever a
  color goes. Where things go and how they combine is the pipeline, the engine's
  `lucarne/render.ts` until the game copies it to `render.ts` and owns it. The engine draws
  the art as saved: shadows and effects are the game's.
- What only stands there (a table, a tree) is no actor: the map places its sprite, solid by
  its drawn boxes. Write an actor only for something with behavior.
- Whoever moves does the checking: the hero finds the coins it touches and calls
  `coin.collect()`; coins have no script.
- Boxes are drawn on the art, each with a tag. An actor has a physics box only when its header
  gives one (`box: sprite('hero').box('solid')`); other areas (a blade, where it is hurt) are
  occupied by its scripts every update.
- Actors come from the maps or from `spawn(Hero, { x, y })`, never `new`. Reuse goes through
  `extends` and plain functions in `code/`; there are no components and no module state.
- Prefer `texts.json` for the words a player reads, even in a game with one language, over strings
  in the code or on a map: they are written in one place, and translated there. Add the text first,
  then draw it by its name:
  `screen.viewer.text('new-game')`. An actor's header points to one: `says: text('guard-halt')`
  ([Texts](texts.md)).
- `log()` shows values in Play's Log and to `lucarne.step()` ([Logging](testing.md#logging)).
- Game code has no `async`, no `Math.random` (`random()` is seeded), no timers and no DOM.
  Misuse fails loudly: at build time when it can, otherwise at the line that did it, saying
  what to do instead.
- The editor writes the art, maps, songs and sounds (`sprites/`, `tiles/`, `maps/`, `fonts/`,
  `songs/`, `sounds/`, `instruments/`, `palette.json`, `board.json`, `texts.json`), and saves each edit at
  once. Any file may be changed while it is open, by an AI too: the editor shows the change.
  Write over what is on disk now, never over an older copy: change a file with an edit tool
  that refuses a file changed since it was read, or with a script that reads and writes it at
  once, never by writing back what was read earlier (the person's work since would be lost).
  `game.js` is built from the code: commit it, never edit it.

A game is checked as it is played: `lucarne dev` type-checks the code after each save (a type
error blocks Play, `lucarne.typeErrors()` lists them), and `http://localhost:5173/?play` with
`window.lucarne` steps it exactly ([Testing a game](testing.md)).

## Topics

| File | What it covers |
| --- | --- |
| [game.md](game.md) | Playing, a first actor and service, `game.json`'s screen, restarting, saves, randomness |
| [folder.md](folder.md) | Every file of a game folder, and how the code is checked |
| [actors.md](actors.md) | Actors, construction order, preview and gizmos in the editor, header declarations, places and links |
| [scripts.md](scripts.md) | Scripts and their waits, exact timing, freezing, what may run where |
| [services.md](services.md) | Services, text and fonts, the UI |
| [texts.md](texts.md) | Everything the game says, in each of its languages (`texts.json`), the Texts page |
| [plugins.md](plugins.md) | Tools with a page of their own in the editor: adding one, pinning its tab, making one |
| [drawing.md](drawing.md) | Sprites, animations, points, shaders on what is drawn, shadows, the camera |
| [rendering.md](rendering.md) | How a frame reaches the screen: the pipeline, shaders, a game's own `render.ts` (targets, passes, the camera, palette shadows) |
| [maps.md](maps.md) | Maps, changing tiles, adding and removing maps, layers, animated tiles, autotiles, and their files |
| [world.md](world.md) | The World page, placing actors and sprites on maps, ids |
| [boxes.md](boxes.md) | Boxes and tags, walls and the collision matrix, hits and hurts |
| [input.md](input.md) | Buttons, devices, pointers and touch, rumble |
| [players.md](players.md) | Players, each one's screen, playing online |
| [online.md](online.md) | Making a game play online, step by step: where actors live, `ask()`, the game's own screens, a server that is always up, trying it on a bad line, what to do when something is off |
| [music.md](music.md) | The Music page, songs, instruments, playing music |
| [sounds.md](sounds.md) | The Sounds page, sound effects, volume |
| [testing.md](testing.md) | Playing and checking a game from a script (`window.lucarne`), `log()` |
| [editor.md](editor.md) | Running the editor, the editor online, its pages, controls, the Code page |
| [sharing.md](sharing.md) | The web build (itch.io), the Android app (Google Play), the Windows, Mac and Linux apps (a Steam Deck), syncing with GitHub |
