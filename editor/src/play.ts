// Play mode: the game takes over the window, under a bar of the same height as the editor's.
// Its Stop button sits where Play was, in the same shape: the click that starts the game stops
// it. On the left, the game's state, an info toggle (its card: the seed, the time an update and
// a drawing take) and the screen's rate; on the right, its saves, Restart, Step (one update,
// paused) and Pause, then Stop.
//
// The game's code is game.js, in the game folder. On Mac, the local server rebuilds it from
// actors/, services/ and code/ and type-checks it just before playing (a type error blocks
// Play, as a build error does); on iPad, it is the file synced from GitHub. It gets the engine
// through globalThis.__lucarne (see server/build.mjs).
//
// A Play starts the engine from scratch (runtime/engine.ts): its saves loaded from IndexedDB
// (see saves.ts), a fresh seed unless one is given, and game.js imported from a new URL, so
// that `game.restart()` gets fresh modules too.

import * as engine from '../../runtime/index'
import { describeGameError, loadGame, playGame, type GameData, type GameModule } from '../../runtime/engine'
import { screenSize } from '../../runtime/game'
import type { TilesetData } from '../../runtime/maps'
import type { FontData } from '../../runtime/fonts'
import { waitingScripts } from '../../runtime/scripts'
import { Runner, type Hold } from '../../runtime/runner'
import { freshSeed } from '../../runtime/random'
import { allSaves, openSaves, savesFromOutside } from '../../runtime/saves'
import { attachScreen, writtenText } from '../../runtime/screen'
import type { SpriteData } from '../../runtime/sprites'
import { heardLog, heardSounds } from '../../runtime/hearing'
import { addPlayer, playerNumbered, players, removePlayer, resetSeats, setLocalId } from '../../runtime/players'
import { netStats, resetNet, setNetwork } from '../../runtime/net'
import { WebNetwork } from '../../runtime/webrtc'
import { time } from '../../runtime/time'
import { camera, gameFrozen, worldBoxes } from '../../runtime/world'
import { paintPicture, pictureOf } from '../../runtime/pictures'
import type { Bitmap } from './bitmap'
import { TRANSPARENT } from './color'
import { h, toast } from './dialog'
import { icon } from './icons'
import { tagColor, tagFill } from './tagcolors'
import { currentPage, dropdown } from './menu'
import { NO_GAME_SETTINGS, noGame } from './nogame'
import { toImageData } from './png'
import type { Project, SpriteFiles } from './project'
import { IndexedSaves } from './saves'
import { Instruments } from './instruments'
import { mapStack, type CodePlace, type SourceMap } from './code'
import { openCode } from './codelinks'
import { describeActors, describeBoxes, describeServices } from './handle'
import { composeSheet, defaultMeta, fontName, isFont, isTileset, parseMeta, tilesetName, type SpriteMeta } from './sprite'
import { readText, type Storage } from './storage'
import { ACTORS_DIR, GAME_CODE_FILE } from '../../server/layout.mjs'

/** A type error found by `tsc` in the game's code (see server/build.mjs). */
export interface TypeError {
  file: string
  line: number
  col: number
  message: string
}

/** Space between the screen and its caption (see .play-screen in style.css). */
const CAPTION_GAP = 20

/** The time of a frame at 60 updates a second, which an update or a drawing should stay well under. */
const FRAME_MS = 1000 / 60

let engineTurn: Promise<unknown> = Promise.resolve()

/**
 * Runs `fn` alone with the engine: its world, sprites and maps are one set, shared by the
 * game that starts and by the world editor, which runs the game's code to draw its actors.
 * One waits for the other.
 */
export function useEngine<T>(fn: () => Promise<T>): Promise<T> {
  const run = engineTurn.then(fn, fn)
  engineTurn = run.catch(() => {})
  return run
}

/** Is a game on screen (running or paused)? Editor shortcuts stay off meanwhile. */
export function isPlaying() {
  return document.body.dataset.playing === 'true'
}

export class Player {
  private runner: Runner | null = null
  private readonly root: HTMLElement
  private readonly stage: HTMLElement
  private readonly canvas: HTMLCanvasElement
  /** The boxes drawn over the game (the Boxes button), and whether they are shown. */
  private readonly boxesCanvas: HTMLCanvasElement
  private readonly boxesButton: HTMLButtonElement
  private boxesShown = false
  private readonly message: HTMLElement
  private readonly caption: HTMLElement
  private readonly pauseButton: HTMLButtonElement
  private readonly stepButton: HTMLButtonElement
  private readonly restartButton: HTMLButtonElement
  private readonly status: HTMLElement
  /** How often the screen shows a frame, always in view next to the info toggle. */
  private readonly hz: HTMLElement
  /** Online: the code guests join with, how many, and the bytes sent per update. */
  private readonly online: HTMLElement
  private readonly infoButton: HTMLButtonElement
  /** The info card, in the top left corner of the stage while the toggle is on: the seed and the timings, as they change. */
  private readonly infoCard: HTMLElement
  private readonly seedValue: HTMLButtonElement
  private readonly updateValue: HTMLElement
  private readonly drawValue: HTMLElement
  private readonly errorsLabel: HTMLElement
  private readonly savesButton: HTMLButtonElement
  private readonly savesMenu: HTMLElement
  private readonly closeSaves: () => void
  /** Over the dimmed game while it is paused: a click on it resumes. */
  private readonly pausedNote: HTMLButtonElement
  private timingsTimer = 0
  /** The game showed another's (as a guest) at the last look: the bar changes when it stops. */
  private wasWatching = false
  private readonly resize = new ResizeObserver(() => this.fit())
  private loading: Promise<void> | null = null
  /** Set by `stop`: a game still loading then never starts (it would run hidden). */
  private cancelled = false
  /** The type errors of the last build (5.4 of the brief: they block Play). */
  typeErrors: TypeError[] = []
  /** What the store could not keep (a save still in memory): shown in the bar. */
  private saveFailure: string | null = null

  constructor(
    private readonly project: Project,
    /** Saves what the editor has not saved yet, so the game plays the sprites as drawn. */
    private readonly saveFirst: () => Promise<void>,
  ) {
    this.pauseButton = h('button', {
      type: 'button',
      className: 'icon play-control',
      onclick: () => this.togglePause(),
    })
    this.stepButton = h('button', {
      type: 'button',
      className: 'icon play-control',
      title: 'Step: one update, then paused',
      'aria-label': 'Step one update',
      html: icon('step'),
      onclick: () => void this.stepOnce(),
    })
    this.restartButton = h('button', {
      type: 'button',
      className: 'icon play-control play-restart',
      title: 'Restart: the game from the start, with a new seed',
      'aria-label': 'Restart',
      html: icon('restart'),
      onclick: () => void this.play(),
    })
    // Where Play is in the editor's bars, in the same shape: the same click stops the game.
    const stop = h('button', {
      type: 'button',
      className: 'play-stop',
      title: 'Stop and go back to the editor',
      html: `${icon('stop')}<span>Stop</span>`,
      onclick: () => this.stop(),
    })
    this.canvas = h('canvas', { className: 'play-canvas' })
    this.boxesCanvas = h('canvas', { className: 'play-boxes', hidden: true })
    this.message = h('div', { className: 'play-message', hidden: true })
    this.caption = h('div', { className: 'play-caption', hidden: true })
    this.pausedNote = h('button', {
      type: 'button',
      className: 'play-paused',
      title: 'Resume (Esc)',
      html: `${icon('play')}<span>Paused</span><kbd>Esc</kbd>`,
      onclick: () => this.togglePause(),
    })
    this.stage = h('div', { className: 'play-stage' },
      h('div', { className: 'play-screen' }, h('div', { className: 'play-canvas-wrap' }, this.canvas, this.boxesCanvas), this.caption), this.message, this.pausedNote)
    this.status = h('span', { className: 'play-status', role: 'status' })
    this.hz = h('span', { className: 'play-hz', title: 'How often the screen shows a frame' })
    this.online = h('span', { className: 'play-hz', title: 'Online: the code to join, the guests, and the bytes sent each update', hidden: true })
    // The seed copies itself: no copy button, to keep the card small.
    this.seedValue = h('button', { type: 'button', className: 'play-info-copy', title: 'Copy the seed', onclick: () => void this.copySeed() })
    this.updateValue = h('span', {})
    this.drawValue = h('span', {})
    const row = (label: string, title: string, ...value: HTMLElement[]) =>
      h('div', { className: 'play-info-row', title }, h('span', { className: 'play-info-label' }, label), ...value)
    this.infoCard = h('div', { className: 'play-info-card', hidden: true },
      row('Seed', 'The seed of this Play: ?play&seed=… plays it again. Click it to copy it.', this.seedValue),
      row('Update', 'Time per update, out of the 16.7 ms of a frame', this.updateValue),
      row('Draw', 'Time per drawing, out of the 16.7 ms of a frame', this.drawValue))
    this.stage.append(this.infoCard)
    this.infoButton = h('button', {
      type: 'button',
      className: 'icon play-info',
      title: 'Info: the seed and the timings',
      'aria-label': 'Info',
      'aria-pressed': 'false',
      html: icon('info'),
      onclick: () => this.toggleInfo(),
    })
    this.errorsLabel = h('span', { className: 'play-errors', hidden: true })
    this.savesMenu = h('div', { className: 'menu-list play-saves-menu', role: 'menu', hidden: true })
    this.savesButton = h('button', {
      type: 'button',
      className: 'play-saves',
      title: "The game's saves, kept in this browser",
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
    }, 'Saves')
    const saves = h('div', { className: 'menu' }, this.savesButton, this.savesMenu)
    this.boxesButton = h('button', {
      type: 'button',
      className: 'play-saves',
      title: "Boxes: each actor's physics box (outlined) and the areas it occupied in the last update (filled), in their tag's color",
      'aria-pressed': 'false',
      onclick: () => this.toggleBoxes(),
    }, 'Boxes')
    this.closeSaves = dropdown(saves, this.savesButton, this.savesMenu, () => this.renderSaves())
    this.root = h('div', { id: 'play-mode', hidden: true },
      h('header', { className: 'page-bar play-bar' },
        this.status,
        this.infoButton,
        this.hz, this.online, this.errorsLabel,
        h('span', { className: 'spacer' }),
        this.boxesButton,
        saves,
        this.restartButton, this.stepButton, this.pauseButton,
        stop),
      this.stage)
    document.body.append(this.root)
    this.resize.observe(this.stage)

    this.watchPixelDensity()
    installHandle(this)

    window.addEventListener('keydown', (e) => this.onKey(e), true)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.runner?.pause()
      this.renderBar()
    })
  }

  /** Builds (on Mac), loads and starts the game, with `seed` (a fresh one when none is given). */
  play(options: { seed?: number } = {}): Promise<void> {
    if (this.loading) return this.loading
    this.loading = this.start(options).finally(() => {
      this.loading = null
      this.renderBar()
    })
    this.renderBar()
    return this.loading
  }

  private async start(options: { seed?: number }) {
    this.cancelled = false
    ;(document.activeElement as HTMLElement | null)?.blur()
    this.runner?.stop()
    this.runner = null
    this.show(true)
    this.say('Loading…')
    try {
      await this.saveFirst()
      await useEngine(async () => {
        const code = await this.loadCode()
        if (code === null) return
        const data = await gameDataFrom(this.project)
        // A new Play: nobody is online, and this machine is player 1, with its own id.
        setLocalId(localPlayerId())
        resetSeats()
        resetNet()
        // Online play meets through `lucarne dev` for now: guests must have the same game.
        setNetwork(this.storage.kind === 'server' ? new WebNetwork('/__lucarne/meet') : null, () => gameVersion(code, data))
        await openSaves(new IndexedSaves(this.storage.label), (err) => {
          this.saveFailure = `A save could not be kept (it stays until the editor closes): ${describe(err)}`
          console.error(err)
          this.renderBar()
        })
        await this.run(data, async () => importGame(code), options.seed)
      })
    } catch (err) {
      this.say(`The game could not start:\n\n${describe(err)}`, true)
    }
  }

  /** Runs a game: its data, how its code is imported, and the seed (fresh when none). */
  private async run(data: GameData, load: () => Promise<GameModule>, seed?: number, caption?: HTMLElement) {
    if (this.cancelled) return
    const size = screenSize(data.settings ?? NO_GAME_SETTINGS)
    const runner = new Runner(this.canvas, (err) => {
      if (this.runner !== runner) return
      this.runner = null
      this.renderBar()
      this.say(`The game stopped on an error:\n\n${describeGameError(err, runner.seed)}`, true)
      void this.showPlaces(err)
    }, (s) => playGame(data, load, s), seed ?? freshSeed(), size)
    this.runner = runner
    this.say(null)
    this.caption.hidden = !caption
    this.caption.replaceChildren(...(caption ? [caption] : []))
    this.fit()
    await runner.start()
    this.renderBar()
  }

  /** The game has no code yet: a little scene instead, and how to start one. */
  private async showNoGame() {
    const hint =
      this.storage.kind === 'server'
        ? h('p', {}, 'Write an actor in ', h('code', {}, `${ACTORS_DIR}/`), ' in the game folder, then press ▶ again.')
        : h('p', {}, 'Write an actor in ', h('code', {}, `${ACTORS_DIR}/`), ' on the Mac, push it, then sync here.')
    await this.run({ settings: NO_GAME_SETTINGS }, async () => noGame, undefined, h('div', {}, h('p', { className: 'play-caption-title' }, 'No game in Lucarne yet.'), hint))
  }

  togglePause() {
    const r = this.runner
    if (!r) return
    if (r.paused) r.resume()
    else r.pause()
    this.renderBar()
  }

  /** One update, then paused: to watch what happens update by update. */
  private async stepOnce() {
    const r = this.runner
    if (!r) return
    const done = r.step(1)
    this.renderBar()
    try {
      await done
    } catch {
      // The game's error is shown by the runner.
    }
    this.renderBar()
  }

  stop() {
    this.cancelled = true
    this.runner?.stop()
    this.runner = null
    this.show(false)
  }

  /** The running (or paused) game, for the AI handle. */
  get current() {
    return this.runner
  }

  private get storage() {
    return this.project.storage
  }

  /** Returns game.js, or null after showing why there is none (a build or type error, no code). */
  private async loadCode(): Promise<string | null> {
    const got = await fetchGameCode(this.storage)
    this.typeErrors = got.typeErrors ?? []
    if ('error' in got) {
      this.say(`The game's code does not build:\n\n${got.error}`, true)
      return null
    }
    if (this.typeErrors.length) {
      const n = this.typeErrors.length
      this.say(`The game's code has ${n} type error${n === 1 ? '' : 's'}: it plays once there are none.\n\n${formatTypeErrors(this.typeErrors)}`, true)
      return null
    }
    if ('code' in got) return got.code
    if (this.storage.kind === 'server' && got.built) this.say('game.js is missing from the game folder.')
    else await this.showNoGame()
    return null
  }

  private onKey(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null
    if (target?.closest?.('input, textarea, select, dialog') || document.querySelector('dialog[open]')) return
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      if (!isPlaying()) {
        if (currentPage() !== 'settings') void this.play()
      } else if (this.runner?.paused) this.togglePause()
      else if (!this.runner) void this.play()
      return
    }
    if (!isPlaying()) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (!this.savesMenu.hidden) this.closeSaves()
      else if (this.runner) this.togglePause()
      else this.stop()
    }
  }

  private show(on: boolean) {
    this.root.hidden = !on
    document.body.dataset.playing = String(on)
    clearInterval(this.timingsTimer)
    if (on) this.timingsTimer = window.setInterval(() => this.renderTimings(), 500)
    this.closeSaves()
  }

  /**
   * The screen's rate, and in the info card how long the game takes against the 16.7 ms of a
   * frame (lit in red when one alone takes more). Paused, the last figures stay.
   */
  private renderTimings() {
    const watching = this.runner?.watching ?? false
    if (watching !== this.wasWatching) {
      this.wasWatching = watching
      this.renderBar()
    }
    const net = netStats()
    this.online.hidden = net.role === null
    if (net.role === 'host') this.online.textContent = `${net.code ? `Code ${net.code} · ` : ''}${net.guests} guest${net.guests === 1 ? '' : 's'} · ${net.bytes} B/update`
    else if (net.role === 'guest') this.online.textContent = `Guest · ${net.bytes} B/update · ${net.behind} ms buffered`
    const t = this.runner?.timings
    if (!t || this.runner?.paused) return
    if (t.frame > 0) this.hz.textContent = `${Math.round(1000 / t.frame)} Hz`
    const show = (el: HTMLElement, ms: number) => {
      el.textContent = `${ms.toFixed(2)} ms`
      el.classList.toggle('over', ms > FRAME_MS)
    }
    show(this.updateValue, t.update)
    show(this.drawValue, t.draw)
  }

  private toggleInfo() {
    const open = this.infoCard.hidden !== false
    this.infoCard.hidden = !open
    this.infoButton.classList.toggle('active', open)
    this.infoButton.setAttribute('aria-pressed', String(open))
  }

  private async copySeed() {
    const seed = this.runner?.seed
    if (seed === undefined) return
    try {
      await navigator.clipboard.writeText(String(seed))
      toast(`Seed ${seed} copied`)
    } catch {
      toast(`Seed ${seed}: it could not be copied`)
    }
  }

  /**
   * Fits the game again when the window moves to a screen with another pixel density
   * (a Retina screen and an external one): the stage keeps its size, so nothing else says.
   */
  private watchPixelDensity() {
    const watch = () => {
      matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
        this.fit()
        watch()
      }, { once: true })
    }
    watch()
  }

  /**
   * Under an error, where it happened in the game's own files (game.js's frames mapped through
   * its source map, which the server keeps): links that open the Code page there. On iPad
   * (no server, no source), the frames of game.js as they are.
   */
  private async showPlaces(err: unknown) {
    const stack = err instanceof Error ? (err.stack ?? '') : ''
    let places: CodePlace[] = []
    if (this.storage.kind === 'server') {
      try {
        const res = await fetch('/__lucarne/build/map', { cache: 'no-store' })
        if (res.ok) places = mapStack(stack, (await res.json()) as SourceMap)
      } catch {
        // No map: the frames stay unmapped.
      }
    }
    if (!places.length) {
      const frames = stackOf(err)
      if (frames) this.message.append(h('pre', { className: 'muted' }, frames.trim()))
      return
    }
    this.message.append(h('div', { className: 'play-error-places' }, ...places.map((p) => h('div', {},
      h('a', {
        className: 'play-error-place',
        onclick: () => {
          this.stop()
          openCode?.(p.file, p.line, p.col)
        },
      }, `${p.file}:${p.line}:${p.col}`)))))
  }

  private say(text: string | null, error = false) {
    this.message.hidden = text === null
    this.message.classList.toggle('error', error)
    this.message.replaceChildren(h('pre', {}, text ?? ''))
    this.canvas.hidden = text !== null
    if (text !== null) this.caption.hidden = true
  }

  /** Shows the boxes over the game, or stops showing them. */
  private toggleBoxes() {
    this.boxesShown = !this.boxesShown
    this.boxesButton.setAttribute('aria-pressed', String(this.boxesShown))
    this.boxesButton.classList.toggle('active', this.boxesShown)
    this.boxesCanvas.hidden = !this.boxesShown
    if (this.boxesShown) this.drawBoxes()
  }

  /**
   * Draws the boxes of the world over the game, at every display frame while they are shown:
   * physics boxes outlined, areas filled, in their tag's color, where player 1's camera is.
   * A guest has no world of its own: it shows none.
   */
  private drawBoxes = () => {
    if (!this.boxesShown) return
    requestAnimationFrame(this.drawBoxes)
    const c = this.boxesCanvas
    if (c.width !== this.canvas.width || c.height !== this.canvas.height) {
      c.width = this.canvas.width
      c.height = this.canvas.height
    }
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, c.width, c.height)
    const r = this.runner
    if (!r || r.watching || this.root.hidden) return
    const s = r.scale
    const ox = Math.round(-camera.x * s)
    const oy = Math.round(-camera.y * s)
    const lw = Math.max(1, Math.round(s / 3))
    for (const b of worldBoxes()) {
      const x = ox + Math.round(b.x * s)
      const y = oy + Math.round(b.y * s)
      const w = ox + Math.round((b.x + b.width) * s) - x
      const h = oy + Math.round((b.y + b.height) * s) - y
      if (b.kind === 'area') {
        ctx.fillStyle = tagFill(b.slot, 0.35)
        ctx.fillRect(x, y, w, h)
      }
      ctx.strokeStyle = tagColor(b.slot)
      ctx.lineWidth = lw
      ctx.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw)
    }
  }

  /** Shows whether the game runs or is paused (the AI handle pauses it too), its seed and its errors. */
  renderBar() {
    const r = this.runner
    const paused = r?.paused ?? false
    // A guest shows another's game: it has nothing of its own to pause or step.
    this.pauseButton.disabled = !r || r.watching
    this.stepButton.disabled = !r || r.watching
    this.restartButton.disabled = this.loading !== null
    this.pauseButton.innerHTML = icon(paused ? 'play' : 'pause')
    this.pauseButton.title = paused ? 'Resume (Esc)' : 'Pause (Esc)'
    this.pauseButton.setAttribute('aria-label', paused ? 'Resume' : 'Pause')
    this.root.classList.toggle('paused', paused)
    this.pausedNote.hidden = !paused
    const state = this.loading ? 'loading' : !r ? 'stopped' : paused ? 'paused' : 'playing'
    this.status.dataset.state = state
    this.status.textContent = { loading: 'Loading', stopped: 'Stopped', paused: 'Paused', playing: 'Playing' }[state]
    this.seedValue.textContent = r ? String(r.seed) : '—'
    if (!r) {
      this.hz.textContent = ''
      this.updateValue.textContent = this.drawValue.textContent = '—'
    }
    const n = this.typeErrors.length
    this.errorsLabel.hidden = n === 0 && !this.saveFailure
    this.errorsLabel.textContent = n ? `${n} type error${n === 1 ? '' : 's'}` : (this.saveFailure ? 'A save was not kept' : '')
    this.errorsLabel.title = n ? formatTypeErrors(this.typeErrors) : (this.saveFailure ?? '')
  }

  /** The Saves menu: every save, each deletable, and Clear all. */
  private renderSaves() {
    const keys = Object.keys(allSaves())
    const remove = (key: string | null) => async () => {
      await (key === null ? savesFromOutside.clear() : savesFromOutside.remove(key))
      this.renderSaves()
    }
    this.savesMenu.replaceChildren(
      h('div', { className: 'menu-label' }, 'Saves in this browser'),
      ...(keys.length
        ? keys.map((k) => h('div', { className: 'play-save' }, h('span', {}, k),
          h('button', { type: 'button', className: 'icon', title: `Delete the save ${k}`, 'aria-label': `Delete ${k}`, html: icon('trash'), onclick: remove(k) })))
        : [h('div', { className: 'play-saves-empty' }, 'None yet')]),
      ...(keys.length ? [h('hr'), h('button', { type: 'button', role: 'menuitem', className: 'menu-item danger', onclick: remove(null) }, 'Delete all')] : []),
    )
  }

  /**
   * Gives the game the stage's space, in display pixels: the runner picks the scale and
   * sizes the canvas. The canvas is then shown at one canvas pixel per display pixel; the
   * stage's black fills the rest.
   */
  private fit() {
    const r = this.runner
    if (!r) return
    const dpr = window.devicePixelRatio || 1
    const box = this.stage.getBoundingClientRect()
    const height = box.height - (this.caption.hidden ? 0 : this.caption.offsetHeight + CAPTION_GAP)
    r.fit(Math.floor(box.width * dpr), Math.floor(height * dpr))
    this.canvas.style.width = this.boxesCanvas.style.width = `${this.canvas.width / dpr}px`
    this.canvas.style.height = this.boxesCanvas.style.height = `${this.canvas.height / dpr}px`
  }
}

/**
 * This machine's player id (`player.id`): made once, kept in the browser, the same in every
 * game, and given when joining someone's game.
 */
export function localPlayerId(): string {
  const key = 'lucarne-player-id'
  let id: string | null = null
  try {
    id = localStorage.getItem(key)
  } catch {}
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')
    try {
      localStorage.setItem(key, id)
    } catch {}
  }
  return id
}

/** Type errors as `file:line:col message`, one per line. */
export function formatTypeErrors(errors: readonly TypeError[]): string {
  return errors.map((e) => `${e.file}:${e.line}:${e.col} ${e.message}`).join('\n')
}

/** The lines of an error's stack that are the game's own (game.js), to find where it threw. */
function stackOf(err: unknown): string {
  const stack = err instanceof Error ? (err.stack ?? '') : ''
  const lines = stack.split('\n').filter((l) => /\b(blob|data):/.test(l))
  return lines.length ? `\n\n${lines.map((l) => l.trim()).join('\n')}` : ''
}

/**
 * game.js, rebuilt from actors/, services/ and code/ first on Mac, with the type errors `tsc`
 * found (on iPad, the file synced from GitHub, and none), or why there is none: no code yet
 * (`built` when the build said it was fine and the file is still missing), or the error that
 * stops it from building.
 */
export async function fetchGameCode(storage: Storage): Promise<{ code: string; typeErrors: TypeError[] } | { error: string; typeErrors?: TypeError[] } | { missing: true; built: boolean; typeErrors?: TypeError[] }> {
  let built = false
  let typeErrors: TypeError[] = []
  if (storage.kind === 'server') {
    const res = await fetch('/__lucarne/build', { method: 'POST' })
    if (!res.ok) throw new Error((await res.text()) || `Error ${res.status}`)
    const result = (await res.json()) as { ok: boolean; error?: string; missing?: boolean; typeErrors?: TypeError[] }
    if (result.missing) return { missing: true, built: false }
    if (!result.ok) return { error: result.error ?? '' }
    typeErrors = result.typeErrors ?? []
    built = true
  }
  const code = await readText(storage, GAME_CODE_FILE)
  return code === null ? { missing: true, built, typeErrors } : { code, typeErrors }
}

/** The game's data, as the engine takes it (see `loadGame`): its settings and every sprite, font,
 * sound, tileset and map, as saved, before its code runs. */
export async function gameDataFrom(project: Project): Promise<GameData> {
  // Read as the files are now, and held by no page: the game shows none of them to edit.
  const [{ value: settings }, board, sounds, songs, maps, instruments] = await Promise.all([project.loadSettings(), project.readBoard(), project.loadSounds(), project.loadSongs(), project.loadMaps(), instrumentsOf(project)])
  const items = (keep: (name: string) => boolean) => [...board].filter(([name]) => keep(name)).map(([name, files]) => [name, files.value] as [string, SpriteFiles])
  const [sprites, fonts, tilesets] = await Promise.all([
    loadSprites(project, items((name) => !isTileset(name) && !isFont(name))),
    loadFonts(project, items(isFont)),
    loadTilesets(project, items(isTileset)),
  ])
  const data: GameData = {
    settings,
    palette: project.palette,
    shadows: project.shadows,
    sprites,
    fonts,
    sounds: [...sounds].map(([name, sound]) => ({ name, sound: readOrThrow(sound.value) })),
    songs: [...songs].map(([name, song]) => ({ name, song: readOrThrow(song.value) })),
    instruments: (name) => instruments.get(name),
    tilesets,
    maps: [...maps.values()].map((map) => readOrThrow(map.value)),
  }
  // The files as read for this Play, kept as they are (nothing is copied): its version is
  // worked out from them only if it goes online.
  const files = [...board].map(([name, f]) => [name, f.value] as [string, SpriteFiles]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  sourcesOf.set(data, { files, instruments: instruments.ownParts() })
  return data
}

/** What each game's data was read from: its sprites' files, and its own instruments. */
const sourcesOf = new WeakMap<GameData, { files: [string, SpriteFiles][]; instruments: BlobPart[] }>()

/**
 * The version of a game, to play together: guests must have the same code and the same files
 * (sprites, maps, sounds, songs, instruments), since they paint and play from their own copy.
 * From the files' bytes, never from decoded pictures: two browsers may decode a PNG to colors
 * a hair apart, and would see two versions of one game.
 */
async function gameVersion(code: string, data: GameData): Promise<string> {
  const parts: BlobPart[] = [code, JSON.stringify([data.settings, data.palette, data.shadows, data.sounds, data.songs])]
  for (const m of data.maps ?? []) parts.push(JSON.stringify({ ...m, cells: Array.from(m.cells) }))
  const sources = sourcesOf.get(data)
  for (const [name, f] of sources?.files ?? []) parts.push(JSON.stringify([name, f.json, f.png?.length ?? -1]), ...(f.png ? [f.png as BlobPart] : []))
  parts.push(...(sources?.instruments ?? []))
  const bytes = await new Blob(parts).arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The instruments of each game, kept between plays: the engine's are fetched once. */
const loadedInstruments = new WeakMap<Project, Instruments>()

/** The instruments a game's songs play with: the engine's, and the game's own read again. */
async function instrumentsOf(project: Project): Promise<Instruments> {
  const kept = loadedInstruments.get(project)
  if (kept) {
    await kept.loadOwn()
    return kept
  }
  const made = new Instruments(project)
  await made.load()
  loadedInstruments.set(project, made)
  return made
}

/** Loads the game into the engine (see `loadGame`), before its code runs. */
export async function loadGameFrom(project: Project) {
  loadGame(await gameDataFrom(project))
}

/** What was read, or the error that stops the game from starting. */
function readOrThrow<T>(value: T | Error): T {
  if (value instanceof Error) throw value
  return value
}

/** Every tileset of the game (tiles/), for the maps. */
function loadTilesets(project: Project, items: [string, SpriteFiles][]): Promise<TilesetData[]> {
  return Promise.all(
    items.map(async ([name, files]) => {
      const sprite = await project.spriteFrom(name, files)
      return { name: tilesetName(name), sheet: toCanvas(sprite.frames[0]), boxes: sprite.meta.boxes, above: sprite.meta.above }
    }),
  )
}

/**
 * Each sprite as made for the engine, with the files it was made from. A sprite whose files
 * are the same at the next game is not made again, so playing again is quick. The files
 * themselves are compared, not dates: whoever changed them (the editor, an AI, Git).
 */
const madeSprites = new Map<string, { png: Uint8Array | null; json: string | null; data: SpriteData }>()

/** Every sprite of the game, as saved, for the engine's `sprite()`. */
async function loadSprites(project: Project, items: [string, SpriteFiles][]): Promise<SpriteData[]> {
  const sprites = await Promise.all(
    items.map(async ([name, files]) => {
      const made = madeSprites.get(name)
      if (made && made.json === files.json && sameBytes(made.png, files.png)) return made.data
      try {
        const data = await spriteData(project, name, files)
        // A copy: the file is a view into the whole folder, read at once, which it would keep.
        madeSprites.set(name, { png: files.png?.slice() ?? null, json: files.json, data })
        return data
      } catch (err) {
        throw new Error(`The sprite "${name}" could not be read: ${describe(err)}`)
      }
    }),
  )
  const names = new Set(items.map(([name]) => name))
  for (const name of madeSprites.keys()) if (!names.has(name)) madeSprites.delete(name)
  return sprites
}

/**
 * A sprite for the engine. When its PNG holds exactly its frames (the usual case), the
 * image the browser decodes is its sheet, as is. Otherwise (no PNG, frames added or removed
 * by hand) the sheet comes from the editor's sprite, which pads or cuts the PNG to its frames.
 */
async function spriteData(project: Project, name: string, files: SpriteFiles): Promise<SpriteData> {
  if (files.png) {
    const meta = files.json !== null ? parseMeta(files.json) : null
    // The colors as written in the file, as the editor reads them (see decodePng).
    const image = await createImageBitmap(new Blob([files.png as BlobPart], { type: 'image/png' }), { colorSpaceConversion: 'none' })
    const m = meta ?? defaultMeta(image.width, image.height)
    if (image.width === m.frameWidth * m.frames.length && image.height === m.frameHeight) return toSpriteData(name, m, image)
    image.close()
  }
  const sprite = await project.spriteFrom(name, files)
  return toSpriteData(name, sprite.meta, toCanvas(composeSheet(sprite)))
}

function sameBytes(a: Uint8Array | null, b: Uint8Array | null) {
  if (a === null || b === null) return a === b
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Every font of the game (fonts/), for the engine's `font()`. */
function loadFonts(project: Project, items: [string, SpriteFiles][]): Promise<FontData[]> {
  return Promise.all(
    items.map(async ([name, files]) => {
      try {
        return toFontData(fontName(name), (await project.spriteFrom(name, files)).frames[0])
      } catch (err) {
        throw new Error(`The font "${fontName(name)}" could not be read: ${describe(err)}`)
      }
    }),
  )
}

function toCanvas(bmp: Bitmap) {
  const canvas = new OffscreenCanvas(bmp.width, bmp.height)
  canvas.getContext('2d')!.putImageData(toImageData(bmp), 0, 0)
  return canvas
}

function toSpriteData(name: string, meta: SpriteMeta, sheet: CanvasImageSource): SpriteData {
  return {
    name,
    frameWidth: meta.frameWidth,
    frameHeight: meta.frameHeight,
    durations: meta.frames.map((f) => f.duration),
    origin: meta.origin,
    ...(meta.frames.some((f) => f.boxes) && { boxes: meta.frames.map((f) => f.boxes ?? []) }),
    ...(meta.frames.some((f) => f.points) && { points: meta.frames.map((f) => f.points ?? {}) }),
    sheet,
  }
}

export function toFontData(name: string, sheet: Bitmap): FontData {
  return { name, sheet: toCanvas(sheet), width: sheet.width, height: sheet.height, ink: (x, y) => sheet.get(x, y) !== TRANSPARENT }
}

/**
 * `window.lucarne`, to drive the game from a script (what an AI uses to test it), in play
 * mode. Everything works with the page hidden: the game only moves when told to.
 *
 *   await lucarne.step(60, ['right'])   // one second with "right" held, then shows the result
 *                                       // → { ticks, frozen, actors, sounds: ['jump'] }: the sounds played, not heard
 *   await lucarne.step(60, { 1: ['right'], 2: ['south'] })    // each player's buttons
 *   await lucarne.step(1, { pointers: [{ x: 40, y: 20 }] })    // a finger on the screen (game pixels): a tap
 *   await lucarne.step(1, { buttons: ['east'], device: 'nintendo' })   // what input.device says
 *   lucarne.join()                // a player joins, as a guest would: their number (2 to 8)
 *   lucarne.leave(2)              // player 2 leaves
 *   lucarne.players()             // [{ number: 1, id, camera: { x, y, map }, music: 'forest' }, …]
 *   lucarne.heard(2)              // the sounds player 2 heard during the last steps
 *   lucarne.online()              // { role: 'host' | 'guest' | null, code, guests, bytes, behind }: bytes per update, a guest's buffer in ms
 *   lucarne.actors()              // [{ actor: 'hero', id: 'k3f9a2x1', map: 'town', x: 267, y: 120, … }]
 *   lucarne.boxes()               // [{ actor: 'hero', id, kind: 'box' | 'area', tag: 'hurt', x, y, width, height }]: physics boxes, and the areas the last update occupied
 *   lucarne.services()            // { inventory: { coins: 3, items: ['key'] }, … }
 *   lucarne.scripts()             // [{ by: 'service dialogue', waiting: 'press south' }]
 *   lucarne.saves()               // { slot1: { … } }; lucarne.saves.set(key, value), .remove(key), .clear()
 *   lucarne.seed()                // the seed of this Play
 *   await lucarne.play({ seed })  // the game again from scratch (?play&seed=42 too)
 *   lucarne.typeErrors()          // [{ file, line, col, message }] from the last type check
 *   lucarne.ui()                  // the text on player 1's screen: ['♥ 3', 'Want a sword?']
 *   lucarne.camera()              // { x, y, map }: where player 1's camera is, and in which map
 *   lucarne.picture()             // the frame at game resolution, as a PNG data URL ({ player: 2 }: theirs)
 *   lucarne.timings()             // milliseconds per update, per drawing, per frame
 */
function installHandle(player: Player) {
  const runner = () => {
    const r = player.current
    if (!r) throw new Error('No game is running: open the editor with ?play, or press ▶.')
    return r
  }
  /** Play is refused while the code has type errors: step and play say why. */
  const checkTypes = () => {
    if (player.typeErrors.length) throw new Error(`The game's code has type errors:\n${formatTypeErrors(player.typeErrors)}`)
  }
  const saves = Object.assign(() => allSaves(), {
    set: (key: string, value: unknown) => savesFromOutside.set(key, value),
    remove: (key: string) => savesFromOutside.remove(key),
    clear: () => savesFromOutside.clear(),
  })
  const numbered = (n: number) => {
    const p = playerNumbered(n)
    if (!p) throw new Error(`There is no player ${n}: ${players.map((x) => x.number).join(', ')} play now.`)
    return p
  }
  ;(window as unknown as { lucarne: unknown }).lucarne = {
    async step(count = 1, buttons: Hold | Record<number, Hold> = []) {
      checkTypes()
      heardSounds()
      const r = runner()
      const done = r.step(count, buttons)
      player.renderBar()
      await done
      return { ticks: time.ticks, frozen: gameFrozen(), actors: describeActors(), sounds: heardSounds() }
    },
    async play(options: { seed?: number } = {}) {
      await player.play(options)
      checkTypes()
      runner()
    },
    join() {
      runner()
      return addPlayer(`ai-${Date.now().toString(36)}`, () => ({ buttons: [] })).number
    },
    leave(n: number) {
      runner()
      removePlayer(numbered(n).number)
    },
    players: () => players.map((p) => ({ number: p.number, id: p.id, camera: { x: p.camera.x, y: p.camera.y, map: p.camera.map }, music: p.music?.name ?? null })),
    heard: (n = 1) => heardLog(numbered(n).number),
    online: netStats,
    actors: describeActors,
    boxes: describeBoxes,
    services: describeServices,
    camera: () => ({ x: camera.x, y: camera.y, map: camera.map }),
    ui: () => writtenText().map((t) => t.text),
    scripts: waitingScripts,
    saves,
    seed: () => runner().seed,
    typeErrors: () => player.typeErrors.map((e) => ({ ...e })),
    timings: () => ({ ...runner().timings }),
    /** A player's screen as shown now (player 1's unless given), at 1 display pixel per game pixel. */
    async picture(options: { player?: number } = {}) {
      const r = runner()
      // A guest shows the host's picture.
      const pic = r.watching ? r.shownPicture : pictureOf(numbered(options.player ?? 1))
      if (r.watching && !pic) throw new Error('picture(): this machine joined a game, and no picture came from the host yet.')
      const canvas = new OffscreenCanvas(r.width, r.height)
      attachScreen(canvas)
      try {
        if (pic) paintPicture(pic, 1)
      } finally {
        attachScreen(r.canvas, r.scale)
        // Painting it noted the text of that screen: player 1's is what `ui()` says.
        if (pic && (options.player ?? 1) !== 1) {
          const mine = pictureOf(numbered(1))
          if (mine) {
            attachScreen(null)
            paintPicture(mine, 1)
            attachScreen(r.canvas, r.scale)
          }
        }
      }
      const blob = await canvas.convertToBlob({ type: 'image/png' })
      return await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.readAsDataURL(blob)
      })
    },
  }
}

/**
 * Imports game.js, from a URL of its own each time (so a restart gets fresh modules): its
 * modules' top-level code runs, and it gives its actors and services (see server/build.mjs).
 */
export async function importGame(code: string): Promise<GameModule> {
  ;(globalThis as { __lucarne?: unknown }).__lucarne = engine
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  try {
    return (await import(/* @vite-ignore */ url)) as GameModule
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function describe(err: unknown) {
  return describeGameError(err)
}
