// The game's clock, and the count of updates the engine goes by. It counts updates, so it runs
// at the same speed on every display.
//
// There is one clock: nothing stops it but the editor's own pause (Esc), which stops the
// whole game. A frozen actor (`actor.frozen`, `game.frozen`) keeps its own count of the
// updates it ran (see world.ts): its waits and its animations go by that one.
//
// The engine goes by `currentUpdate()`: the update under way, or the last one. An update
// starts before the scripts it wakes, so what a script does (a move, a door) belongs to that
// update, drawn the same way (see "Motion" in world.ts).

import { TICK_RATE } from './game'
import { checkSteered } from './phase'

/** The update under way, or the last one done: 0 before the first. */
let update = 0
/** An update is under way (between `beginUpdate` and `endUpdate`). */
let updating = false

/** Updates done: during an update, the ones before it. */
const done = () => ahead ?? (updating ? update - 1 : update)

/** The host's count, while a guest's machine draws the actor they steer (see net/predict.ts). */
let ahead: number | null = null

/** Runs `fn` with the clock at `updates`. */
export function atUpdate(updates: number, fn: () => void) {
  ahead = updates
  try {
    fn()
  } finally {
    ahead = null
  }
}

export const time = {
  /** Updates since the game started (60 per second). */
  get ticks() {
    checkSteered('time')
    return done()
  },
  /** Milliseconds since the game started. */
  get ms() {
    checkSteered('time')
    return (done() * 1000) / TICK_RATE
  },
}

/** The update under way, or the last one: what waits end on, and motion is noted by. */
export function currentUpdate() {
  return update
}

/** Is an update under way? */
export function isUpdating() {
  return updating
}

/** Called by `loadGame`: no update yet, the clock at zero. */
export function resetTime() {
  update = 0
  updating = false
}

/** An update starts. */
export function beginUpdate() {
  update++
  updating = true
}

/** The update is done. */
export function endUpdate() {
  updating = false
}
