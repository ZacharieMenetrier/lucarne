// Runs a game: a fixed-step loop (60 updates per second of the world's actors) and, on
// each displayed frame, the world drawn between its last two updates (see world.ts). Used
// by the editor, not by games. Only one game runs at a time.
//
// The game shows the same world everywhere: its width × height in game pixels (the screen's,
// set by `loadGame`). The runner scales it up by the largest whole number that fits the space it is given (see
// `fit`), and the canvas gets the display's own pixels. What is left around is the
// editor's black bars.
//
// An update waits for the scripts it wakes (see scripts.ts), so updates are async: they run
// one after the other, never two at once, whoever asks for them (the loop, `step`).

import { TICK_RATE, type GameConfig } from './game'
import { forceInput, listenInput, sampleInput, type Button } from './input'
import { attachScreen, screen } from './screen'
import { makeSounds, quietSounds, stopSounds } from './sounds'
import { wakeScripts } from './scripts'
import { tickTime } from './time'
import { drawWorld, updateWorld } from './world'

const STEP = 1000 / TICK_RATE
/** After a long stall (hidden tab, breakpoint), catch up at most this many updates. */
const MAX_CATCH_UP = 5
/*
 * When updates cannot keep up (a large game on a slow computer), the game slows down
 * rather than stutter: a frame starts no more updates once its own took an update's time
 * (STEP), and the time still owed is dropped. Catching it up instead would make the next
 * frame longer, which owes even more: frames of five updates each, the game at full speed
 * but shown at 10 frames per second. Dropped, every frame still shows one update: the
 * game runs slower, smoothly. A display slower than the updates (30 Hz) still gets two
 * per frame, as long as they are quick.
 */
/** Display periods on which updates fall evenly: 60, 120, 180 and 240 Hz. */
const EVEN_PERIODS = [1, 2, 3, 4].map((k) => STEP / k)
/**
 * How far the measured period may be from one of them: a display at 59.94 Hz still counts,
 * one at 58.5 Hz does not (counting it would make the game run 2.5% fast).
 */
const PERIOD_TOLERANCE = 0.01
/**
 * Frames over which the display's period is measured. Timestamps jitter by up to a
 * millisecond; averaged over 60 frames, that is under 1% even at 240 Hz (see
 * PERIOD_TOLERANCE).
 */
const PERIOD_FRAMES = 60

export class Runner {
  readonly width: number
  readonly height: number
  private frame = 0
  /** Changes whenever the loop is paused, resumed or stopped: a frame of an older loop stops. */
  private generation = 0
  /** The updates asked for, one after the other. */
  private work: Promise<unknown> = Promise.resolve()
  private last = 0
  private lag = 0
  private _paused = false
  private started = false
  private stopped = false
  private _scale = 1
  /** Durations of the last displayed frames, in milliseconds. */
  private readonly frameTimes: number[] = []
  /** How far the displayed frame is between the last two updates (0 to 1). */
  private alpha = 0
  /** The display's period, when updates fall on it evenly (see `pace`). */
  private period: number | undefined
  /** How long updates, drawing and frames take, in milliseconds (averaged). */
  readonly timings = { update: 0, draw: 0, frame: 0 }

  constructor(
    private readonly config: GameConfig,
    readonly canvas: HTMLCanvasElement,
    /** Called when the game's code throws; the game is stopped. */
    private readonly onError: (err: unknown) => void,
  ) {
    this.width = screen.width
    this.height = screen.height
    canvas.width = this.width
    canvas.height = this.height
  }

  /** The game's own draw (its background), for whoever draws the world again. */
  get draw() {
    return () => this.config.draw?.()
  }

  /** The game's UI, for whoever draws the world again. */
  get ui() {
    return () => this.config.ui?.()
  }

  get paused() {
    return this._paused
  }

  /** Display pixels per game pixel. */
  get scale() {
    return this._scale
  }

  /**
   * Fits the game in a space of that many display pixels: the largest whole scale that
   * fits (at least 1). Resizes the canvas to the game times that scale, and shows the
   * game again if it is running (a resized canvas is blank, and a paused game shows nothing).
   */
  fit(displayWidth: number, displayHeight: number) {
    const scale = Math.max(1, Math.floor(Math.min(displayWidth / this.width, displayHeight / this.height)))
    if (scale === this._scale && this.canvas.width === this.width * scale) return
    this._scale = scale
    this.canvas.width = this.width * scale
    this.canvas.height = this.height * scale
    if (!this.started || this.stopped) return
    attachScreen(this.canvas, scale)
    this.present()
  }

  start() {
    this.started = true
    attachScreen(this.canvas, this._scale)
    listenInput(true)
    if (typeof window !== 'undefined') window.addEventListener('unhandledrejection', this.onRejection)
    makeSounds()
    if (!this.guard(() => this.config.start?.())) return
    // A first frame right away, so the screen is never blank (even if paused at once).
    if (!this.present()) return
    this.last = performance.now()
    this.schedule()
  }

  pause() {
    if (this.stopped || this._paused) return
    this._paused = true
    this.generation++
    cancelAnimationFrame(this.frame)
    listenInput(false)
    stopSounds()
  }

  resume() {
    if (this.stopped || !this._paused) return
    this._paused = false
    listenInput(true)
    this.last = performance.now()
    this.lag = 0
    this.generation++
    this.schedule()
  }

  stop() {
    if (this.stopped) return
    this.stopped = true
    this.generation++
    cancelAnimationFrame(this.frame)
    if (typeof window !== 'undefined') window.removeEventListener('unhandledrejection', this.onRejection)
    listenInput(false)
    stopSounds()
    attachScreen(null)
  }

  /**
   * Runs `count` updates at once, with these buttons held instead of the player's, then
   * shows the result. The game stays paused: a script drives it, update by update, the
   * same way every time (the AI handle, tests). Its sounds are not heard, only listed
   * (`heardSounds`): played all at once, they would be noise.
   */
  step(count: number, buttons: Iterable<Button> = []): Promise<void> {
    if (this.stopped) return Promise.resolve()
    this.pause()
    return this.queue(async () => {
      if (this.stopped) return
      forceInput(buttons)
      quietSounds(true)
      try {
        for (let i = 0; i < count; i++) if (!(await this.update())) return
      } finally {
        forceInput(null)
        quietSounds(false)
      }
      this.alpha = 1
      this.present()
    })
  }

  /** Runs `fn` once the work asked for before it is done. */
  private queue(fn: () => Promise<void>): Promise<void> {
    const done = this.work.then(fn)
    this.work = done.catch(() => {})
    return done
  }

  /** Asks for the next displayed frame, in the loop as it is now. */
  private schedule() {
    const generation = this.generation
    this.frame = requestAnimationFrame((time) => void this.queue(() => this.loop(time, generation)))
  }

  private async loop(time: number, generation: number) {
    // Paused, resumed or stopped since: that loop is over.
    const current = () => generation === this.generation
    if (!current()) return
    average(this.timings, 'frame', time - this.last)
    this.lag = Math.min(this.pace(this.lag, time - this.last), STEP * MAX_CATCH_UP)
    this.last = time
    const start = performance.now()
    // A hair under a whole update counts: three thirds of one may round just below it.
    while (this.lag >= STEP - 1e-6) {
      if (performance.now() - start >= STEP) {
        // Behind (see above): what is owed is dropped, the part of an update kept.
        this.lag %= STEP
        break
      }
      this.lag -= STEP
      if (!(await this.update()) || !current()) return
    }
    // On a 60 Hz display each frame shows exactly one update: show it as it is, rather
    // than between it and the one before (which only adds a frame of delay).
    this.alpha = this.period === STEP ? 1 : Math.min(1, Math.max(0, this.lag / STEP))
    if (!this.present()) return
    this.schedule()
  }

  /** One update: the scripts it wakes, then the world. False if the game failed. */
  private async update() {
    const start = performance.now()
    sampleInput()
    try {
      await wakeScripts()
    } catch (err) {
      this.fail(err)
      return false
    }
    // A script that failed stopped the game (see `onRejection`).
    if (this.stopped) return false
    let ran = true
    if (!this.guard(() => (ran = updateWorld()))) return false
    tickTime(ran)
    average(this.timings, 'update', performance.now() - start)
    return true
  }

  /** Draws the world as it is shown on this frame. False if the game failed. */
  private present() {
    const start = performance.now()
    const ok = this.guard(() => drawWorld(this.alpha, this.draw, this.ui))
    average(this.timings, 'draw', performance.now() - start)
    return ok
  }

  /**
   * The time owed to updates after a frame that took `delta` milliseconds.
   *
   * Browsers report frame times with up to a millisecond of jitter. At 120 Hz an update is
   * due every other frame, and that jitter sometimes moves one a frame early or late: a
   * position stays on screen for 1 frame then 3 instead of 2 and 2, and moving actors
   * hitch. So when the display's rate divides the update rate (60, 120, 180, 240 Hz), each
   * frame counts as exactly a whole number of the display's periods: updates fall on a
   * steady beat. At other rates (144 Hz) no beat is steady, and the measured time is used.
   */
  private pace(lag: number, delta: number) {
    const times = this.frameTimes
    times.push(delta)
    if (times.length > PERIOD_FRAMES) times.shift()
    // The average cancels the jitter out (a frame that ends late makes the next one short).
    // Dropped frames, far from the median, are left out of it.
    const median = [...times].sort((a, b) => a - b)[times.length >> 1]
    const usual = times.filter((t) => Math.abs(t - median) < median / 2)
    const measured = usual.reduce((a, b) => a + b, 0) / usual.length
    const period = EVEN_PERIODS.find((p) => Math.abs(measured - p) < p * PERIOD_TOLERANCE)
    this.period = period
    if (period === undefined) return lag + delta
    // Whole periods only, the lag included, so rounding errors never shift the beat.
    return Math.round((lag + Math.round(delta / period) * period) / period) * period
  }

  /** Runs a piece of the game's code; on error, stops the game and reports it. */
  private guard(fn: () => void) {
    try {
      fn()
      return true
    } catch (err) {
      this.fail(err)
      return false
    }
  }

  private fail(err: unknown) {
    if (this.stopped) return
    this.stop()
    this.onError(err)
  }

  /**
   * A script that throws rejects its promise, which nobody awaits (an actor starts a script
   * and goes on): the browser reports it here, and the game stops on it like any error.
   */
  private onRejection = (e: PromiseRejectionEvent) => {
    e.preventDefault()
    this.fail(e.reason)
  }
}

/** Keeps a running average of the last second or so (at 60 to 144 frames per second). */
function average(timings: Record<string, number>, key: string, value: number) {
  timings[key] = timings[key] === 0 ? value : timings[key] * 0.95 + value * 0.05
}
