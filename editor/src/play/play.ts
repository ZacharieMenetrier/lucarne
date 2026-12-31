// Play mode: the game takes over the window, under a bar of the same height as the editor's.
// Its Stop button sits where Play was, in the same shape, its round light turned square (dark,
// not Play's light chip, so as not to pull the eye from the game): the click that starts the
// game stops it. On the left, the game's state, two toggles over the game (Boxes: the world's
// boxes; Info: a card with the seed and the time an update and a drawing take, next to the
// screen's rate, which it is about). On the right, by weight: the Saves menu, quiet; the
// controls of its time on one strip, in a player's order (Restart, Pause, Step: one update,
// paused); then Stop, the bar's one main action.
//
// The game's code is game.js, in the game folder. The local server rebuilds it from actors/,
// services/ and code/ and type-checks it just before playing (a type error blocks Play, as a
// build error does); without the server, it is the file synced from GitHub. It gets the engine
// through globalThis.__lucarne (see server/build.mjs).
//
// A Play starts the engine from scratch (runtime/engine.ts): its saves loaded from IndexedDB
// (see saves.ts), a fresh seed unless one is given, and game.js imported from a new URL, so
// that `game.restart()` gets fresh modules too.

import { describeGameError, playGame, type GameData, type GameModule } from '../../../runtime/engine'
import { DEFAULT_SETTINGS, screenSize } from '../../../runtime/game'
import { waitingScripts } from '../../../runtime/scripts'
import { Runner, type Hold } from '../../../runtime/runner'
import { freshSeed } from '../../../runtime/random'
import { allSaves, openSaves, savesFromOutside } from '../../../runtime/saves'
import { pictureImage, writtenText } from '../../../runtime/frame'
import { feltLog } from '../../../runtime/rumble'
import { heardLog, heardSounds } from '../../../runtime/sound/hearing'
import { loopsAt } from '../../../runtime/sound/sounds'
import { addPlayer, playerNumbered, players, removePlayer, resetSeats, setHeadless, setLocalPlayer } from '../../../runtime/players'
import { readLanguages } from '../../../runtime/language'
import { hostAlone, netStats, resetNet, setNetwork } from '../../../runtime/net/net'
import { lineNow, setLine, type Line } from '../../../runtime/net/line'
import { WebNetwork } from '../../../runtime/net/webrtc'
import { time } from '../../../runtime/time'
import { camera } from '../../../runtime/camera'
import { gameFrozen, worldBoxes } from '../../../runtime/world'
import { pictureOf } from '../../../runtime/pictures'
import { counted, h, toast } from '../dialog'
import { icon } from '../icons'
import { tagColor, tagFill } from '../tagcolors'
import { currentPage, dropdown } from '../menu'
import type { Project } from '../project'
import { gameDataFrom, gameVersion, importGame, localPlayerId, meetingPoint } from './gamedata'
import { shaderErrors } from '../../../runtime/gpu/webgl'
import { IndexedSaves } from './saves'
import { mapStack, type CodePlace, type SourceMap } from '../code/code'
import { openCode } from '../code/codelinks'
import { describeActors, describeBoxes, describeServices } from './handle'
import { PlayLog, plainRow } from './log'
import { LogPanel } from './logpanel'
import { keepLog } from '../../../runtime/log'
import { readText, type Storage } from '../storage'
import { ACTORS_DIR, GAME_CODE_FILE } from '../../../server/layout.mjs'

/** A type error found by `tsc` in the game's code (see server/build.mjs), or a mistake in a shader (shaders/<name>.glsl). */
export interface TypeError {
  file: string
  line: number
  col: number
  message: string
}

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
  /** This page is a server with nobody at it (`lucarne host`): ?play&host. */
  private hosting = false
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
  /** What the game wrote with log(), and the panel that shows it. */
  readonly log = new PlayLog()
  private readonly logPanel: LogPanel
  /** The source map of the game.js that plays: the server's own changes when the code is saved. */
  private sourceMap: SourceMap | null = null
  private readonly savesButton: HTMLButtonElement
  private readonly savesMenu: HTMLElement
  private readonly closeSaves: () => void
  private timingsTimer = 0
  /** The game showed another's (as a guest) at the last look: the bar changes when it stops. */
  private wasWatching = false
  private readonly resize = new ResizeObserver(() => this.fit())
  private loading: Promise<void> | null = null
  /** Set by `stop`: a game still loading then never starts (it would run hidden). */
  private cancelled = false
  /** The type errors of the last build (they block Play: docs/folder.md). */
  typeErrors: TypeError[] = []
  /** What the store could not keep (a save still in memory): shown in the bar. */
  private saveFailure: string | null = null

  constructor(
    private readonly project: Project,
    /** Saves what the editor has not saved yet, so the game plays the sprites as drawn. */
    private readonly saveFirst: () => Promise<void>,
    /** After Stop: the editor is under the game, unless the page is ?play (main.ts). */
    private readonly stopped: () => void = () => {},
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
      html: '<span>Stop</span>',
      onclick: () => this.stop(),
    })
    this.canvas = h('canvas', { className: 'play-canvas' })
    this.boxesCanvas = h('canvas', { className: 'play-boxes', hidden: true })
    this.message = h('div', { className: 'play-message', hidden: true })
    this.stage = h('div', { className: 'play-stage' },
      h('div', { className: 'play-canvas-wrap' }, this.canvas, this.boxesCanvas), this.message)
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
      className: 'icon play-toggle',
      title: 'Info: the seed and the timings',
      'aria-label': 'Info',
      'aria-pressed': 'false',
      html: icon('info'),
      onclick: () => this.toggleInfo(),
    })
    this.errorsLabel = h('span', { className: 'play-errors', hidden: true })
    this.savesMenu = h('div', { className: 'menu-list play-saves-menu', role: 'menu', hidden: true })
    // A menu: its chevron says so.
    this.savesButton = h('button', {
      type: 'button',
      className: 'play-tool',
      title: "The game's saves, kept in this browser",
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      html: `<span>Saves</span>${icon('expand')}`,
    })
    const saves = h('div', { className: 'menu play-saves' }, this.savesButton, this.savesMenu)
    // Like Info, next to it: both show over the game what it does not show itself.
    this.boxesButton = h('button', {
      type: 'button',
      className: 'icon play-toggle',
      title: "Boxes: each actor's physics box (outlined) and the areas it occupied in the last update (filled), in their tag's color",
      'aria-pressed': 'false',
      'aria-label': 'Boxes',
      html: icon('boxes'),
      onclick: () => this.toggleBoxes(),
    })
    this.logPanel = new LogPanel(this.log, (p) => this.openPlace(p))
    this.closeSaves = dropdown(saves, this.savesButton, this.savesMenu, () => this.renderSaves())
    this.root = h('div', { id: 'play-mode', hidden: true },
      h('header', { className: 'page-bar play-bar' },
        this.status,
        this.boxesButton, this.infoButton, this.logPanel.button,
        this.hz, this.online, this.errorsLabel,
        h('span', { className: 'spacer' }),
        saves,
        h('div', { className: 'play-transport', role: 'group', 'aria-label': 'Time' },
          this.restartButton, this.pauseButton, this.stepButton),
        stop),
      this.stage, this.logPanel.panel)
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
  play(options: { seed?: number; host?: boolean } = {}): Promise<void> {
    if (this.loading) return this.loading
    this.loading = this.start(options).finally(() => {
      this.loading = null
      this.renderBar()
    })
    this.renderBar()
    return this.loading
  }

  private async start(options: { seed?: number; host?: boolean }) {
    this.hosting = options.host === true
    this.cancelled = false
    ;(document.activeElement as HTMLElement | null)?.blur()
    this.runner?.stop()
    this.runner = null
    this.log.start(null)
    this.show(true)
    this.say('Loading…')
    try {
      await this.saveFirst()
      await useEngine(async () => {
        const code = await this.loadCode()
        if (code === null) return
        this.sourceMap = await this.loadSourceMap()
        const data = await gameDataFrom(this.project)
        // A shader that does not compile blocks Play as a type error does, listed with them.
        const broken = shaderErrors(data.shaders ?? [])
        if (broken.length) {
          this.typeErrors = broken
          this.sayErrors()
          return
        }
        // A new Play: nobody is online, and this machine is player 1, with its own id.
        // (A server with nobody at it has no player 1: the first who joins is.)
        setHeadless(options.host === true)
        setLocalPlayer(localPlayerId(), this.languages ?? readLanguages(navigator.languages))
        resetSeats()
        resetNet()
        // Online play goes through the meeting point: guests must have the same game.
        setNetwork(new WebNetwork(meetingPoint()), () => gameVersion(code, data))
        await openSaves(new IndexedSaves(this.storage.label), (err) => {
          this.saveFailure = `A save could not be kept (it stays until the editor closes): ${describe(err)}`
          console.error(err)
          this.renderBar()
        })
        await this.run(data, async () => importGame(code), options.seed)
        if (options.host && this.runner) serveAlone(() => this.runner !== null)
      })
    } catch (err) {
      this.say(`The game could not start:\n\n${describe(err)}`, true)
    }
    // Whatever kept the game from starting (its type errors too) is on this page, which nobody reads.
    if (this.hosting && !this.runner) void tellServer({ error: this.message.innerText || 'The game could not start.' })

  }

  /** Runs a game: its data, how its code is imported, and the seed (fresh when none). */
  private async run(data: GameData, load: () => Promise<GameModule>, seed?: number) {
    if (this.cancelled) return
    const size = screenSize({ ...DEFAULT_SETTINGS, ...data.settings })
    const runner = new Runner(this.canvas, (err) => {
      if (this.runner !== runner) return
      this.runner = null
      this.renderBar()
      this.say(`The game stopped on an error:\n\n${describeGameError(err, runner.seed)}`, true)
      this.showPlaces(err)
    }, (s) => playGame(data, load, s), seed ?? freshSeed(), size)
    this.runner = runner
    this.log.start(this.sourceMap)
    keepLog((values, by, tick) => this.log.write(values, by, tick, new Error().stack ?? ''))
    this.say(null)
    this.fit()
    await runner.start()
    this.renderBar()
  }

  /** Says what blocks Play: type errors, and mistakes in the shaders. */
  private sayErrors() {
    const n = this.typeErrors.length
    this.say(`The game has ${counted(n, 'error')} to fix (its code's types, its texts, its shaders): it plays once there are none.\n\n${formatTypeErrors(this.typeErrors)}`, true)
  }

  /** The game has no code yet: says so, and how to start one. */
  private sayNoGame() {
    const where = this.storage.kind === 'server' ? 'in the game folder, then press ▶ again.' : 'on the Mac, push it, then sync here.'
    this.say(h('div', {},
      h('p', { className: 'play-message-title' }, 'No game yet'),
      h('p', {}, 'Write an actor in ', h('code', {}, `${ACTORS_DIR}/`), ` ${where}`)))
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
    keepLog(null)
    this.show(false)
    this.stopped()
  }

  /** The languages the next Plays are in, instead of the machine's: the one shown on the Texts page,
   * or by the AI handle (see `lucarne.language`). */
  languages: string[] | null = null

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
      this.sayErrors()
      return null
    }
    if ('code' in got) return got.code
    if (this.storage.kind === 'server' && got.built) this.say('game.js is missing from the game folder.')
    else this.sayNoGame()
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
    this.logPanel.follow(on)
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
    if (net.role === 'host') this.online.textContent = `${net.code ? `Code ${net.code} · ` : ''}${counted(net.guests, 'guest')} · ${net.bytes} B/update`
    else if (net.role === 'guest') this.online.textContent = `Guest · ${net.ping} ms ping · ${net.ahead} ahead · ${net.behind} ms buffered · ${net.bytes} B/update`
    // A line made bad on purpose (lucarne.line) says so, or a slow game would be blamed on the network.
    const line = lineNow()
    if (line && net.role) this.online.textContent += ` · line ${line.latency ?? 0}${line.jitter ? `–${(line.latency ?? 0) + line.jitter}` : ''} ms${line.loss ? `, ${Math.round(line.loss * 100)}% lost` : ''}`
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
   * its source map, which the server keeps): links that open the Code page there. Without
   * the server (no source), the frames of game.js as they are.
   */
  private showPlaces(err: unknown) {
    const stack = err instanceof Error ? (err.stack ?? '') : ''
    const places = this.sourceMap ? mapStack(stack, this.sourceMap) : []
    if (!places.length) {
      const frames = stackOf(err)
      if (frames) this.message.append(h('pre', { className: 'muted' }, frames.trim()))
      return
    }
    this.message.append(h('div', { className: 'play-error-places' }, ...places.map((p) => h('div', {},
      h('a', {
        className: 'play-error-place',
        onclick: () => this.openPlace(p),
      }, `${p.file}:${p.line}:${p.col}`)))))
  }

  /** Leaves the game for a line of its code, on the Code page. */
  private openPlace(p: CodePlace) {
    this.stop()
    openCode?.(p.file, p.line, p.col)
  }

  /** The source map of the game.js just built, or null without the server: places stay unmapped. */
  private async loadSourceMap(): Promise<SourceMap | null> {
    if (this.storage.kind !== 'server') return null
    try {
      const res = await fetch('/__lucarne/build/map', { cache: 'no-store' })
      return res.ok ? ((await res.json()) as SourceMap) : null
    } catch {
      return null
    }
  }

  /** Shows a message in the game's place (text, or what to show as it is), or the game again (null). */
  private say(text: string | HTMLElement | null, error = false) {
    // A server with nobody at it has nobody to read it: the command that runs it prints it.
    if (error && this.hosting) void tellServer({ error: typeof text === 'string' ? text : (text?.textContent ?? '') })
    this.message.hidden = text === null
    this.message.classList.toggle('error', error)
    this.message.replaceChildren(typeof text === 'string' || text === null ? h('pre', {}, text ?? '') : text)
    this.canvas.hidden = text !== null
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
    this.errorsLabel.textContent = n ? counted(n, 'type error') : (this.saveFailure ? 'A save was not kept' : '')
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
    r.fit(Math.floor(box.width * dpr), Math.floor(box.height * dpr))
    this.canvas.style.width = this.boxesCanvas.style.width = `${this.canvas.width / dpr}px`
    this.canvas.style.height = this.boxesCanvas.style.height = `${this.canvas.height / dpr}px`
  }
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
 * game.js, rebuilt from actors/, services/ and code/ first by the server, with the type errors
 * `tsc` found (without it, the file synced from GitHub, and none), or why there is none: no code yet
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


/**
 * `window.lucarne`, to drive the game from a script (what an AI uses to test it), in play
 * mode. Everything works with the page hidden: the game only moves when told to.
 *
 *   await lucarne.step(60, ['right'])   // one second with "right" held, then shows the result
 *                                       // → { ticks, frozen, actors, sounds: ['jump'], rumbles: [{ strength, updates }], log }: the sounds played, not heard, the rumbles, not felt, and what log() wrote
 *   await lucarne.step(60, { 1: ['right'], 2: ['south'] })    // each player's buttons
 *   await lucarne.step(1, { pointers: [{ x: 40, y: 20 }] })    // a finger on the screen (game pixels): a tap
 *   await lucarne.step(1, { buttons: ['east'], device: 'nintendo' })   // what input.device says
 *   lucarne.join()                // a player joins, as a guest would: their number (2 to 8)
 *   lucarne.leave(2)              // player 2 leaves
 *   lucarne.language('sv')        // player 1's device says it reads Swedish, in the next Plays too; ('sv', 2): player 2's
 *   lucarne.players()             // [{ number: 1, id, languages: ['sv-SE', 'en'], camera: { x, y, map }, music: 'forest', loops: ['rain'] }, …]
 *   lucarne.heard(2)              // the sounds player 2 heard during the last steps
 *   lucarne.line({ latency: 80, jitter: 30, loss: 0.1 })   // this window's messages leave late (ms), unevenly, some never: a far-away player; null: as they are
 *   lucarne.online()              // { role: 'host' | 'guest' | null, code, guests, bytes, behind, ping, ahead }: bytes per update; on a guest, how late it shows the others and its ping (ms), and how many updates ahead it shows its own player
 *   lucarne.actors()              // [{ actor: 'hero', id: 'k3f9a2x1', map: 'town', x: 267, y: 120, … }]
 *   lucarne.boxes()               // [{ actor: 'hero', id, kind: 'box' | 'area', tag: 'hurt', x, y, width, height }]: physics boxes, and the areas the last update occupied
 *   lucarne.services()            // { inventory: { coins: 3, items: ['key'] }, … }
 *   lucarne.scripts()             // [{ by: 'service dialogue', waiting: 'press south' }]
 *   lucarne.saves()               // { slot1: { … } }; lucarne.saves.set(key, value), .remove(key), .clear()
 *   lucarne.seed()                // the seed of this Play
 *   await lucarne.play({ seed })  // the game again from scratch (?play&seed=42 too)
 *   lucarne.typeErrors()          // [{ file, line, col, message }] from the last type check, and the shaders'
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
    if (player.typeErrors.length) throw new Error(`The game has errors to fix (its code's types, its texts, its shaders):\n${formatTypeErrors(player.typeErrors)}`)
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
      player.log.mark()
      feltLog(1)
      const r = runner()
      const done = r.step(count, buttons)
      player.renderBar()
      await done
      return { ticks: time.ticks, frozen: gameFrozen(), actors: describeActors(), sounds: heardSounds(), rumbles: feltLog(1), log: player.log.sinceMark().map(plainRow) }
    },
    async play(options: { seed?: number } = {}) {
      await player.play(options)
      checkTypes()
      runner()
    },
    join() {
      runner()
      return addPlayer(`ai-${Date.now().toString(36)}`, () => ({ buttons: [] }), players[0].seat.languages).number
    },
    language(tag: string, n = 1) {
      runner()
      const languages = readLanguages([tag])
      if (!languages.length) throw new Error(`language(): "${String(tag)}" is not a language tag: 'en', 'sv', 'pt-BR'.`)
      numbered(n).readsNow(languages)
      if (n === 1) player.languages = languages
    },
    leave(n: number) {
      runner()
      removePlayer(numbered(n).number)
    },
    players: () => players.map((p) => ({ number: p.number, id: p.id, languages: [...p.seat.languages], camera: { x: p.camera.x, y: p.camera.y, map: p.camera.map }, music: p.music?.name ?? null, loops: loopsAt(p) })),
    heard: (n = 1) => heardLog(numbered(n).number),
    online: netStats,
    line(to: Line | null) {
      setLine(to)
    },
    actors: describeActors,
    boxes: describeBoxes,
    services: describeServices,
    camera: () => ({ x: camera.x, y: camera.y, map: camera.map }),
    ui: () => writtenText().map((t) => t.text),
    scripts: waitingScripts,
    /** Every row of Play's Log. */
    log: () => player.log.rows.map(plainRow),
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
      // Rendered as the screen is, at one pixel per game pixel, and read back (transparent
      // while the GPU cannot paint: a lost context).
      const canvas = new OffscreenCanvas(r.width, r.height)
      const ctx = canvas.getContext('2d')!
      const image = pic && pictureImage(pic)
      if (image) ctx.putImageData(image, 0, 0)
      const blob = await canvas.convertToBlob({ type: 'image/png' })
      return await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.readAsDataURL(blob)
      })
    },
  }
}

export function describe(err: unknown) {
  return describeGameError(err)
}

/** What a server with nobody at it tells the command that runs it (`lucarne host`, server/host.mjs). */
function tellServer(report: { code?: string; failed?: string; players?: number; error?: string; said?: string; alive?: true }) {
  return fetch('/__lucarne/hosting', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) }).catch(() => {})
}

/** Opens the game to players for as long as it runs, and says its code and how many play. */
/** A server says it is running every this many seconds. */
const ALIVE_TICKS = 5

function serveAlone(running: () => boolean) {
  // What the engine and the game say when something goes wrong (a player let go) has nobody to
  // read it on this page: the command prints it.
  const error = console.error
  console.error = (...values: unknown[]) => {
    error(...values)
    void tellServer({ said: values.map((v) => (v instanceof Error ? v.message : String(v))).join(' ') })
  }
  // The server's key is its computer's (host.mjs keeps it): it opens the same room every time.
  void fetch('/__lucarne/hosting').then((res) => res.json()).then(
    ({ key }: { key: string }) => running() && hostAlone(key, (code) => void tellServer({ code }), (failed) => void tellServer({ failed })),
    () => void tellServer({ error: 'The server\'s key could not be read.' }),
  )
  let said = -1
  let told = 0
  const timer = setInterval(() => {
    if (!running()) clearInterval(timer)
    else if (players.length !== said) void tellServer({ players: (said = players.length) })
    // Still running: a page the command hears nothing from for long is started again (host.mjs).
    else if (++told % ALIVE_TICKS === 0) void tellServer({ alive: true })
  }, 1000)
}
