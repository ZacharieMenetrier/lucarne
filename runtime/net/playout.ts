// How a guest online shows the host's pictures: on a steady clock of its own, a little behind
// them, as a video call plays its sound.
//
// Pictures leave the host one per update, 60 times a second, but they arrive unevenly: some
// late, two at once, a few never. Painted as they came, motion would stutter (a picture that
// came with the next one would never be seen, and one that came late would stop the world for
// a moment). So each picture is shown at the time it was made on the host, plus how late the
// quickest pictures arrive (`base`), plus a margin as wide as the spread of the slow ones
// (`delay`): by then, nearly every picture is there. Between two updates, an actor is painted
// between where it was and where it is, as on the host.
//
// The two change slowly, so that motion never jumps: the clock runs a little faster or slower
// for a moment, never backwards. When pictures stop for a while (the host paused) or rush in
// (the host caught up), the clock starts over from the next one.

import { TICK_RATE } from '../game'
import type { Picture } from '../pictures'

const STEP = 1000 / TICK_RATE
/**
 * How fast what the clock learned of the quickest and slowest arrivals fades, per picture: a
 * new extreme counts at once, and is forgotten over several seconds (the connection got better).
 */
const FADE = 0.002
/** The margin over the spread of arrivals, and its bounds, in milliseconds. */
const MARGIN = 4
const MIN_DELAY = 4
const MAX_DELAY = 150
/** How fast the clock gives in, in milliseconds per millisecond: 3% (unnoticed). */
const DRIFT = 0.03
/** How fast it waits longer when pictures come later than it waits for: 10%, for a few frames. */
const GROW = 0.1
/** An arrival this far from what the clock expects starts it over: a pause, or a catch-up. */
const LATE_JUMP = 250
const EARLY_JUMP = 100

export class Playout {
  private readonly pictures = new Map<number, Picture>()
  /**
   * How late the quickest and the slowest recent pictures came, in milliseconds after they
   * were made (`update × STEP`, on the host's clock): an arrival's offset.
   */
  private quickest = 0
  private slowest = 0
  private started = false
  private base = 0
  private delay = MIN_DELAY
  /** The update shown last (with its fraction), and when. */
  private shown = -Infinity
  private lastNow = 0
  private latest = -1

  /** Picture `update` arrived at `now` (milliseconds). */
  add(update: number, picture: Picture, now: number) {
    const offset = now - update * STEP
    if (!this.started || offset > this.base + this.delay + LATE_JUMP || offset < this.base - EARLY_JUMP) {
      this.started = true
      this.quickest = this.slowest = this.base = offset
      this.delay = MIN_DELAY
      this.shown = -Infinity
    }
    this.quickest = offset < this.quickest ? offset : this.quickest + (offset - this.quickest) * FADE
    this.slowest = offset > this.slowest ? offset : this.slowest + (offset - this.slowest) * FADE
    this.pictures.set(update, picture)
    if (update > this.latest) this.latest = update
  }

  /** The picture to paint at `now`, and how far (0 to 1) from the update before it; null before the first. */
  at(now: number): { picture: Picture; alpha: number } | null {
    if (!this.pictures.size) return null
    const elapsed = Math.max(0, Math.min(now - this.lastNow, 100))
    this.lastNow = now
    const delay = Math.max(MIN_DELAY, Math.min(MAX_DELAY, this.slowest - this.quickest + MARGIN))
    this.delay += clamp(delay - this.delay, (delay > this.delay ? GROW : DRIFT) * elapsed)
    this.base += clamp(this.quickest - this.base, DRIFT * elapsed)
    // Picture u is painted from update u - 1 on (an actor going from where it was to where it
    // is): it must be there one update before its own time.
    const playing = Math.max(this.shown, (now - this.base - this.delay) / STEP - 1)
    this.shown = playing
    // The first picture at or after the time played: picture u shows update u - 1 to u.
    let next: number | null = null
    for (const u of this.pictures.keys()) if (u >= playing && (next === null || u < next)) next = u
    for (const u of [...this.pictures.keys()]) if (u < Math.min(next ?? this.latest, Math.floor(playing))) this.pictures.delete(u)
    // None yet (later than ever): the last one, as it is.
    if (next === null) return { picture: this.pictures.get(this.latest)!, alpha: 1 }
    return { picture: this.pictures.get(next)!, alpha: Math.max(0, Math.min(1, playing - (next - 1))) }
  }

  /** How far behind the host the guest paints, in milliseconds (the play bar's figure). */
  get behind() {
    return Math.round(this.delay)
  }
}

function clamp(v: number, limit: number) {
  return Math.max(-limit, Math.min(limit, v))
}
