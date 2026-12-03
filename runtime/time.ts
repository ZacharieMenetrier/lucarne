// The game's clocks, and the counts of updates the engine goes by. They count updates, so
// they run at the same speed on every display.
//
// There are two clocks: the world's (`time.ms`), which stops while a pause is held, so the
// world freezes behind a menu; and the real one (`time.uiMs`), which keeps running then, so
// the UI's sprites still play and services still count their waits. Both say the updates
// done: during an update, the time before it.
//
// The engine goes by `currentUpdate()`: the update under way, or the last one. An update
// starts before the scripts it wakes, so what a script does (a move, a door) belongs to that
// update, drawn the same way (see "Motion" in world.ts). Actors' waits count
// `currentWorldUpdate()` instead: the updates in which the world ran.

import { TICK_RATE } from './game'

/** The update under way, or the last one done: 0 before the first. Pauses included. */
let update = 0
/** An update is under way (between `beginUpdate` and `endUpdate`). */
let updating = false
/** Updates in which the world ran, this one included once it is known to run. */
let worldUpdate = 0
/** Updates the world ran, done. */
let worldTicks = 0

/** Updates done, pauses included. */
const done = () => (updating ? update - 1 : update)

export const time = {
  /** Updates of the world since the game started (60 per second): it stops during a pause. */
  get ticks() {
    return worldTicks
  },
  /** Milliseconds of the world's time since the game started: it stops during a pause. */
  get ms() {
    return (worldTicks * 1000) / TICK_RATE
  },
  /** Milliseconds since the game started, pauses included: the real clock. */
  get uiMs() {
    return (done() * 1000) / TICK_RATE
  },
}

/** The update under way, or the last one: what services' waits end on, and motion is noted by. */
export function currentUpdate() {
  return update
}

/** The updates in which the world ran, the one under way included when it runs: what actors' waits end on. */
export function currentWorldUpdate() {
  return worldUpdate
}

/** Called by `loadGame`: no update yet, the clocks at zero. */
export function resetTime() {
  update = 0
  updating = false
  worldUpdate = 0
  worldTicks = 0
}

/** An update starts; `world` is false when a pause is held at its start. */
export function beginUpdate(world: boolean) {
  update++
  updating = true
  if (world) worldUpdate++
}

/** The update is done; the world's clock advances when the world ran. */
export function endUpdate(world: boolean) {
  updating = false
  if (world) worldTicks++
}
