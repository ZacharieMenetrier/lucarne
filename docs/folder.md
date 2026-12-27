# The game folder

## Game files

```
my-game/
  game.json          { "columns": 20, "rows": 11, "tileSize": 16,    // every one optional
                       "tags": ["solid", "water"], "collide": [[0, 0], [0, 1]] }   // boxes.md
  palette.json       { "colors": ["#1a1c2c", …], "shadows": { "#ffd4a3": "#ffaa5e", … } }
  board.json         where each sprite and each group's frame sits on the editor's board, and its color
  texts.json         every text the game shows, in each of its languages (texts.md)
  sprites/hero.png   sheet: the animation frames side by side, left to right
  sprites/hero.json  { "version": 1, "frameWidth": 16, "frameHeight": 16,
                       "frames": [{ "duration": 100 }],  // each may list its points and its boxes
                       "origin": { "x": 8, "y": 15 },    // a pixel; its top left if left out
                       "place": true }   // optional: placed on maps by itself (world.md)
  sprites/farm/cow.png   the same, in the group "farm": still sprite('cow'). One folder deep, in
                     sprites/, tiles/, fonts/, maps/, songs/ and sounds/ only; a name is used once,
                     whatever the group (editor.md)
  sprites/hero.license.txt   its license, when it has one (from the Community page); every kind of file here can have one
  tiles/outdoor.png  a tileset: whole tiles of the tile size, any number of columns and rows
  tiles/outdoor.json its format and frames (an autotile), the boxes of its tiles, its tiles on
                     a layer of their own and its animations, only when it has some (maps.md)
  maps/town.json     a map: its place in the world, its tiles, and the actors and sprites placed
                     on it (maps.md, world.md)
  fonts/name.png     a font: its characters in white, 16 to a row, in a fixed order (services.md)
  fonts/name.json    { "characters": "ąćę…" }: the characters it has after those, only when it has
                     some, in the order of their cells
  fonts/name.license.txt   the font's license, when it has one
  instruments/lute.wav   an instrument of the game's own, or a sample for its sounds (16 kHz, 16-bit)
  instruments/lute.json  { "note": "C4", "volume": 4 }: the note it was recorded at (none: a
                         drum) and its volume in dB, each only when it has one; "loop": 0, when
                         all of it repeats, from that second
  instruments/snare.json { "volume": 6 } alone, with no .wav: the engine's snare's volume in this game
  songs/town.json    a song: its tempo, its time and its instruments' notes (music.md)
  sounds/jump.json   a sound effect: its samples, how they are drawn, its settings (sounds.md)
  actors/hero.ts     an actor: default export extends Actor; the name is the file's (actors.md)
  actors/enemies/slime.ts   the same, in folders of any depth: still the actor slime. services/ too
  services/menus.ts  a service: default export extends Service; the name is the file's (services.md)
  services/game.ts   the game service (optional): its draw() is the ground, its ui() the one UI render
  code/**/*.ts       plain helpers (functions, scripts, constants): nothing here is special
  code/**/*.txt      plain text, imported as a string (import story from './story.txt')
                     from a relative path into code/. The game parses it as it likes.
  shaders/smoke.glsl a shader: one function, `vec4 draw(vec2 at)`, its values as uniforms
                     (rendering.md), in folders of any depth too; one named sprite.glsl (fill,
                     text) replaces the engine's
  render.ts          the game's own pipeline (optional): a copy of lucarne/render.ts it owns,
                     drawing in place of the engine's (rendering.md)
  game.js            built from actors/, services/, code/ and render.ts by `lucarne dev`: commit it, never edit it
  tsconfig.json      written by `lucarne dev`, never edited: how the code is type-checked
  AGENTS.md          the game's own instructions, seeded with a link to the engine guide
  CLAUDE.md          a one-line import of AGENTS.md for Claude Code
  lucarne/           written by `lucarne dev`, never edited: what the engine gives the game
    AGENTS.md          the engine's instructions, version and guide index
    lucarne.d.ts       the types of what the game imports, each documented
    text.d.ts          what importing a code/ .txt file gives: its text
    docs/              this guide, for the engine the game runs on
    shaders/           the engine's shaders, to read: lucarne.glsl (what every shader starts
                       with), sprite.glsl, fill.glsl, text.glsl
    render.ts          the engine's pipeline, to read, and to copy to render.ts to own it
```
In actors/ and services/, the class is named after its file in PascalCase (`hero.ts` gives
`Hero`, `big-slime.ts` gives `BigSlime`), and a file name starts with a letter: the build
refuses anything else (see [Checking the code](#checking-the-code)). Both hold any folders, only
to sort: the name never has them in it, so moving a file changes no map, and two actors (or two
services) cannot have the same name in two folders. Every `.ts` in them is an actor or a service:
a helper goes in `code/`. Lucarne refreshes
`tsconfig.json` and `lucarne/` at startup so they match the running engine. Commit them and the
two root instruction files so a fresh clone already has the guide and the types. Lucarne
seeds the root files with the first guide and preserves any files already there. Put
game-specific notes in the root `AGENTS.md`.

Every change is saved automatically, about 0.4 s after the last stroke.

## Checking the code

`lucarne dev` builds `game.js` whenever a file of `actors/`, `services/` or `code/`, or
`render.ts`, changes,
and again just before playing, then checks it, in three layers that each block:

1. **The rules** (the engine's `server/rules.mjs`), with `file:line:col`: no `async`, `await` or
   `for await`; no `console` (`log()` instead, [Logging](testing.md#logging)), `Math.random`, `Date`, `performance`, `setTimeout`, `setInterval`,
   `requestAnimationFrame`, `queueMicrotask`, `Promise`, `fetch`, `XMLHttpRequest`,
   `WebSocket`, `window`, `document`, `globalThis`, `localStorage`, `sessionStorage` or
   `indexedDB` (unless the file declares its own); no endless loop (`for (;;)`, `while
   (true)`) whose body never yields, breaks out, returns or throws; services in
   `services/`, actors in `actors/`, each its default export; classes named after their files;
   `render.ts`, when there is one, exporting `function render(frame: Frame)`.
2. **The build** itself (imports that resolve, syntax).
3. **`tsc`**, TypeScript 7, against `lucarne/lucarne.d.ts` and the game's `tsconfig.json` (no DOM: a
   game cannot reach the browser). A type error builds, but blocks Play: ▶ and ⌘↵ show the
   errors instead, and so do `?play`, `lucarne.play()` and `lucarne.step()`.

The shaders (`shaders/`) are checked with them, and a mistake blocks Play the same way, listed
with the type errors (`lucarne.typeErrors()` too) at its file's line: `lucarne dev` reads each
file whenever one changes (its values, their defaults, `draw`), and Play compiles them with the
browser's WebGL2 before the game starts.

Errors show in the editor (the Code page's panel, the play screen) and in the terminal. Without
the local server, the editor plays the committed `game.js` and checks its types not, only its
shaders: a game with type errors never plays with `lucarne dev`, so it is never committed that way.
