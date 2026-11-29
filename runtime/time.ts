// The game's clocks, and the one count of updates the engine goes by. They count updates, so
// they run at the same speed on every display, and they stop while the game is paused.
//
// There are two clocks: the world's (`time.ms`), which also stops while the game sets
// `game.paused`, so the world freezes behind a menu; and the UI's (`time.uiMs`), which keeps
// running then, so the UI's sprites still play and cursors still blink. Both say the updates
// done: during an update, the time before it.
//
// The engine itself goes by `currentUpdate()`: the update under way, or the last one. An
// update starts before the scripts it wakes, so what a script does (a move, a door) belongs
// to that update, as what the actors do: drawn the same way (see "Motion" in world.ts).

import { TICK_RATE } from './game'

/** The update under way, or the last one done: 0 before the first. Pauses included. */
let update = 0
/** An update is under way (between `beginUpdate` and `endUpdate`). */
let updating = false
/** Updates the world ran (`game.paused` did not stop it). */
let worldTicks = 0

/** Updates done, pauses included. */
const done = () => (updating ? update - 1 : update)

export const time = {
  /** Updates of the world since the game started (60 per second). */
  get ticks() {
    return worldTicks
  },
  /** Milliseconds of the world's time since the game started. */
  get ms() {
    return (worldTicks * 1000) / TICK_RATE
  },
  /** Milliseconds since the game started, pauses included: the UI's clock. */
  get uiMs() {
    return (done() * 1000) / TICK_RATE
  },
}

/** The update under way, or the last one: what waits end on, and motion is noted by. */
export function currentUpdate() {
  return update
}

/** Called by `loadGame`: no update yet, the clocks at zero. */
export function resetTime() {
  update = 0
  updating = false
  worldTicks = 0
}

/** An update starts (see `startUpdate` in world.ts). */
export function beginUpdate() {
  update++
  updating = true
}

/** The update is done; `world` is false when `game.paused` stopped the world. */
export function endUpdate(world: boolean) {
  updating = false
  if (world) worldTicks++
}
