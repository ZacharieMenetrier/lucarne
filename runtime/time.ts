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

/** Updates per second. */
export const TICK_RATE = 60

/** The update under way, or the last one done: 0 before the first. */
let update = 0
/** An update is under way (between `beginUpdate` and `endUpdate`). */
let updating = false

/** Updates done: during an update, the ones before it. */
const done = () => (updating ? update - 1 : update)

export const time = {
  /** Updates since the game started (60 per second). */
  get ticks() {
    return done()
  },
  /** Milliseconds since the game started. */
  get ms() {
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

/** @internal A guest online shows the server's world: its clock is the server's (see net/replica.ts). */
export function setUpdate(n: number) {
  update = n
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
