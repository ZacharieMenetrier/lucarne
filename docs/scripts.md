# Scripts and freezing

## Scripts

A script is a `function*` started with `start()`: the only way game code runs over time. It
belongs to the actor or the service whose `start()` was called, whoever calls it
(`hero.start(walkTo(hero, 120, 80))` from a door's script is the hero's).

```ts
create() { this.start(this.patrol()) }              // with the (): a running script
*patrol(): Script {
  for (;;) {                                        // every update: a loop with yield wait()
    yield until(() => this.map === camera.map)
    this.move(1, 0)
    yield wait()
  }
}
```

| Yield | Resumes at the start of the update… |
| --- | --- |
| `wait(n)` | …n updates later (n a whole number; `wait()` the next update). An actor's script counts only the updates in which it ran, not the ones it spent frozen. `wait(0)` does not wait: the script goes on at once, so a computed delay that reached 0 needs no `if`. A loop that goes through `wait(0)` a thousand times in one update never waits: it is stopped there. |
| `press(button)` | …in which that button is newly pressed, after the wait started (the press that started a conversation never skips its first line). The script takes the press. |
| `yield* tap(area)` | …in which a finger touches, or the mouse clicks, in that area of the screen (or anywhere, `tap()`), after the wait started; gives that pointer. The script takes the tap (see [Input](input.md#input)). |
| `until(fn)` | …at which `fn()` is true, checked at the script's turn from the next update on (even if true already). `fn` only reads. |
| a signal | …after its next `emit()`, which wakes it once, at the next update. |
| a script's handle | …after that script ended (returned, stopped, its owner removed). |
| `anim.play(s)`, `anim.shows(n)` | …see [Animation](drawing.md#animation). |
| `yield* sub()`, or `yield sub()` | Runs `sub` inside the same script; its return value is the result. |

- **Exact timing.** Every waiting script resumes at the start of an update, one at a time,
  in the order it started waiting, and runs to its next `yield`. Scripts waiting for a press
  or a tap go first and take it: one press does one thing, so other scripts and `input.pressed`
  (`pointer.pressed`) don't see it (`input.down` is still true). What a script does is part of that update: an actor it
  moves is drawn on the way, one it places jumps there with the camera. So a script moves the
  same way on every display, and when an AI steps the game.
- **No same-update reactions.** A signal emitted or a condition made true during an update
  wakes its waiters at the start of the next one: a chain A → B → C takes three updates.
  What must happen together is a direct call (`enemy.hurt(3)` calls `this.die()`); signals
  are for reactions that may wait an update. `emit()` carries no value: events say that
  something happened, the state says what.
- A started script runs at once, inside `start()`, until its first `yield`: code after
  `start()` sees what it set up. `start()` returns a handle: `handle.done`, `handle.stop()`
  (its `finally` blocks run now), and it can be yielded.
- An actor's state is the script it runs, its handle a plain field: what interrupts it stops
  that script and starts the next, in the same update. There is no state to check every
  update, and what the cut-short script set up is undone by its `finally`. A script that
  stops itself ends there: nothing after its `stop()` runs.

  ```ts
  brain!: ScriptHandle
  create() { this.brain = this.start(this.fight()) }
  hurtBy(hero: Hero) {                       // called by the hero's script
    this.brain.stop()                        // the windup's finally runs now
    this.brain = this.start(this.stagger())  // ends with yield* this.fight()
  }
  ```
- Removing an actor stops its scripts, `finally` blocks run; a `finally` block cannot wait.
  An error thrown by a script stops the game, naming its owner (`guard k3f9a2x1`, `service
  dialogue`), the function and the line, and the seed.
- A field followed by a `function*` needs a `;` (`pick = 0;`): without it, the `*` multiplies
  the field (`0 * choose()`). The build says so.

## Freezing

There is no pause in the engine: a game freezes what it wants frozen, and decides for whom.
With players online, one player's menu must not stop the others' game.

```ts
villager.frozen = true          // this actor stands still in time
map('crypt').frozen = true      // the actors this map placed, wherever they are
game.frozen = true              // every actor, the ones spawned meanwhile too
```

- A frozen actor's scripts don't run (they keep their place), its `wait(n)` does not count,
  its animations hold their frame. It is still drawn, still solid, found by queries, and a
  service (or another actor's script) can still move, place or remove it: a cutscene. Its
  scripts occupy nothing while it is frozen (see [Areas: hits and hurts](boxes.md#areas-hits-and-hurts)).
- An actor runs when neither its own `frozen`, its map's nor `game.frozen` is set. Turning
  one off never touches the others: the villager frozen during a conversation stays frozen.
- A map's `frozen` freezes the actors it placed, even once they walk out of it, and nobody
  else: the hero walks into a frozen room and plays. It starts as the map's Frozen switch says
  in the editor (see [Maps added](maps.md#maps-added)): a room asleep until the player comes
  (`map('crypt').frozen = false` wakes it), or a map that is only a pattern for `addMap`. A
  map added starts with its actors running.
- Services are never frozen: a menu's script goes on while the world waits behind it.
- A freeze is plain state: set it back in a `finally`, so that a conversation cut short
  never leaves the world frozen. It takes effect at once: a script frozen during an update
  is skipped from then on.
- Frozen actors start no sounds; what plays goes on. Only the editor's own pause (Esc) stops
  the whole game, for every player, and every sound.
- `lucarne.actors()` shows `frozen: true` on a frozen actor (its own freeze or its map's); `lucarne.step` says
  `frozen` for `game.frozen`.

## What may run where

The engine knows what it is doing, and refuses what would make a game behave differently
depending on how often it is drawn, at the line that does it:

| Operation | Allowed | Elsewhere |
| --- | --- | --- |
| `spawn`, `addMap`, `remove`, `setTile`, `clearTile`, `move`, `place`, `occupy`, setting `x`, `y`, `box`, `frozen`, `map.frozen`, `game.frozen`, `player.music`, `player.volume`, `player.language`, `sound.play()`, `sound.loop()`, a loop's `stop()`, `input.rumble()`, `start()`, `emit()`, `saves.write` | in `create()`, scripts and what they call (online, on the machine the actor lives on: a copy is changed with [`ask`](players.md#online)) | throws in `draw()`, `ui()`, `preview()`, `gizmos()`, an `until` condition, the `look` of `camera.follow`, at the top of a file, in `render.ts` |
| `screen.viewer` | in `draw()`, `ui()`, `preview()` and `gizmos()` | throws |
| `screen.rect`, `sprite`, `panel`, `text`, `clear` | in `draw()`, `ui()`, `preview()` and `gizmos()` | throws (in `render.ts`: draw it in `draw()`) |
| `screen.set` | in an actor's `draw()`, the game service's `draw()` and `ui()`, with the game's own `render.ts` | throws ([Rendering](rendering.md#values)) |
| `find`, `byId`, `actorsIn`, `use`, `map`, `mapAt`, `tileAt` | everywhere but `render.ts` | throws in `render.ts`, which sees the frame only ([Rendering](rendering.md#owning-the-pipeline)) |
| `player.language`, `player.text()` | everywhere but `render.ts` | throws in `render.ts` |
| `game.restart()` | in a script, once the game has started | throws |
| `wait()`, `press()`, `until()` | in a script | throws |
| `random()` | everywhere but `draw()`, `ui()`, `preview()`, `gizmos()`, `until` conditions, the `look` of `camera.follow`, `render.ts` | throws |
| `log()` | everywhere | |
| `use()`, `animation()` | in fields and methods | throws at the top of a file |

The top of a file may define constants, load sprites, sounds and fonts, and declare
functions: it runs before the world exists.
