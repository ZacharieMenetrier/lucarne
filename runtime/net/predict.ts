// A guest's own actor answers at once: `actor.steer(player, this.walk)`.
//
// Everything else a guest sees has been to the host and back. The actor they steer would feel
// slow that way, so their machine runs its `walk` too, ahead of the host, with the buttons they
// hold now. The host still decides: it never hears where the actor is, only the buttons.
//
// - The guest counts its updates (ticks), and sends the buttons of each, the last few again in
//   every message: one lost changes nothing.
// - The host takes one tick per update, never more: a guest who sends faster moves no faster.
//   One that is not there in time is taken to hold what the one before did, and is not waited
//   for (`Ticks`).
// - Each picture says which tick it was made with and how the actor is then: where it is, its box,
//   its fields, the other actors in its way. The guest starts from that and runs the
//   ticks after it again (`Ahead`). When nothing unexpected happened it finds itself where it
//   was; otherwise what it shows slides to the right place in a few frames.
// - The picture says too how long before its turn the last tick came. The guest adds or skips
//   ticks to stay just early enough: earlier would only put the host's answer off.
//
// - It draws the actor itself, and plays its sounds, so a sword swings when it is pressed. Whether
//   it hit is a script's to say, on the host.
//
// The guest has no world: the maps' walls, and the boxes the host sent. Nothing else could be
// the same on both, so `walk` may read nothing else (the `steer` and `predict` phases). `draw()`
// may, on the host; on the guest that throws, and the actor is shown as the host drew it last.
// So is a field that cannot be sent: reading it throws, rather than give something else.

import { TICK_RATE } from '../game'
import { animationFrom, animationText, isAnimation, type AnimationText } from '../animation'
import { BUTTONS, Controls, Input } from '../input'
import { Box } from '../collision'
import { mapAt } from '../maps'
import { drawAhead, inPhase } from '../phase'
import type { Drawn, Picture } from '../pictures'
import { Player } from '../players'
import { recordCalls, screen, type Call } from '../screen'
import { placeFor } from '../sound/hearing'
import { takeAhead } from '../sound/sounds'
import { Sprite, findSprite } from '../sprites'
import { atUpdate } from '../time'
import { Camera, actorClasses, actorName, amongWalls, cornerOf, gameFrozen, pictureActor, shownAt, trackOf, wallsAround, type Actor, type WallBox } from '../world'

const STEP = 1000 / TICK_RATE
/** Ticks each message repeats: eight lost in a row (an eighth of a second) before one is missed. */
const REPEATED = 8
const ALL_BUTTONS = 0xfff
/** Ticks waiting on the host: more (its game was paused) are skipped, or the actor would answer that late from then on. */
const MAX_WAITING = 15
/** How far around the actor the other actors' boxes are sent, in pixels: further than it goes before the next picture. */
const WALLS_REACH = 64
/** What is shown reaches the right place with this time constant, in milliseconds, or at once from further than this, in pixels. */
const SLIDE_MS = 50
const JUMP = 32
/** Without a picture for this long (the host paused), the guest's actor waits too. */
const QUIET_MS = 250

/** The actor a player steers, as sent. */
interface Sent {
  /** Its creation order, its class's name, the method. */
  o: number
  a: string
  m: string
  x: number
  y: number
  b: [number, number, number, number, number] | null
  /** Its fields (see `Kind`), what kind the ones that are no plain value are, and how far its own clock is from the ticks. */
  f: Record<string, unknown>
  k: Record<string, Kind>
  n: number
  w: WallBox[]
  /** Frozen: it does not move. */
  z?: 1
  /** The camera follows it (1), or looks around it (2), moved by this offset. */
  c?: [1 | 2, number, number]
}

/** A field that is no plain value: an animation, a sprite, a player, a number JSON has not (Infinity) or undefined; or one that is not sent. */
type Kind = 'animation' | 'sprite' | 'player' | 'odd' | 'unsent'
type SpriteText = [string, number, number, number, boolean]

// --- The host's side -------------------------------------------------------------------------

/** What comes back the same from JSON: what a guest's machine can be given. */
function isPlain(v: unknown, depth = 0): boolean {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v !== 'object' || depth > 4) return false
  if (Array.isArray(v)) return v.every((x) => isPlain(x, depth + 1))
  return Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every((x) => isPlain(x, depth + 1))
}

/** An actor's own fields, declared values included. A function is left out: the guest has the same. */
function fieldsOf(actor: Actor): Pick<Sent, 'f' | 'k'> {
  const f: Sent['f'] = {}
  const k: Sent['k'] = {}
  const put = (name: string, kind: Kind, value: unknown) => {
    k[name] = kind
    f[name] = value
  }
  for (const [name, d] of Object.entries(Object.getOwnPropertyDescriptors(actor))) {
    const v = d.value
    if (!d.enumerable || typeof v === 'function') continue
    const anim = isAnimation(v) ? animationText(v, trackOf(actor)) : null
    if (d.get) put(name, 'unsent', 0)
    else if (isPlain(v)) f[name] = v
    else if (v === undefined || typeof v === 'number') put(name, 'odd', String(v))
    else if (anim) put(name, 'animation', anim)
    else if (v instanceof Sprite) put(name, 'sprite', [v.name, v.frame, v.x, v.y, v.flipX] satisfies SpriteText)
    else if (v instanceof Player) put(name, 'player', v.number)
    else put(name, 'unsent', 0)
  }
  return { f, k }
}

/** The actor a player steers, as it is after this update (made with `tick`), as text: '' when they steer none. */
export function steersText(p: Player, tick = 0): string {
  const s = p.steers
  const name = s && actorName(s.actor.constructor)
  if (!s || !name || s.actor.removed) return ''
  const k = trackOf(s.actor)
  const b = k.box
  const sent: Sent = { o: k.order, a: name, m: s.method, x: k.x, y: k.y, b: b && [b.x, b.y, b.width, b.height, b.slot], ...fieldsOf(s.actor), n: k.ticks() - tick, w: wallsAround(s.actor, WALLS_REACH) }
  if (k.frozen || gameFrozen()) sent.z = 1
  const c = p.camera
  if (c.target === s.actor) {
    const at = shownAt(c)
    sent.c = [c.aim ? 2 : 1, at.x - c.x, at.y - c.y]
  }
  return JSON.stringify(sent)
}

/** A guest's buttons, tick by tick, as the host takes them: one per update. */
export class Ticks {
  /** The last tick taken (-1: this guest sends none), what it held, and how many ticks early the newest was. */
  private used = -1
  private bits = 0
  private early = 0
  private newest = -1
  private readonly waiting = new Map<number, number>()
  /** Ticks taken before they came, and what they pressed once they did: a quick tap late still counts. */
  private readonly guessed = new Set<number>()
  private late = 0

  /** What a message says: the newest tick, then its buttons and those of the ones before. A guest could send anything. */
  hear(k: unknown) {
    if (!Array.isArray(k) || k.length < 2 || k.length > 1 + REPEATED || !k.every((v) => Number.isSafeInteger(v) && v >= 0)) return
    const [n, ...held] = k as number[]
    if (this.used < 0) this.used = n - 1
    if (n > this.newest) this.newest = n
    // Too many wait, or its count jumped: on from the newest. It gains no step, only loses some.
    if (this.newest - this.used > MAX_WAITING) {
      this.used = this.newest - 1
      this.guessed.clear()
      for (const t of this.waiting.keys()) if (t <= this.used) this.waiting.delete(t)
    }
    held.forEach((b, i) => {
      const t = n - i
      if (t > this.used) this.waiting.set(t, b & ALL_BUTTONS)
      else if (this.guessed.delete(t)) this.late |= b & ALL_BUTTONS & ~this.bits
    })
  }

  /** The buttons of this update (undefined: this guest sends no ticks). `quiet`: nothing came for a while, nothing is held. */
  take(quiet: boolean): number | undefined {
    if (this.used < 0) return undefined
    const t = ++this.used
    const b = this.waiting.get(t)
    this.waiting.delete(t)
    if (b === undefined) {
      this.guessed.add(t)
      this.guessed.delete(t - 60)
    }
    this.bits = quiet ? 0 : (b ?? this.bits)
    this.early = this.newest - t
    const taken = this.bits | this.late
    this.late = 0
    return taken
  }

  /** What a picture says of them: the tick it was made with, what it held, how early the newest was. */
  get said(): [number, number, number] | undefined {
    return this.used < 0 ? undefined : [this.used, this.bits, this.early]
  }
}

// --- The guest's side -------------------------------------------------------------------------

export class Ahead {
  /** Ticks are counted once the host has an actor for this guest to steer, until the visit ends. */
  private on = false
  private tick = 0
  private readonly held = new Map<number, number>()
  /** The time not yet counted as a tick, and when it was read. */
  private clock = 0
  private lastNow: number | null = null
  private elapsed = 0
  private alpha = 1
  private heardAt = 0
  /** Ticks to add (above 0) or skip (below), and how early the host said they came since the last time. */
  private owed = 0
  private early: number[] = []
  private settledAt = 0
  private sinceSkip = 0

  private key = ''
  private actor: Actor | null = null
  private sent: Sent | null = null
  private readonly controls = new Controls()
  private from = { x: 0, y: 0 }
  /** How far what is shown still is from where the actor is. */
  private off = { x: 0, y: 0 }
  private broken = false

  /** What it drew last, unless it must be drawn anew; null when only the host can draw it. */
  private calls: Call[] | null = null
  private stale = true
  private hostDraws = false
  /** The host's updates when tick 0 was taken. */
  private updates = 0
  /** The sounds heard at once, until the host sends them too. */
  private sounds: { name: string; tick: number }[] = []
  /** The players of the host's game, for its fields and `screen.viewer`: only who they are, and this one's buttons and camera. */
  private readonly seats = new Map<number, Player>()

  constructor(private readonly number: number) {}

  private player(n: number): Player {
    let p = this.seats.get(n)
    if (!p) this.seats.set(n, (p = new Player({ number: n, id: '', source: null }, new Input(), new Camera())))
    return p
  }

  /** Counts the time until `now`: how many ticks to run. `period` as in `Playout.at`. */
  due(now: number, period?: number): number {
    if (!this.on) return 0
    const since = this.lastNow === null ? 0 : Math.max(0, Math.min(now - this.lastNow, 100))
    this.lastNow = now
    this.elapsed += since
    if (now - this.heardAt > QUIET_MS) return 0
    // As the runner counts updates (`pace`): on a display they fall on evenly, whole frames.
    this.clock += period === undefined ? since : Math.round(since / period) * period
    const n = Math.floor((this.clock + 1e-6) / STEP)
    this.clock = Math.max(0, this.clock - n * STEP)
    this.alpha = period === STEP ? 1 : this.clock / STEP
    return n
  }

  /** Runs `n` ticks with these buttons. */
  run(n: number, bits: number) {
    for (let i = 0; i < n; i++) {
      // Skipped one at a time, what is shown going on meanwhile.
      if (this.owed < 0 && this.sinceSkip >= 4) {
        this.owed++
        this.sinceSkip = 0
        this.settledAt = this.tick
        const at = this.at()
        if (at) {
          this.slide(at.x - this.from.x, at.y - this.from.y)
          this.from = at
        }
      } else this.one(bits)
    }
    if (this.owed > 0 && n > 0) {
      const before = this.at()
      for (; this.owed > 0; this.owed--) this.one(bits)
      const at = this.at()
      if (before && at) this.slide(before.x - at.x, before.y - at.y)
      this.settledAt = this.tick
    }
  }

  private one(bits: number) {
    this.sinceSkip++
    this.held.set(++this.tick, bits)
    this.held.delete(this.tick - 600)
    this.step(this.tick, bits)
    // Heard the first time a tick runs, not when it runs again.
    for (const e of takeAhead()) {
      this.sounds.push({ name: e.sound.name, tick: this.tick })
      const { volume, pan } = placeFor(this.player(this.number), e.at)
      if (volume > 0) e.sound.sound(volume, pan)
    }
    while (this.sounds.length && this.sounds[0].tick < this.tick - 120) this.sounds.shift()
  }

  /** Was this sound, which the host's game played at `tick`, heard here already? Each counts once. */
  heard(name: string, tick: number): boolean {
    // The host may have taken a late press a few ticks after.
    let best = -1
    this.sounds.forEach((s, i) => {
      const off = Math.abs(s.tick - tick)
      if (s.name === name && off <= MAX_WAITING && (best < 0 || off < Math.abs(this.sounds[best].tick - tick))) best = i
    })
    if (best >= 0) this.sounds.splice(best, 1)
    return best >= 0
  }

  /** The last ticks, as each message says them (see `Ticks.hear`). */
  get message(): number[] | undefined {
    if (!this.on || !this.tick) return undefined
    const out = [this.tick]
    for (let t = this.tick; t > this.tick - REPEATED && t > 0; t--) out.push(this.held.get(t) ?? 0)
    return out
  }

  /** A picture came: the actor as the host has it, the tick it was made with, and the host's `time.ms`. */
  hear(text: string, said: [number, number, number] | undefined, now: number, ms = 0) {
    this.heardAt = now
    this.stale = true
    const used = said?.[0] ?? 0
    this.updates = Math.round(ms / STEP) - used
    if (!text) {
      this.actor = this.sent = null
      this.key = ''
    } else {
      this.on = true
      const s = JSON.parse(text) as Sent
      this.sent = s
      const before = this.at() ?? { x: s.x, y: s.y }
      this.build(s)
      if (this.actor) {
        this.set(s, used)
        this.controls.feed(0)
        this.controls.feed(said?.[1] ?? 0)
        if (said) for (let t = used + 1; t <= this.tick; t++) this.step(t, this.held.get(t) ?? 0)
        takeAhead()
        const at = this.at()
        if (at) this.slide(before.x - at.x, before.y - at.y)
      }
    }
    if (said) this.keepPace(said[0], said[2])
  }

  /** Adds or skips ticks, so that nearly all of them reach the host just before their turn. */
  private keepPace(used: number, early: number) {
    // Made before the last change was felt: it says nothing of it.
    if (used < this.settledAt || this.owed) return
    this.early.push(early)
    if (this.early.length > 120) this.early.shift()
    const late = this.early.slice(-30).sort((a, b) => a - b)
    const all = [...this.early].sort((a, b) => a - b)
    if (late.length >= 30 && late[1] < 0) this.owed = -late[1]
    else if (this.early.length >= 3 && late.at(-1)! < -1) this.owed = -late.at(-1)!
    else if (this.early.length === 120 && all[3] > 1) this.owed = 1 - all[3]
    if (this.owed) this.early = []
  }

  private build(s: Sent) {
    const key = `${s.o} ${s.a} ${s.m}`
    if (key === this.key) return
    this.key = key
    this.actor = null
    this.broken = this.hostDraws = false
    this.off = { x: 0, y: 0 }
    const Type = actorClasses().get(s.a)
    if (!Type) return
    this.guard(() => {
      this.actor = inPhase('picture', () => pictureActor(Type))
    })
  }

  private set(s: Sent, used: number) {
    const a = this.actor!
    const k = trackOf(a)
    // Its clock goes by the ticks (see `step`), not by this machine's updates.
    k.running = false
    k.ran = s.n + used
    a.x = s.x
    a.y = s.y
    this.from = { x: s.x, y: s.y }
    a.box = s.b && new Box(...s.b)
    for (const [name, v] of Object.entries(s.f)) {
      const value = (v: unknown) => Object.defineProperty(a, name, { value: v, writable: true, enumerable: true, configurable: true })
      const kind = s.k[name]
      const art = kind === 'animation' || kind === 'sprite' ? findSprite((v as string[])[0])?.art : null
      if (kind === undefined) value(v)
      else if (kind === 'odd') value(v === 'undefined' ? undefined : Number(v))
      else if (kind === 'player') value(this.player(v as number))
      else if (kind === 'animation' && art) value(animationFrom(art, v as AnimationText, k))
      else if (kind === 'sprite' && art) {
        const [, frame, x, y, flipX] = v as SpriteText
        value(new Sprite(art, frame, x, y, flipX))
      } else {
        Object.defineProperty(a, name, {
          enumerable: true,
          configurable: true,
          get() {
            throw new Error(`this.${name}, which is not sent to the guest who steers`)
          },
          set: value,
        })
      }
    }
  }

  private step(tick: number, bits: number) {
    this.stale = true
    this.controls.feed(bits)
    this.player(this.number).input.feed({ buttons: BUTTONS.filter((_, i) => bits & (1 << i)) })
    const a = this.actor
    const s = this.sent
    if (!a || !s || s.z) return
    const k = trackOf(a)
    k.ran = s.n + tick - 1
    this.from = { x: a.x, y: a.y }
    const fn = (a as unknown as Record<string, (c: Controls) => void>)[s.m]
    this.guard(() => inPhase('predict', () => amongWalls(s.w, () => fn.call(a, this.controls))))
    k.ran = s.n + tick
  }

  /** What the actor draws now; null when its `draw()` needs the host's world. */
  private drawing(): Call[] | null {
    const a = this.actor
    if (!a?.draw || this.hostDraws) return null
    if (!this.stale) return this.calls
    this.stale = false
    const calls: Call[] = []
    try {
      atUpdate(this.updates + this.tick, () => drawAhead(() => recordCalls(calls, this.player(this.number), () => a.draw!())))
      return (this.calls = calls)
    } catch (err) {
      this.hostDraws = true
      console.warn(`${this.sent?.a}: the guest who steers it sees it drawn late, as the host draws it: ${(err as Error).message}.`)
      return null
    }
  }

  /** Running ahead never ends a visit: what fails here leaves the actor as the host shows it. */
  private guard(fn: () => void) {
    if (this.broken) return
    try {
      fn()
    } catch (err) {
      this.broken = true
      this.actor = null
      console.error(`${this.sent?.a}.${this.sent?.m}() failed ahead of the host: this guest sees its actor move when the host answers.`, err)
    }
  }

  private at(): { x: number; y: number } | null {
    return this.actor && { x: this.actor.x, y: this.actor.y }
  }

  private slide(dx: number, dy: number) {
    this.off.x += dx
    this.off.y += dy
    if (Math.hypot(this.off.x, this.off.y) <= JUMP) return
    this.off = { x: 0, y: 0 }
    this.from = this.at() ?? this.from
  }

  /** The picture to paint, with the actor where this machine has it, and the camera with it. `newest`: the last picture that came. */
  show(shown: { picture: Picture; alpha: number }, newest: Picture | null): { picture: Picture; alpha: number } {
    const fade = Math.exp(-this.elapsed / SLIDE_MS)
    this.elapsed = 0
    this.off.x *= fade
    this.off.y *= fade
    const at = this.at()
    const s = this.sent
    if (!at || !s) return shown
    const { picture, alpha } = shown
    const x = this.from.x + (at.x - this.from.x) * this.alpha + this.off.x
    const y = this.from.y + (at.y - this.from.y) * this.alpha + this.off.y
    const there = picture.actors.find((d) => d.order === s.o)
    // Drawn here; else the host's newest drawing, not held back as the others are.
    const drawn = newest?.actors.find((d) => d.order === s.o) ?? there
    if (!drawn) return shown
    const mine: Drawn = { ...drawn, calls: this.drawing() ?? drawn.calls, x, y, fx: x, fy: y }
    const actors = [...picture.actors.filter((d) => d.order !== s.o), mine].sort((a, b) => a.order - b.order)
    let camera = picture.camera
    // Where this player hears from (see `one`).
    const ears = this.player(this.number).camera
    ears.x = camera.x
    ears.y = camera.y
    ears.inMap = null
    if (s.c) {
      const [how, ox, oy] = s.c
      let look = { x, y }
      if (how === 2) {
        // Its look is the host's to run: the camera keeps its place beside the actor.
        const was = there ?? drawn
        const c = picture.camera
        look = {
          x: c.fx + (c.x - c.fx) * alpha - ox + screen.width / 2 + x - (was.fx + (was.x - was.fx) * alpha),
          y: c.fy + (c.y - c.fy) * alpha - oy + screen.height / 2 + y - (was.fy + (was.y - was.fy) * alpha),
        }
      }
      const m = mapAt(x, y)
      const to = cornerOf(look, m)
      ears.x = to.x
      ears.y = to.y
      ears.inMap = m?.name ?? null
      camera = { x: to.x + ox, y: to.y + oy, fx: to.x + ox, fy: to.y + oy }
    }
    return { picture: { ...picture, actors, camera }, alpha }
  }
}
