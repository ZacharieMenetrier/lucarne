# Testing a game

An AI checks a game the way a player would, without the keyboard or screenshots:

- Play it at `http://localhost:5173/?play` (`?play&seed=42` for a fixed seed), served by the
  `lucarne dev` the person keeps running, or at `http://localhost:5172/?play` when the game is
  open in the app. Never start another server on those ports, never stop theirs; if neither
  is running, ask.
- `?play` only plays: it writes no file, so it stays open next to the person's editor, and
  `lucarne.play()` plays the files as they are now. Never open the editor without `?play`:
  the person's is the one editing. Change files as the [guide's index](README.md) says.
- Drive the game from the page's JavaScript with `window.lucarne` (below): it steps exactly,
  even with the page hidden. `lucarne.typeErrors()` says what blocks Play.
- Smoothness and feel on the person's display can't be judged from pictures: ask them.

## Driving a game from a script

`?play` at the end of the editor's address opens the game alone, without the editor
(`?play&seed=42` with that seed); Stop opens the editor. In play mode, `window.lucarne` drives it, one update at a time, the same way
every time, even with the page hidden (what an AI uses to test a game). Sounds played during
`step` are not heard (many updates run at once): `step` lists them instead. When the game
fails, `step` stops at that update and rejects with the game's error, a script's too; while
the code has type errors, `step` and `play` reject with them.

```js
await lucarne.step(60, ['right'])   // 60 updates with "right" held, then shows the result
                                    // → { ticks, frozen, actors, sounds: ['jump'] }: the sounds played, not heard
await lucarne.step(60, { 1: ['right'], 2: ['south'] })    // each player's buttons
await lucarne.step(1, { pointers: [{ x: 40, y: 20 }] })    // a finger at (40, 20) on the screen: a tap
                                    // (down: false hovers, as the mouse; a list keeps each pointer's id
                                    //  by its place, so steps that move it drag; device 'touch')
await lucarne.step(1, { buttons: ['east'], device: 'nintendo' })   // what input.device says
await lucarne.step(1, { keys: 'WXQSAZ' })   // an AZERTY keyboard: what input.key() says (south east west north l r)
lucarne.join()                // a player joins, as a guest online would: their number (2 to 8)
lucarne.leave(2)              // player 2 leaves
lucarne.players()             // [{ number: 1, id, camera: { x, y, map }, music: 'forest' }, …]
lucarne.heard(2)              // the sounds player 2 heard during the last steps
lucarne.online()              // { role: 'host' | 'guest' | null, code, guests, bytes, behind, delay }: bytes per update; a guest's buffer, and its buttons' time to be seen (ms)
lucarne.actors()              // [{ actor: 'hero', id: 'k3f9a2x1', map: 'town', x: 267, y: 120, speed: 1.25,
                              //    body: { sprite: 'hero-walk', frame: 2, speed: 1 }, box: { …, tag: 'solid' }, … }]
lucarne.boxes()               // [{ actor: 'slime', id, kind: 'box' | 'area', tag: 'hurt', x, y, width, height }]:
                              //    the physics boxes, then the areas the last update occupied, in the world
lucarne.services()            // { inventory: { coins: 3, items: ['key'], changed: 'signal' }, … }
lucarne.ui()                  // the text on player 1's screen: ['♥ 3', 'Want a sword?']
lucarne.scripts()             // what each script waits on: [{ by: 'service dialogue', waiting: 'press south' }]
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

If the game has no file in `actors/`, `services/` or `code/` yet, ▶ says so, and
where to write the first actor.

Without the local server, the editor plays the `game.js` it gets from GitHub, with the sprites
as they are in the browser's storage. Code is written with `lucarne dev` (the Code page, or any
other editor); sprites can be changed in either.
