# Testing a game

An AI checks a game the way a player would, without the keyboard or screenshots:

- For a live game, use the person's running `lucarne dev` at `http://localhost:5173/?play`,
  or `http://localhost:5172/?play` when the game is open in the app. Ask before starting a live
  session yourself. Keep those ports reserved for the person's editors.
- Use `?play` alongside the person's editor. It leaves authored game files alone. The server
  can refresh generated files during Play, and each browser profile has its own game saves.
  Change files as the [guide's index](README.md) says.
- Drive the game from the page's JavaScript with `window.lucarne` (below): it steps exactly,
  even with the page hidden. `lucarne.typeErrors()` says what blocks Play.
- Smoothness and feel on the person's display can't be judged from pictures: ask them.

## Driving a game from a script

For an isolated test, serve a disposable copy of the game on port 5174. Use the same
Lucarne version as the game. To test against an engine checkout, run
`npm run dev -- ../my-game-copy --port 5174` from that checkout. Open
`http://localhost:5174/?play&seed=42` in a fresh browser profile. Evaluate the calls below in
the browser's JavaScript console or through browser automation such as Playwright's
`page.evaluate`. Call `lucarne.typeErrors()` if Play fails, and use `lucarne.step()` to check
the actors, sounds, or UI affected by your change.

`?play` at the end of the editor's address opens the game alone, without the editor
(`?play&seed=42` with that seed); Stop opens the editor. In play mode, `window.lucarne` drives it, one update at a time, the same way
every time, even with the page hidden (what an AI uses to test a game). Sounds played during
`step` are not heard (many updates run at once): `step` lists them instead, a loop once, when it
begins to be heard (`lucarne.actors()` gives an actor's `loops`, by name). When the game
fails, `step` stops at that update and rejects with the game's error, a script's too; while
the code has type errors, `step` and `play` reject with them.

```js
await lucarne.step(60, ['right'])   // 60 updates with "right" held, then shows the result
                                    // → { ticks, frozen, actors, sounds: ['jump'], rumbles: [{ strength: 0.8, updates: 12 }], log }:
                                    //    the sounds played, not heard, player 1's rumbles, not felt (on a pad: device 'xbox'),
                                    //    and what log() wrote during these updates
await lucarne.step(60, { 1: ['right'], 2: ['south'] })    // each player's buttons
await lucarne.step(1, { pointers: [{ x: 40, y: 20 }] })    // a finger at (40, 20) on the screen: a tap
                                    // (down: false hovers, as the mouse; a list keeps each pointer's id
                                    //  by its place, so steps that move it drag; device 'touch')
await lucarne.step(1, { buttons: ['east'], device: 'nintendo' })   // what input.device says
await lucarne.step(1, { keys: 'WXQSAZ' })   // an AZERTY keyboard: what input.key() says (south east west north l r)
lucarne.join()                // a player joins, as a guest online would: their number (2 to 8)
lucarne.leave(2)              // player 2 leaves
lucarne.language('sv')        // player 1's device says it reads Swedish, in the next Plays too; ('sv', 2): player 2's
lucarne.players()             // [{ number: 1, id, languages: ['sv-SE', 'en'], camera: { x, y, map }, music: 'forest', loops: ['rain'] }, …]
lucarne.heard(2)              // the sounds player 2 heard during the last steps
lucarne.line({ latency: 80, jitter: 30, loss: 0.1 })   // this window's messages leave late (ms), unevenly, some never: play as a far-away player; null: the real line
lucarne.online()              // { role: 'host' | 'guest' | null, code, guests, bytes, behind, ping, ahead }: bytes per update; on a guest, how late it shows the others and its ping (ms), and how many updates ahead it shows its own player
lucarne.actors()              // [{ actor: 'hero', id: 'k3f9a2x1', map: 'town', x: 267, y: 120, speed: 1.25,
                              //    body: { sprite: 'hero-walk', frame: 2, speed: 1 }, box: { …, tag: 'solid' }, … }]
lucarne.boxes()               // [{ actor: 'slime', id, kind: 'box' | 'area', tag: 'hurt', x, y, width, height }]:
                              //    the physics boxes, then the areas the last update occupied, in the world
lucarne.services()            // { inventory: { coins: 3, items: ['key'], changed: 'signal' }, … }
lucarne.ui()                  // the text on player 1's screen: ['♥ 3', 'Want a sword?']
lucarne.scripts()             // what each script waits on: [{ by: 'service dialogue', waiting: 'press south' }]
lucarne.log()                 // Play's Log: [{ tick: 412, by: 'guard k3f9a2x1', values: ['hit', 3], at: 'actors/guard.ts:24', count: 1 }]
lucarne.saves()               // { slot1: { … } }: lucarne.saves.set(key, value), .remove(key), .clear()
lucarne.seed()                // the seed of this Play
await lucarne.play({ seed })  // the game again from scratch, with that seed (a fresh one without)
lucarne.typeErrors()          // [{ file, line, col, message }] from the last type check ([] without the server)
lucarne.camera()              // { x: 96, y: 0, map: 'town' }
await lucarne.picture()       // the frame at game resolution, as a PNG data URL ({ player: 2 }: theirs)
lucarne.timings()             // milliseconds per update, per drawing, per frame
```

An actor shows its declared values, then its plain fields that have a JSON form (an actor as
`{ actor, id }`, an animation as `{ sprite, frame, speed }` and where it is when it moved, a
box as `{ x, y, width, height, tag }`, a signal as `"signal"`); `wait` in `scripts()` says the
updates left. In play mode, the **Boxes** toggle (the cube, next to Info) draws the boxes over the game: physics boxes
outlined, areas filled, in their tag's color.

## Logging

`log()` writes values from the game's code, to see what it does while it plays:

```ts
import { log } from 'lucarne'

log('hit', this.health)    // texts, numbers, lists, sprites
log(this)                  // an actor, with its values
```

**Log**, in the play bar, opens a panel under the game with a row for each: the update, who
logged, the values, and the line of code, which a click opens. The button counts the new rows
while the panel is closed.

- It works everywhere, `draw()`, `ui()` and `until` conditions included: it never changes the game.
- Values are kept as they are at that moment.
- A line that logs at every update stays one row, with its last values and how many times (×86).
- Each Play starts it empty; it keeps the last 1,000 rows.
- Online, the server runs the game: what its scripts log shows on its machine (`lucarne host`
  prints nothing of it). A guest's own `draw()`, `ui()` and `control()` log on the guest's.
- An exported game logs nothing. `console` is a build error.

`lucarne.log()` gives the same rows to a script, and `lucarne.step()` those of its own updates,
always rows of their own.

If the game has no file in `actors/`, `services/` or `code/` yet, ▶ says so, and
where to write the first actor.

Without the local server, the editor plays the `game.js` it gets from GitHub, with the sprites
as they are in the browser's storage. Code is written with `lucarne dev` (the Code page, or any
other editor); sprites can be changed in either.
