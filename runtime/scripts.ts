// Scripts: a game's code that takes time, written top to bottom with `await`.
//
//   async talk() {
//     line = 'Want a sword?'
//     await press('action')        // until the action button is pressed again
//     line = ''
//     await wait(30)               // half a second: 30 updates
//   }
//
// A script is any async function of the game. It only changes the game; what it shows is
// drawn by the game's `ui()` (see game.ts), from the values the script changed.
//
// The engine keeps scripts exact: a wait ends at the start of an update, before the actors
// update, and the script it wakes runs until its next wait (or its end) before anything else
// happens. Scripts that were waiting wake one at a time, in the order they started waiting.
// So a script moves the same way on every display, and when an AI steps the game. For this a
// script waits only on the engine (`wait`, `press`), never on `setTimeout` or the network.

import { input, takePress, type Button } from './input'
import { currentUpdate } from './time'
import { actorName } from './world'

interface Waiter {
  /** Waits until this update, or for a press of this button. */
  until: number | Button
  resolve: () => void
  /** Who started the script: the class of the actor whose update called it, or 'game'. */
  by: Function | 'game'
}

let waiters: Waiter[] = []
/** Waits started since the game started: a woken script that waits again adds one. */
let started = 0
/** Who is running now: new waits are theirs (see `Waiter.by`). */
let running: Function | 'game' = 'game'

/**
 * Waits for `count` updates (60 per second); `wait()` waits for the next one. It counts
 * while the game is paused too (`game.paused`): scripts are what runs then.
 */
export function wait(count = 1): Promise<void> {
  // A count that is no number would never end: the script would hang without a word.
  if (!Number.isFinite(count)) throw new Error(`wait(${count}): a number of updates (60 per second).`)
  // Never less than the next update: a script that waits always lets the game go on.
  return waitFor(currentUpdate() + Math.max(1, Math.ceil(count)))
}

/**
 * Waits until the button is pressed: a new press, after the wait started. The press that
 * started a conversation never also skips its first line. The script takes the press: the
 * actors don't see it (`input.pressed` is false), and neither does another script waiting
 * for that button, which keeps waiting. One press does one thing.
 */
export function press(button: Button): Promise<void> {
  return waitFor(button)
}

function waitFor(until: number | Button) {
  started++
  return new Promise<void>((resolve) => waiters.push({ until, resolve, by: running }))
}

/**
 * Called by the world: the class of the actor about to update ('game' for the game's own
 * code). The class, not its name: this runs for every actor on every update, and the name
 * is only looked up when someone asks (`waitingScripts`).
 */
export function setRunning(by: Function | 'game') {
  running = by
}

/**
 * Called by the loop at the start of each update (after `startUpdate`), once its buttons are
 * read: wakes the scripts whose wait is over, one at a time, each running until its next wait.
 */
export async function wakeScripts() {
  const updates = currentUpdate()
  // Only the waits started before this update: one started now waits for the next.
  // The first to wait for a button takes its press (see `press`).
  const pressed = new Set<Button>()
  const due = waiters.filter((w) => {
    if (typeof w.until === 'number') return w.until <= updates
    if (!input.pressed(w.until) || pressed.has(w.until)) return false
    pressed.add(w.until)
    return true
  })
  if (due.length === 0) return
  for (const b of pressed) takePress(b)
  const woken = new Set(due)
  waiters = waiters.filter((w) => !woken.has(w))
  for (const w of due) {
    running = w.by
    const before = started
    w.resolve()
    // The script runs in promise steps (microtasks): let it take them until it waits on
    // the engine again (most do within a few steps), or is done.
    for (let i = 0; i < SETTLE_STEPS && started === before; i++) await null
  }
  running = 'game'
}

/** What each script is waiting on, in order: for the AI handle. */
export function waitingScripts(): { by: string; waiting: string }[] {
  return waiters.map((w) => ({
    by: w.by === 'game' ? 'game' : (actorName(w.by) ?? w.by.name),
    waiting: typeof w.until === 'number' ? `wait ${w.until - currentUpdate()}` : `press ${w.until}`,
  }))
}

/** Forgets every script: called when a game starts (they never wake). */
export function resetScripts() {
  waiters = []
  started = 0
  running = 'game'
}

/**
 * Promise steps a woken script may take to reach its next wait. Each `await` takes one to
 * three, so this lets a script go through hundreds of nested async functions (a
 * conversation calling `say` calling `showPage`…). A script that waits again stops the
 * count at once: only one that ends (the engine cannot see it end) takes them all, about
 * 40 µs.
 *
 * Only promise steps: never the browser's next task. The browser may run a task late
 * (Safari passes the messages of a MessageChannel through another process), and an update
 * that waited on one for every script it woke made the game fall behind, then drop frames.
 * Promise steps run in an order the language fixes, the same on every browser: scripts stay
 * exact.
 */
const SETTLE_STEPS = 1024
