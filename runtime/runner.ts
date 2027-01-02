// Runs a game: a fixed-step loop (60 updates per second) and, on each displayed frame, the
// world drawn between its last two updates (see world.ts). Used by the editor, not by games.
// Only one game runs at a time.
//
// The game shows the same world everywhere: its width × height in game pixels (the screen's,
// set by `loadGame`). The runner scales it up by the largest whole number that fits the space
// it is given (see `fit`), and the canvas gets the display's own pixels, painted by WebGL2
// (see frame.ts). What is left around is the editor's black bars.
//
// Updates are synchronous: scripts wake and run to their next wait inside the update (see
// scripts.ts), and an error is thrown where it happens. The one asynchronous step is a
// restart (`game.restart()`): between two updates, the runner starts the game again, which
// imports its code anew.

import { drawGame, emptyWorld, updateGame } from './engine'
import { sendSnapshots, setWatcher, shutdownNet, type Guesting, type Watcher } from './net/net'
import { attachScreen, painterOf } from './frame'
import type { Painter } from './paint'
import { TICK_RATE } from './time'
import { placeSprites, setMachine } from './world'
import { resetMaps } from './maps'
import { LETTER_BUTTONS, checkButton, forceInput, listenInput, sampleInput, type Button, type Device, type Held, type Input } from './input'
import { nextSeed } from './random'
import { renewAudio } from './sound/audio'
import { restartWanted, setScriptsInert } from './scripts'
import { makeSounds, quietSounds, stopSounds } from './sound/sounds'
import { feelLocal, stopRumble } from './rumble'
import { hearLocal } from './sound/hearing'
import { muteMusic, stopMusic } from './sound/music'
import { playerNumbered } from './players'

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

export class Runner implements Watcher {
  readonly width: number
  readonly height: number
  private frame = 0
  /** Changes whenever the loop is paused, resumed or stopped: a frame of an older loop stops. */
  private generation = 0
  /** The game starting again (`game.restart()`), until it has. */
  private restarting: Promise<void> | null = null
  /** The seed the game runs with now (see random.ts). */
  private _seed: number
  private last = 0
  private lag = 0
  private _paused = false
  /** The game has loaded: until then it can be paused, resumed and fitted, but runs and shows nothing. */
  private started = false
  private stopped = false
  private _scale = 1
  /** What paints the canvas: WebGL2 (see frame.ts), made when the game first starts. */
  private painter: Painter | null = null
  /** Durations of the last displayed frames, in milliseconds, and the same sorted (see `pace`). */
  private readonly frameTimes: number[] = []
  private readonly sortedTimes: number[] = []
  /** What stopped the game, once it failed (see `step`). */
  private failure: { error: unknown } | null = null
  /** How far the displayed frame is between the last two updates (0 to 1). */
  private alpha = 0
  /** The display's period, when updates fall on it evenly (see `pace`). */
  private period: number | undefined
  /** How long updates, drawing and frames take, in milliseconds (averaged). */
  readonly timings = { update: 0, draw: 0, frame: 0 }
  /** This machine shows another's game (see net.ts), or null. */
  private guesting: Guesting | null = null
  /** As a guest: how far the displayed frame is between this machine's own last two updates (0 to 1). */
  private mine = 1
  /**
   * The page goes away (closed, reloaded): guests and the host hear a goodbye now. A browser
   * drops its connections without a word, and the other side would wait out a silence.
   */
  private readonly leaving = () => shutdownNet()

  constructor(
    readonly canvas: HTMLCanvasElement,
    /** Called when the game's code throws; the game is stopped. */
    private readonly onError: (err: unknown) => void,
    /** Starts the game from scratch with a seed: steps 1 to 7 of engine.ts (`playGame`). */
    private readonly boot: (seed: number) => Promise<void>,
    seed: number,
    /** The game's screen, in game pixels (`screenSize` of its settings). */
    size: { width: number; height: number },
  ) {
    this._seed = seed >>> 0
    this.width = size.width
    this.height = size.height
    canvas.width = this.width
    canvas.height = this.height
  }

  /** The seed the game runs with now. */
  get seed() {
    return this._seed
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
    attachScreen(this.painter, scale)
    this.present()
  }

  /** Starts the game (steps 1 to 8): resolves once its first frame is drawn, or it failed. */
  async start(): Promise<void> {
    // Before the game's first update: a `net.join()` in a `create()` joins through this runner.
    // A start that fails or is stopped lets it go (`stop`).
    setWatcher(this)
    window.addEventListener('pagehide', this.leaving)
    try {
      // Without WebGL2 the game cannot be shown: it says so before it starts.
      this.painter ??= painterOf(this.canvas)
      await this.boot(this._seed)
    } catch (err) {
      this.fail(err)
      return
    }
    if (this.stopped) return
    this.started = true
    attachScreen(this.painter, this._scale)
    listenInput(this._paused ? null : this.surface)
    // A new audio context: if Safari's sound died since the last one, it plays again (audio.ts).
    renewAudio()
    makeSounds()
    // A first frame right away, so the screen is never blank (even if paused at once).
    if (!this.present()) return
    this.last = performance.now()
    if (!this._paused) this.schedule()
  }

  /** The game's screen, for the pointers: the canvas and the game's size. */
  private get surface() {
    return { canvas: this.canvas, width: this.width, height: this.height }
  }

  /** Is this machine showing another's game (as a guest online)? */
  get watching() {
    return this.guesting !== null
  }

  /** The host's last picture, while this machine shows another's game. */
  get shownPicture() {
    return this.guesting?.picture ?? null
  }

  /**
   * This machine joined another's game: its own game stops, and it shows its copy of the
   * server's world (net/replica.ts), drawn here, and sends its buttons. When the visit ends, its
   * game starts again.
   */
  watch(view: Guesting) {
    this.generation++
    cancelAnimationFrame(this.frame)
    stopSounds()
    stopRumble()
    stopMusic()
    // The game's code, sprites, fonts, maps and sounds stay: the copy of the server's world is made of them.
    emptyWorld()
    // This machine is a guest's from now on: what it spawns lives here, under its player's
    // number, and the game is the server's to start again.
    setMachine(view.number)
    setScriptsInert(true)
    // The host's maps are shown, without the copies and changes this game made (see `showWorld`).
    resetMaps()
    placeSprites()
    this.guesting = view
    this._paused = false
    listenInput(this.surface)
    view.onEnd = () => {
      if (this.guesting !== view) return
      this.guesting = null
      if (!this.stopped) this.restart()
    }
    const generation = this.generation
    let last = 0
    const frame = (time: number) => {
      if (generation !== this.generation || this.guesting !== view) return
      // The display's period too: on one that updates fall on evenly, a guest shows whole pictures.
      if (last) this.measure(time - last)
      last = time
      // This machine's own updates: its buttons are read and sent, and what lives here runs
      // with them (the game's scripts: one that throws stops the game here as on the server).
      if (!this.guard(() => void (this.mine = view.advance(time, this.period)))) return
      this.present()
      this.frame = requestAnimationFrame(frame)
    }
    this.frame = requestAnimationFrame(frame)
  }

  pause() {
    if (this.stopped || this._paused || this.guesting) return
    this._paused = true
    this.generation++
    cancelAnimationFrame(this.frame)
    listenInput(null)
    stopSounds()
    stopRumble()
    muteMusic(true)
  }

  resume() {
    if (this.stopped || !this._paused || this.guesting) return
    this._paused = false
    muteMusic(false)
    listenInput(this.surface)
    this.last = performance.now()
    this.lag = 0
    this.generation++
    if (this.started && !this.restarting) this.schedule()
  }

  stop() {
    if (this.stopped) return
    this.stopped = true
    this.generation++
    cancelAnimationFrame(this.frame)
    // Guests go back to their own game; a visit here ends.
    shutdownNet()
    window.removeEventListener('pagehide', this.leaving)
    this.guesting = null
    setWatcher(null)
    listenInput(null)
    stopSounds()
    stopRumble()
    stopMusic()
    muteMusic(false)
    attachScreen(null)
  }

  /**
   * Runs `count` updates at once, with what a script holds instead of the players: player 1's
   * (a list of buttons, or `{ buttons, pointers, device, keys }`), or each player's by number
   * (`{ 1: ['right'], 2: { pointers: [{ x: 40, y: 20 }] } }`). Pointers press for all of these
   * updates (`down: false` only hovers, as the mouse does); each keeps its place in the list as
   * its id, so steps that move it drag. Then shows the result. The game stays paused: a script
   * drives it, update by update, the same way every time (the AI handle, tests). Its sounds are
   * not heard, only listed (see hearing.ts): played all at once, they would be noise. Rejects
   * with the game's error when it fails, and runs no update after that one. A `game.restart()`
   * counts as the update it happened in; the next ones run on the game started again.
   */
  async step(count: number, holding: Hold | Record<number, Hold> = []): Promise<void> {
    if (this.guesting) throw new Error('This machine shows another\'s game: it runs no update of its own.')
    this.pause()
    await this.restarting
    if (!this.stopped) {
      const byPlayer = isHold(holding) ? { 1: holding } : holding
      const held = () => {
        const out: Input[] = []
        for (const [n, hold] of Object.entries(byPlayer)) {
          const p = playerNumbered(Number(n))
          if (!p) throw new Error(`step(): there is no player ${n} (lucarne.join() adds one).`)
          forceInput(heldOf(hold), p.input)
          out.push(p.input)
        }
        return out
      }
      quietSounds(true)
      let forced: Input[] = []
      try {
        for (let i = 0; i < count && !this.stopped; i++) {
          await this.restarting
          // After a restart, the players are new: their buttons are held again.
          forced = held()
          if (!this.update()) break
        }
        await this.restarting
      } finally {
        for (const i of forced) forceInput(null, i)
        quietSounds(false)
      }
      if (!this.stopped) {
        this.alpha = 1
        this.present()
      }
    }
    if (this.failure) throw this.failure.error
  }

  /** Starts the game again, as asked by `game.restart()`: what ■ then ▶ do, in place. */
  private restart() {
    const run = async () => {
      stopSounds()
      stopRumble()
      this._seed = nextSeed(this._seed)
      try {
        await this.boot(this._seed)
      } catch (err) {
        this.fail(err)
        return
      }
      if (this.stopped) return
      attachScreen(this.painter, this._scale)
      makeSounds()
      this.present()
    }
    this.restarting = run().finally(() => {
      this.restarting = null
      if (!this.stopped && !this._paused) {
        this.last = performance.now()
        this.lag = 0
        this.schedule()
      }
    })
  }

  /** Asks for the next displayed frame, in the loop as it is now. */
  private schedule() {
    const generation = this.generation
    this.frame = requestAnimationFrame((time) => this.loop(time, generation))
  }

  private loop(time: number, generation: number) {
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
      if (!this.update() || !current()) return
      if (this.restarting) return
    }
    // On a 60 Hz display each frame shows exactly one update: show it as it is, rather
    // than between it and the one before (which only adds a frame of delay).
    this.alpha = this.period === STEP ? 1 : Math.min(1, Math.max(0, this.lag / STEP))
    if (!this.present()) return
    this.schedule()
  }

  /** One update (see engine.ts). False if the game failed. After a `game.restart()`, `restarting` is set. */
  private update() {
    const start = performance.now()
    sampleInput()
    if (!this.guard(updateGame)) return false
    average(this.timings, 'update', performance.now() - start)
    hearLocal()
    feelLocal()
    if (restartWanted()) this.restart()
    else sendSnapshots()
    return true
  }

  /** Draws the world as it is shown on this frame. False if the game failed. */
  private present() {
    const start = performance.now()
    const view = this.guesting
    if (view) {
      // The others on this machine's own steady clock (see playout.ts), its own player now. Now,
      // not when the frame began: a snapshot that came in between is shown on this frame. The
      // game's draw() and ui() run here, and the scripts of its own actors, and its render.ts: one that throws stops
      // the game here as on the server.
      const ok = this.guard(() => {
        const alpha = view.show(performance.now(), this.period)
        if (alpha !== null) view.replica.paint(alpha, this.mine)
      })
      if (!ok) return false
      average(this.timings, 'draw', performance.now() - start)
      return true
    }
    const ok = this.guard(() => drawGame(this.alpha))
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
    const period = this.measure(delta)
    if (period === undefined) return lag + delta
    // Whole periods only, the lag included, so rounding errors never shift the beat.
    return Math.round((lag + Math.round(delta / period) * period) / period) * period
  }

  /** Counts a frame that took `delta` milliseconds: the display's period, when updates fall on it evenly (see `pace`). */
  private measure(delta: number) {
    const times = this.frameTimes
    times.push(delta)
    if (times.length > PERIOD_FRAMES) times.shift()
    // The average cancels the jitter out (a frame that ends late makes the next one short).
    // Dropped frames, far from the median, are left out of it. (No list is made anew: this
    // runs on every frame.)
    const sorted = this.sortedTimes
    sorted.length = 0
    for (const t of times) sorted.push(t)
    sorted.sort(byValue)
    const median = sorted[sorted.length >> 1]
    let sum = 0
    let usual = 0
    for (const t of times) {
      if (Math.abs(t - median) >= median / 2) continue
      sum += t
      usual++
    }
    const measured = sum / usual
    const period = EVEN_PERIODS.find((p) => Math.abs(measured - p) < p * PERIOD_TOLERANCE)
    this.period = period
    return period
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
    this.failure = { error: err }
    this.stop()
    this.onError(err)
  }

}

/** What a script holds for a player in `step()`: buttons, or buttons, pointers and the device used. */
export type Hold =
  | Button[]
  | {
      buttons?: Button[]
      /** On the screen, in game pixels; pressing unless `down: false`. */
      pointers?: { x: number; y: number; down?: boolean }[]
      /** The device the game sees in `input.device` ('touch' when pointers are given). */
      device?: Device
      /** What the keyboard prints on the letter keys, for `input.key`: 'XCVAE' (AZERTY), in LETTER_BUTTONS' order. */
      keys?: string
    }

function isHold(h: Hold | Record<number, Hold>): h is Hold {
  return Array.isArray(h) || 'buttons' in h || 'pointers' in h || 'device' in h || 'keys' in h
}

/** What a hold gives the player: a pointer's id is its place in the list. */
function heldOf(hold: Hold): Held {
  const buttons = (Array.isArray(hold) ? hold : (hold.buttons ?? [])).map((b) => checkButton(b, 'step'))
  if (Array.isArray(hold)) return { buttons }
  const pointers = (hold.pointers ?? []).map((p, i) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error(`step(): a pointer is { x, y } in game pixels, got ${JSON.stringify(p)}.`)
    return { id: i, x: Math.floor(p.x), y: Math.floor(p.y), down: p.down ?? true }
  })
  if (hold.keys !== undefined && (typeof hold.keys !== 'string' || [...hold.keys].length !== LETTER_BUTTONS.length)) {
    throw new Error(`step(): keys is what the keys of ${LETTER_BUTTONS.join(', ')} print, one character each ('XCVAE' on AZERTY), got ${JSON.stringify(hold.keys)}.`)
  }
  return { buttons, pointers, device: hold.device ?? (pointers.length ? 'touch' : undefined), keys: hold.keys }
}

function byValue(a: number, b: number) {
  return a - b
}

/** Keeps a running average of the last second or so (at 60 to 144 frames per second). */
function average(timings: Record<string, number>, key: string, value: number) {
  timings[key] = timings[key] === 0 ? value : timings[key] * 0.95 + value * 0.05
}
