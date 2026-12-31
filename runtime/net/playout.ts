// How a guest online shows the server's snapshots of the others ("pictures" below: what one shows): on a steady clock of its own, a little behind
// them, as a video call plays its sound, and no more behind than it must.
//
// Pictures leave the host one per update, 60 times a second, but they arrive unevenly: some
// late, two at once, a few never. Painted as they came, motion would stutter (a picture that
// came with the next one would never be seen, and one that came late would stop the world for
// a moment). So each picture is due at the time it was made on the host, plus how late the
// quickest pictures arrive (`base`), plus a margin as wide as the spread of nearly all the
// others (`delay`): by then, they are there.
//
// The margin covers 97% of the recent pictures, not the slowest: a Wi-Fi connection stalls
// for 50 to 100 ms every few seconds, and waiting for its worst moment would keep every
// picture that late all the time. The few pictures a stall delays come too late to be shown,
// and some never come at all. A picture missing when it is due is bridged: the next one that
// is there is shown instead, part of the way from the last one shown (`alpha`), so that what
// moves keeps its pace across the gap rather than stopping for a frame and then leaping two.
// With none after it either (the usual case: the clock runs as close behind the pictures as
// it can), what was moving goes on as it was for one update (`alpha` past 1: a step further
// along the way it came), then waits. A guess one update long is right nearly always, and
// when it is not (it turned just then), it is a pixel or two off for one frame.
//
// On a display whose frames fall evenly on the updates (60, 120 Hz…), each frame shows the
// picture due, whole, as the host shows its own updates. Elsewhere (144 Hz), a frame shows
// an actor between where it was and where it is, which needs the next picture one update
// sooner. The clock moves on the display's beat, a whole number of frames each time, and is
// corrected only when it is off by more than a few milliseconds: a clock corrected at every
// frame, its due times close to a frame's, would show a picture twice then skip one, back
// and forth.
//
// The margin changes slowly, so that motion never jumps: the clock runs a little faster or
// slower for a moment, never backwards. When pictures stop for a while (the host paused) or
// rush in (the host caught up), the clock starts over from the next one.

import { TICK_RATE } from '../time'

const STEP = 1000 / TICK_RATE
/**
 * How fast what the clock learned of the quickest arrival fades, per picture: a quicker one
 * counts at once, and is forgotten over several seconds (the connection got worse).
 */
const FADE = 0.002
/** The recent pictures the margin covers (4 seconds), and how many of them: all but the 3% latest. */
const WINDOW = 240
const COVERED = 0.97
/** The margin over the spread of arrivals, and its bounds, in milliseconds. */
const MARGIN = 2
const MIN_DELAY = 2
const MAX_DELAY = 150
/** How fast the margin and the quickest arrival give in, in milliseconds per millisecond: 3% (unnoticed). */
const DRIFT = 0.03
/** How fast the margin grows when pictures come later than it covers: 10%, for a few frames. */
const GROW = 0.1
/**
 * How far, in updates, the clock may be from where it should be before it is corrected (4
 * ms: more than frame times jitter), and how fast it is then, in updates per update: 10%,
 * faster than the margin moves.
 */
const SLACK = 0.25
const CATCH = 0.1
/** The longest gap of missing pictures that is bridged, in updates: past it, the next one is shown as it is. */
const BRIDGED = 6
/** How far past a picture what moves is carried on while the next one is missing, in updates. */
const CARRIED = 1
/** The pictures held at most: two seconds' (a page that shows none still receives them). */
const HELD = 120
/** An arrival this far from what the clock expects starts it over: a pause, or a catch-up. */
const LATE_JUMP = 250
const EARLY_JUMP = 100

export class Playout<T> {
  private readonly pictures = new Map<number, T>()
  /** How late the quickest recent picture came, in milliseconds after it was made (`update × STEP`, on the host's clock). */
  private quickest = 0
  /** How much later than the quickest the recent pictures came (a ring of WINDOW), and the margin that covers them. */
  private readonly lateness: number[] = []
  private next = 0
  private wanted = MIN_DELAY
  private started = false
  private base = 0
  private delay = MIN_DELAY
  /** Where the clock is, in updates (with a fraction), and when it was read. */
  private playing = -Infinity
  private lastNow = 0
  private latest = -1
  /** The picture last given, and the one given before it changed: what is shown moves from that one. */
  private showing = -1
  private from = -1

  /** Picture `update` arrived at `now` (milliseconds). */
  add(update: number, picture: T, now: number) {
    const offset = now - update * STEP
    if (!this.started || offset > this.base + this.delay + LATE_JUMP || offset < this.base - EARLY_JUMP) {
      this.started = true
      this.quickest = this.base = offset
      this.delay = this.wanted = MIN_DELAY
      this.lateness.length = 0
      this.next = 0
      this.playing = -Infinity
      this.showing = this.from = -1
    }
    this.quickest = offset < this.quickest ? offset : this.quickest + (offset - this.quickest) * FADE
    this.lateness[this.next] = offset - this.quickest
    this.next = (this.next + 1) % WINDOW
    const sorted = [...this.lateness].sort((a, b) => a - b)
    const covered = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * COVERED))]
    this.wanted = Math.max(MIN_DELAY, Math.min(MAX_DELAY, covered + MARGIN))
    this.pictures.set(update, picture)
    if (update > this.latest) this.latest = update
    // Nothing asks while the page is hidden: the pictures must not pile up meanwhile.
    if (this.pictures.size > HELD) for (const u of this.pictures.keys()) if (u < this.latest - HELD) this.pictures.delete(u)
  }

  /**
   * The picture to paint at `now`, and how far from the one shown before it (0 to 1, and up
   * to 2 when it is carried on past it); null before the first. `period`: the display's, when updates fall on its frames evenly (each
   * frame then shows a picture whole).
   */
  at(now: number, period?: number): { picture: T; alpha: number } | null {
    if (!this.pictures.size) return null
    const elapsed = Math.max(0, Math.min(now - this.lastNow, 100))
    this.lastNow = now
    this.delay += clamp(this.wanted - this.delay, (this.wanted > this.delay ? GROW : DRIFT) * elapsed)
    this.base += clamp(this.quickest - this.base, DRIFT * elapsed)
    const whole = period !== undefined
    // Picture u is due at u × STEP + base + delay. Painted between it and the one before
    // (an actor going from where it was to where it is), it must be there one update sooner.
    const due = (now - this.base - this.delay) / STEP - (whole ? 0 : 1)
    if (this.playing === -Infinity || due - this.playing > 10) this.playing = due
    else {
      const before = this.playing
      this.playing += (whole ? Math.round(elapsed / period) * period : elapsed) / STEP
      const off = due - this.playing
      if (Math.abs(off) > SLACK) this.playing += clamp(off - Math.sign(off) * SLACK, (CATCH * elapsed) / STEP)
      this.playing = Math.max(before, this.playing)
    }
    if (whole) {
      // The latest picture due; none yet (the first are early): the first.
      let shown: number | null = null
      let first = Infinity
      let after: number | null = null
      for (const u of this.pictures.keys()) {
        if (u <= this.playing && (shown === null || u > shown)) shown = u
        if (u > this.playing && (after === null || u < after)) after = u
        if (u < first) first = u
      }
      shown ??= first
      // The one due now is missing, and a later one is here: that one, part of the way.
      const due = Math.floor(this.playing)
      if (after !== null && shown < due && after - shown <= BRIDGED && this.showing === shown) {
        return { picture: this.pictures.get(after)!, alpha: (due - shown) / (after - shown) }
      }
      for (const u of this.pictures.keys()) if (u < shown) this.pictures.delete(u)
      // Missing, and nothing after it yet: carried on a little, once this one was shown whole.
      const carried = this.showing === shown ? Math.min(CARRIED, Math.max(0, due - shown)) : 0
      this.showing = shown
      return { picture: this.pictures.get(shown)!, alpha: 1 + carried }
    }
    // The first picture at or after the time played: picture u shows update u - 1 to u.
    let next: number | null = null
    for (const u of this.pictures.keys()) if (u >= this.playing && (next === null || u < next)) next = u
    for (const u of this.pictures.keys()) if (u < Math.min(next ?? this.latest, Math.floor(this.playing))) this.pictures.delete(u)
    // None yet (later than ever): the last one, as it is.
    if (next === null) {
      const carried = this.showing === this.latest ? Math.min(CARRIED, Math.max(0, this.playing - this.latest)) : 0
      this.showing = this.latest
      return { picture: this.pictures.get(this.latest)!, alpha: 1 + carried }
    }
    // What is shown moves from the picture shown before to this one: the update before it,
    // or further back when the ones between never came.
    if (next !== this.showing) {
      this.from = this.showing !== -1 && this.showing < next && next - this.showing <= BRIDGED ? this.showing : next - 1
      this.showing = next
    }
    const start = Math.min(this.from, next - 1)
    return { picture: this.pictures.get(next)!, alpha: Math.max(0, Math.min(1, (this.playing - start) / (next - start))) }
  }

  /** How far behind the quickest pictures the guest paints, in milliseconds. */
  get behind() {
    return Math.round(this.delay)
  }
}

function clamp(v: number, limit: number) {
  return Math.max(-limit, Math.min(limit, v))
}
