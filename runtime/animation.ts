// Animations: a sprite and its own clock, for when timing matters.
//
// Drawing a sprite plays it in a loop by itself (`screen.sprite(sprite('coin'), 0, 0)`). An
// animation is for switching what plays and waiting on it:
//
//   body = animation(sprite('hero-idle'))                  // a field of the hero
//   this.body.play(sprite('hero-walk'))                     // in a script: switch
//   yield this.body.play(sprite('hero-attack'))             // …and wait until it played once
//   yield this.body.shows(1, sprite('hero-walk'))           // wait for that frame (a footstep)
//   screen.sprite(this.body, 0, 0)                          // in draw()
//
// Its frame is computed when read, from how long it has played: never advanced by an update,
// so `draw()` reads it without changing anything, and a frame shorter than an update is never
// missed by `shows()`. An animation plays on the clock of whoever makes it: an actor's holds
// still while that actor is frozen (see `frozen` in world.ts); a service's always plays.

import { currentPhase } from './phase'
import { TICK_RATE } from './game'
import { Waiting, ownerState, type OwnerState, type Task, type Waitable } from './scripts'
import { Sprite } from './sprites'
import { currentUpdate, time } from './time'

export interface AnimationOptions {
  /** 1 normal, 2 twice as fast, 0 holds the frame. */
  speed?: number
}

export interface Animation {
  /** What it plays now. */
  readonly sprite: Sprite
  /** The frame to show now, from 0. */
  readonly frame: number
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
  /** Where a point of what it plays is, at the frame it shows (see `Sprite.point`). */
  point(name: string): Readonly<{ x: number; y: number }>
}

/** Whose clock it plays on: its owner's, the game's (`time.ms`), or none (the editor's pictures). */
type Clock = OwnerState | 'game' | 'still'

class Playing implements Animation {
  sprite: Sprite
  private _speed = 1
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
    this.sprite = s
    this._speed = checkSpeed(speed)
    this.anchorAt = this.now()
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
    return this.sprite.frameAt(this.position())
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
    if (s !== this.sprite) {
      this.sprite = s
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

  point(name: string) {
    return this.sprite.point(name, this.frame)
  }

  shows(frame: number, s?: Sprite): Waitable {
    const of = s ?? this.sprite
    if (!Number.isInteger(frame) || frame < 0 || frame >= of.frames) throw new Error(`shows(${frame}): ${of.name} has ${of.frames} frame${of.frames === 1 ? '' : 's'}, from 0.`)
    return new FrameBegins(this, frame, s ?? null)
  }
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
    return `play ${this.anim.sprite.name}`
  }
}

/** Until a frame begins: found from positions, so a frame shorter than an update is never missed. */
class FrameBegins extends Waiting {
  private from = 0
  private playId = 0
  constructor(
    private readonly anim: Playing,
    private readonly frame: number,
    private readonly of: Sprite | null,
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
    if (this.of && a.sprite !== this.of) {
      this.from = to
      return false
    }
    const s = a.sprite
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

/** Is it an animation (for `screen.sprite`)? */
export function isAnimation(v: unknown): v is Animation {
  return v instanceof Playing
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
