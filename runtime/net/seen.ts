// Seen then: hits judged as the player saw them.
//
// A player's screen shows the others a little in the past: the time a snapshot takes to
// arrive, and the buffer that makes them move smoothly (playout.ts). So when a player presses
// to shoot at someone on their screen, that someone is elsewhere on the server by the time the
// press arrives, and a hit judged where they are now would miss what the player plainly hit.
//
// So the server remembers where every moving actor was at each of the last updates, and while
// a player's `control()` runs, the others are put back where that player's screen showed them
// when the buttons left (each message of buttons says which update that was). What `control()`
// reads of them is what the player saw: `touching()`, `actorsIn()`, the walls their boxes make,
// their `x` and `y`. When it ends, each is back where it is, moved by as much as `control()`
// moved it meanwhile (a push), or left where `control()` put it when that is far away.
//
// Only the actors of the other players, and what moves on its own (a monster a script walks),
// go back: the player's own are where the server has them, as their machine guessed from. It
// never goes further back than LONGEST updates: a player on a very slow connection aims ahead.
// No game sets any of this: there is one right way.

import type { Player } from '../players'
import { currentUpdate } from '../time'
import { movedTracks, relistTrack, type Track } from '../world'

/** How far back the others are put, at most, in updates: a quarter of a second. */
const LONGEST = 15

/** A move by `control()` longer than this, in game pixels, is a new place (`place()`), not a push. */
const PUSH = 48

/** Where an actor was at the end of an update. */
interface Was {
  tick: number
  x: number
  y: number
}

/** Where each actor that moved lately was, the oldest first: at most LONGEST + 1 each. */
let history = new Map<Track, Was[]>()
/** The actors put back, and where they really are. */
let moved: { k: Track; x: number; y: number; bx: number; by: number }[] = []

/** Notes where every actor that moved in this update is: called after each update while players are online. */
export function remember() {
  const now = currentUpdate()
  // Only what moved costs anything: the world may hold thousands that never do.
  for (const k of movedTracks()) {
    if (k.removed) continue
    let h = history.get(k)
    if (!h) {
      // Before its first move it stood where it comes from, for as long as anyone remembers.
      h = [{ tick: now - 1, x: k.fromX, y: k.fromY }]
      history.set(k, h)
    }
    const last = h[h.length - 1]
    if (last.x !== k.x || last.y !== k.y) h.push({ tick: now, x: k.x, y: k.y })
  }
  for (const [k, h] of history) {
    while (h.length > 1 && h[1].tick <= now - LONGEST) h.shift()
    // Removed, or still for longer than anyone looks back: nothing to remember.
    if (k.removed || (h.length === 1 && h[0].tick <= now - LONGEST)) history.delete(k)
  }
}

/** Puts the others where `p`'s screen showed them at update `shown`, until `restore`. */
export function rewind(p: Player, shown: number) {
  const now = currentUpdate()
  // The update under way has not moved them yet: they are where the last one left them.
  const at = Math.max(shown, now - 1 - LONGEST)
  if (!(at < now - 1) || !history.size) return
  for (const [k, h] of history) {
    if (k.removed || k.player === p) continue
    let was: Was | null = null
    for (const w of h) {
      if (w.tick > at) break
      was = w
    }
    if (!was || (was.x === k.x && was.y === k.y)) continue
    moved.push({ k, x: k.x, y: k.y, bx: was.x, by: was.y })
    k.x = was.x
    k.y = was.y
    relistTrack(k)
  }
}

/**
 * Puts every actor back where it is. One a `control()` pushed meanwhile is pushed as much
 * from where it really is (never left in the past, where the player saw it); one it put
 * somewhere else altogether stays there.
 */
export function restore() {
  for (const m of moved) {
    const k = m.k
    if (k.removed) continue
    const dx = k.x - m.bx
    const dy = k.y - m.by
    if (Math.abs(dx) > PUSH || Math.abs(dy) > PUSH) continue
    k.x = m.x + dx
    k.y = m.y + dy
    relistTrack(k)
  }
  moved = []
}

/** Forgets everything (online play stopped). */
export function resetSeen() {
  history = new Map()
  moved = []
}
