// Animations: what plays over time. A sprite never plays by itself (see sprites.ts): a coin
// that spins has an animation, its clock, and a place.
//
//   body = animation(sprite('hero-idle'))                  // a field of the hero
//   this.body.play(sprite('hero-walk'))                     // in a script: switch
//   yield this.body.play(sprite('hero-attack'))             // …and wait until it played once
//   yield this.body.shows(1, sprite('hero-walk'))           // wait for that frame (a footstep)
//   this.body.flipX = input.x < 0                           // where it is: x, y, flipX
//   screen.sprite(this.body.sprite)                         // in draw(): the frame it shows, there
//
// `anim.sprite` is a sprite like any other: its boxes and points are the ones of the frame it
// shows, where it is (`this.body.sprite.box('hurt')`, `this.body.sprite.point('hand')`).
//
// Its frame is computed when read, from how long it has played: never advanced by an update,
// so `draw()` reads it without changing anything, and a frame shorter than an update is never
// missed by `shows()`. An animation plays on the clock of whoever makes it: an actor's holds
// still while that actor is frozen (see `frozen` in world.ts); a service's always plays.

import { currentPhase } from './phase'
import { Waiting, ownerState, type OwnerState, type Task, type Waitable } from './scripts'
import { Sprite, findSprite, type Art } from './sprites'
import { TICK_RATE, currentUpdate, time } from './time'

export interface AnimationOptions {
  /** 1 normal, 2 twice as fast, 0 holds the frame. */
  speed?: number
}

export interface Animation {
  /** The frame it shows now, where it is: what `screen.sprite()` draws. */
  readonly sprite: Sprite
  /** The frame it shows now, from 0. */
  readonly frame: number
  /** Where its sprite's origin goes, around its owner (an actor's feet): (0, 0) at first. */
  x: number
  y: number
  /** Mirrored left to right, around its sprite's origin. */
  flipX: boolean
  /** 1 normal, 2 twice as fast, 0 holds the frame. Changing it never makes the animation jump. */
  speed: number
  /**
   * Plays `s` from its first frame (nothing changes when it plays already, so calling it every
   * update is fine). Yield it to wait until `s` has played once from here: the animation keeps
   * looping after that, until something else plays.
   */
  play(s: Sprite, options?: AnimationOptions): Waitable
  /** Yield it to wait until frame `frame` (of `s`, else of what plays) begins. */
  shows(frame: number, s?: Sprite): Waitable
}

/** Whose clock it plays on: its owner's, the game's (`time.ms`), or none (the editor's pictures). */
type Clock = OwnerState | 'game' | 'still'

class Playing implements Animation {
  /** What it plays. */
  art: Art
  private _speed = 1
  private _x = 0
  private _y = 0
  private _flipX = false
  /** The last picture given, kept while nothing changes (draw() reads it every update). */
  private shown: Sprite | null = null
  /** Where the clock and the animation were when the speed or the sprite last changed. */
  private anchorAt: number
  private anchorPos = 0
  /** Counts the plays of another sprite: a wait on one play ends when another replaces it. */
  playId = 0
  /** The update the last play replaced the sprite in. */
  replacedAt = -1

  constructor(
    s: Sprite,
    private readonly clock: Clock,
    speed: number,
  ) {
    this.art = s.art
    this._speed = checkSpeed(speed)
    this.anchorAt = this.now()
  }

  get sprite(): Sprite {
    const f = this.frame
    const s = this.shown
    if (s && s.art === this.art && s.frame === f && s.x === this._x && s.y === this._y && s.flipX === this._flipX) return s
    return (this.shown = new Sprite(this.art, f, this._x, this._y, this._flipX))
  }

  get x(): number {
    return this._x
  }
  set x(v: number) {
    checkChanging('setting x')
    this._x = checkPlace(v, 'x')
  }
  get y(): number {
    return this._y
  }
  set y(v: number) {
    checkChanging('setting y')
    this._y = checkPlace(v, 'y')
  }
  get flipX(): boolean {
    return this._flipX
  }
  set flipX(v: boolean) {
    checkChanging('setting flipX')
    if (typeof v !== 'boolean') throw new Error(`An animation's flipX is true or false, not ${String(v)}.`)
    this._flipX = v
  }

  now(): number {
    const c = this.clock
    return c === 'game' ? time.ms : c === 'still' ? 0 : (c.ticks() * 1000) / TICK_RATE
  }

  /** How far it has played, in milliseconds of its sprite. */
  position(): number {
    return this.anchorPos + (this.now() - this.anchorAt) * this._speed
  }

  get frame(): number {
    return this.art.frameAt(this.position())
  }

  get speed(): number {
    return this._speed
  }

  set speed(v: number) {
    checkChanging('setting speed')
    v = checkSpeed(v)
    if (v === this._speed) return
    // Re-anchored: what has played stays, only the rate changes.
    this.anchorPos = this.position()
    this.anchorAt = this.now()
    this._speed = v
  }

  play(s: Sprite, options?: AnimationOptions): Waitable {
    checkChanging('play()')
    if (!(s instanceof Sprite)) throw new Error('play() takes a sprite: anim.play(sprite(\'hero-walk\')).')
    if (options?.speed !== undefined) this.speed = options.speed
    const d = s.duration
    if (s.art !== this.art) {
      this.art = s.art
      this.anchorPos = 0
      this.anchorAt = this.now()
      this.playId++
      this.replacedAt = currentUpdate()
      return new PlayedOnce(this, this.playId, d)
    }
    // Playing already: until the end of the pass under way.
    const p = this.position()
    return new PlayedOnce(this, this.playId, d > 0 ? Math.floor(p / d) * d + d : p)
  }

  shows(frame: number, s?: Sprite): Waitable {
    if (s !== undefined && !(s instanceof Sprite)) throw new Error('shows(frame, s): s is a sprite: shows(1, sprite(\'hero-walk\')).')
    const of = s?.art ?? this.art
    if (!Number.isInteger(frame) || frame < 0 || frame >= of.frames) throw new Error(`shows(${frame}): ${of.name} has ${of.frames} frame${of.frames === 1 ? '' : 's'}, from 0.`)
    return new FrameBegins(this, frame, s?.art ?? null)
  }
}

function checkPlace(v: number, name: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`An animation's ${name} is a number, not ${String(v)}.`)
  return v
}

function checkSpeed(v: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`An animation's speed is a number, 0 or more (0 holds the frame), not ${v}.`)
  return v
}

/** Changing an animation is changing the game: never while drawing. */
function checkChanging(what: string) {
  const p = currentPhase()
  if (p === 'draw' || p === 'ui') throw new Error(`${what} during draw: draw() and ui() only draw. Play animations in a script.`)
  if (p === 'condition') throw new Error(`${what} in an until() condition: an until() condition only reads.`)
}

/** Until a sprite played once from a `play()`, or another play replaced it. */
class PlayedOnce extends Waiting {
  constructor(
    private readonly anim: Playing,
    private readonly playId: number,
    private readonly until: number,
  ) {
    super()
  }
  ready() {
    if (this.anim.playId !== this.playId) return this.anim.replacedAt < currentUpdate()
    return this.anim.position() >= this.until
  }
  label() {
    return `play ${this.anim.art.name}`
  }
}

/** Until a frame begins: found from positions, so a frame shorter than an update is never missed. */
class FrameBegins extends Waiting {
  private from = 0
  private playId = 0
  constructor(
    private readonly anim: Playing,
    private readonly frame: number,
    private readonly of: Art | null,
  ) {
    super()
  }
  begin(_t: Task) {
    this.from = this.anim.position()
    this.playId = this.anim.playId
  }
  ready() {
    const a = this.anim
    if (a.playId !== this.playId) {
      // Another sprite plays, from its first frame: its frame 0 begins at 0, which counts.
      this.playId = a.playId
      this.from = -1e-9
    }
    const to = a.position()
    if (this.of && a.art !== this.of) {
      this.from = to
      return false
    }
    const s = a.art
    let start = 0
    for (let i = 0; i < this.frame; i++) start += s.durations[i]
    const d = s.duration
    if (d <= 0) return false
    // The last time frame n began, at or before now: did it begin since the wait started?
    const k = Math.floor((to - start) / d)
    const began = k * d + start
    return began >= 0 && began > this.from && began <= to
  }
  label() {
    return `shows ${this.frame}`
  }
}

/**
 * An animation playing `s`, on the clock of the actor or service that makes it (a field,
 * create(), a script): an actor's holds still while it is frozen. Make it in a field or a method.
 */
export function animation(s: Sprite, options?: AnimationOptions): Animation {
  const p = currentPhase()
  if (p === 'top-level') throw new Error('animation() at the top of a file: create an animation in a field or a method.')
  if (!(s instanceof Sprite)) throw new Error('animation() takes a sprite: animation(sprite(\'hero-idle\')).')
  // Who makes it decides its clock: an actor's stops while it is frozen. Engine code and tests
  // have no owner: the game's.
  const clock: Clock = p === 'picture' ? 'still' : (ownerState() ?? 'game')
  return new Playing(s, clock, options?.speed ?? 1)
}

/** Is it an animation (for the AI handle, which shows what it plays)? */
export function isAnimation(v: unknown): v is Animation {
  return v instanceof Playing
}

/** @internal An animation as sent online: what it plays, how, and where it is in it (see net/state.ts). */
export type AnimationState = [art: string, speed: number, x: number, y: number, flipX: number, anchorPos: number, anchorAt: number, playId: number]

/** @internal What an animation is now, to send. */
export function animationState(a: Animation): AnimationState {
  const p = a as unknown as { art: Art; _speed: number; _x: number; _y: number; _flipX: boolean; anchorPos: number; anchorAt: number; playId: number }
  return [p.art.name, p._speed, p._x, p._y, p._flipX ? 1 : 0, p.anchorPos, p.anchorAt, p.playId]
}

/**
 * @internal An animation as the server has it: `into` set so (it stays the same object), or a
 * new one on `owner`'s clock (the game's without one). Null when its sprite is not in this game.
 */
export function animationFrom(s: AnimationState, into: unknown, owner: OwnerState | null): Animation | null {
  const art = findSprite(s[0])?.art
  if (!art) return null
  const a = (into instanceof Playing ? into : new Playing(findSprite(s[0])!, owner ?? 'game', 1)) as unknown as { art: Art; _speed: number; _x: number; _y: number; _flipX: boolean; anchorPos: number; anchorAt: number; playId: number }
  a.art = art
  a._speed = s[1]
  a._x = s[2]
  a._y = s[3]
  a._flipX = s[4] === 1
  a.anchorPos = s[5]
  a.anchorAt = s[6]
  a.playId = s[7]
  return a as unknown as Animation
}
