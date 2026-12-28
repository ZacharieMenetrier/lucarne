# Playing a game

## Playing

**Play**, at the right of the top bar (⌘↵), plays the game in the editor. Esc pauses and resumes, ■ goes back
to the editor. The arrows move, the letters under the left hand are the pad's buttons, and
gamepads, fingers and the mouse work too (see [Input](input.md#input)). The play bar shows how long an update and a frame take (an update
has 16.7 ms), the seed of this Play, the game's type errors when it has some, a **Saves**
menu (see [Saves](#saves)) and the **Log** of what the code writes with `log()` (see
[Logging](testing.md#logging)). A game whose updates take longer than 16.7 ms slows down rather than
stutter: each frame still shows one update, and the time that could not be caught up is dropped.

A game is made of **actors**, things in the world (one file each in `actors/`), and
**services**, its singletons: global state and behavior (one file each in `services/`).
Nothing runs on its own but `create()`, `draw()` and `ui()`: what runs over time is a
**script**, a `function*` that yields what it waits for.

```ts
// actors/hero.ts
import { Actor, camera, input, number, screen, sprite, wait, type Script } from 'lucarne'

export default class Hero extends Actor.with({ box: sprite('hero').box('solid'), speed: number(1.25) }) {
  create() {                                      // once, in the world, its values set
    camera.follow(this)
    this.start(this.control())
  }

  *control(): Script {                            // a script: the only way to run over time
    for (;;) {
      this.move(input.x * this.speed, input.y * this.speed)
      yield wait()                                // the next update
    }
  }

  draw() { screen.sprite(sprite('hero')) }        // around itself: its origin on its feet
  preview() { this.draw() }                       // how it looks in the editor
}
```

```ts
// services/game.ts (optional)
import { Service, screen } from 'lucarne'

export default class Game extends Service {
  draw() { screen.clear('#1a1c2c') }              // the ground, under the maps and actors
  ui() { screen.text('♥ 3', 4, 4, '#f4f4f4') }    // the one UI render, over everything (see "Text and UI")
}
```

The game's code says what it does; `game.json` says what it is, and the editor writes it
(**Settings**, in the menu). `columns` and `rows` are the screen, in tiles (20 × 11 unless
set): with 16-pixel tiles, the game's resolution is 320 × 176. Counted in tiles, the screen
always holds whole tiles, so the smallest map is exactly one screen. Every display shows
exactly that much of the world: the engine scales it up by the largest whole number that
fits (×6 for 320 × 176 on a 1080p screen, ×12 on 4K) and fills the rest with black bars.
The screen is drawn with WebGL2, which every current browser has ([Rendering](rendering.md)).
The game never chooses the scale, and never needs to know it (`screen.width` and
`screen.height` give the resolution in game pixels, from the top of the game's code on).

Game code has no `async`, no `await`, no `Math.random`, no timers and no DOM: one notion of
"later" exists, a script. The build refuses the rest (see [Checking the code](folder.md#checking-the-code)).

## Starting again

`game.restart()`, in a script, does what ■ then ▶ do, without leaving the game: every actor,
service and script is thrown away (without their `finally` blocks), the game's code is
imported anew (its top-level values too), and the game starts as at first. Saves stay. Going
back to the title is always a restart, so the title and loading always run on a fresh world,
and loading only applies differences:

```ts
// services/title.ts
export default class Title extends Service {
  create() { this.start(this.menu()) }      // every Play and every restart begins here
  *menu(): Script {
    game.frozen = true                      // the world waits behind the title
    try {
      const pick = yield* use(Menus).choose(['New game', 'Continue'])
      if (pick === 1) use(Progress).load()  // opens the chests saved as open, places the hero
    } finally {
      game.frozen = false                   // play starts
    }
  }
}
```

## Saves

The engine stores saves; what goes in one, when to save, slots and menus are the game's.

```ts
saves.write('slot1', { version: 1, coins: 12, opened: ['k3f9a2x1'], at: { x: 40, y: 96 } })
saves.read('slot1')      // that value (a copy), or null
saves.list()             // ['settings', 'slot1'], sorted
saves.remove('slot1')
```

- A key (text, 1 to 64 characters) and a JSON value, nothing else: `write` throws on what
  would not come back the same (a function, `undefined`, `NaN`, a cycle, an object of a
  class; an actor says "save the actor's id, not the actor"), or on more than 1 MB.
- Synchronous: every save is loaded before the game's code runs. `write` and `remove` change
  memory now and are kept in the background, a key at a time (a write cut short leaves the
  one before). A store that fails (full, denied) does not stop the game: the play bar says so.
- Kept in the browser (IndexedDB, one store per game), never in the game folder, never
  synced; they survive Play, ■, reloads and restarts. The play bar's **Saves** menu lists
  them, each deletable, with **Clear all**.
- Saving works in scripts, `create()` and the methods they call; reading anywhere.

## Randomness

`random()` gives a number from 0 to 1 (never 1) from the engine's seeded generator; integers
in a range and picking from a list are the game's one-liners. `Math.random` is a build error.
Each Play seeds it anew (the seed is in the play bar and under every error);
`?play&seed=42` and `lucarne.play({ seed: 42 })` fix it: the same seed plays the same game.
`random.state` (four whole numbers) can be saved and set back, for the same loot after a
load. `random()` in `draw()`, `ui()` or an `until` condition throws: drawing never changes
the sequence.
