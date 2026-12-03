// Play mode: the game takes over the window, with a thin bar to pause or stop it.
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
import type { Button } from '../../runtime/input'
import { isPaused, pauseHolders, waitingScripts } from '../../runtime/scripts'
import { Runner } from '../../runtime/runner'
import { freshSeed } from '../../runtime/random'
import { allSaves, openSaves, savesFromOutside } from '../../runtime/saves'
import { attachScreen, writtenText } from '../../runtime/screen'
import { serviceNamed, serviceNames } from '../../runtime/services'
import { Sprite, type SpriteData } from '../../runtime/sprites'
import { heardSounds } from '../../runtime/sounds'
import { isAnimation } from '../../runtime/animation'
import { Signal } from '../../runtime/scripts'
import { time } from '../../runtime/time'
import { Actor, actorName, camera, drawWorld, schemaOf, worldActors } from '../../runtime/world'
import { gameService } from '../../runtime/services'
import type { Bitmap } from './bitmap'
import { TRANSPARENT } from './color'
import { h } from './dialog'
import { icon } from './icons'
import { currentPage } from './menu'
import { NO_GAME_SETTINGS, noGame } from './nogame'
import { toImageData } from './png'
import type { Project, SpriteFiles } from './project'
import { IndexedSaves } from './saves'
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
  private readonly message: HTMLElement
  private readonly caption: HTMLElement
  private readonly pauseButton: HTMLButtonElement
  private readonly timings: HTMLElement
  private readonly seedLabel: HTMLElement
  private readonly errorsLabel: HTMLElement
  private readonly savesButton: HTMLButtonElement
  private readonly savesMenu: HTMLElement
  private timingsTimer = 0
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
      className: 'icon',
      title: 'Pause (Esc)',
      'aria-label': 'Pause',
      html: icon('pause'),
      onclick: () => this.togglePause(),
    })
    const stop = h('button', {
      type: 'button',
      className: 'icon',
      title: 'Stop and go back to the editor',
      'aria-label': 'Stop',
      html: icon('stop'),
      onclick: () => this.stop(),
    })
    this.canvas = h('canvas', { className: 'play-canvas' })
    this.message = h('div', { className: 'play-message', hidden: true })
    this.caption = h('div', { className: 'play-caption', hidden: true })
    this.stage = h('div', { className: 'play-stage' },
      h('div', { className: 'play-screen' }, this.canvas, this.caption), this.message)
    this.timings = h('span', { className: 'play-timings muted', title: 'Time per update and per displayed frame, out of 16.7 ms' })
    this.seedLabel = h('span', { className: 'play-seed muted', title: 'The seed of this Play: ?play&seed=… plays it again' })
    this.errorsLabel = h('span', { className: 'play-errors', hidden: true })
    this.savesMenu = h('div', { className: 'play-saves-menu', hidden: true })
    this.savesButton = h('button', {
      type: 'button',
      className: 'play-saves',
      title: "The game's saves, kept in this browser",
      onclick: () => this.toggleSaves(),
    }, 'Saves')
    this.root = h('div', { id: 'play-mode', hidden: true },
      h('header', { className: 'page-bar play-bar' }, this.pauseButton, stop, this.errorsLabel, h('span', { className: 'spacer' }),
        h('span', { className: 'play-saves-wrap' }, this.savesButton, this.savesMenu), this.seedLabel, this.timings),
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
      this.say(`The game stopped on an error:\n\n${describeGameError(err, runner.seed)}${stackOf(err)}`, true)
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
      if (!this.savesMenu.hidden) this.savesMenu.hidden = true
      else if (this.runner) this.togglePause()
      else this.stop()
    }
  }

  private show(on: boolean) {
    this.root.hidden = !on
    document.body.dataset.playing = String(on)
    clearInterval(this.timingsTimer)
    if (on) this.timingsTimer = window.setInterval(() => this.renderTimings(), 500)
    this.savesMenu.hidden = true
  }

  /** How long the game takes, against the 16.7 ms an update may take. */
  private renderTimings() {
    const t = this.runner?.timings
    if (!t || this.runner?.paused) return
    const hz = t.frame > 0 ? ` · ${Math.round(1000 / t.frame)} Hz` : ''
    this.timings.textContent = `update ${t.update.toFixed(2)} ms · draw ${t.draw.toFixed(2)} ms${hz}`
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

  private say(text: string | null, error = false) {
    this.message.hidden = text === null
    this.message.classList.toggle('error', error)
    this.message.replaceChildren(h('pre', {}, text ?? ''))
    this.canvas.hidden = text !== null
    if (text !== null) this.caption.hidden = true
  }

  /** Shows whether the game runs or is paused (the AI handle pauses it too), its seed and its errors. */
  renderBar() {
    const paused = this.runner?.paused ?? false
    this.pauseButton.disabled = !this.runner
    this.pauseButton.innerHTML = icon(paused ? 'play' : 'pause')
    this.pauseButton.title = paused ? 'Resume (Esc)' : 'Pause (Esc)'
    this.pauseButton.setAttribute('aria-label', paused ? 'Resume' : 'Pause')
    this.root.classList.toggle('paused', paused)
    this.seedLabel.textContent = this.runner ? `seed ${this.runner.seed}` : ''
    const n = this.typeErrors.length
    this.errorsLabel.hidden = n === 0 && !this.saveFailure
    this.errorsLabel.textContent = n ? `${n} type error${n === 1 ? '' : 's'}` : (this.saveFailure ?? '')
    this.errorsLabel.title = n ? formatTypeErrors(this.typeErrors) : (this.saveFailure ?? '')
  }

  /** The Saves menu: every save, each deletable, and Clear all. */
  private toggleSaves() {
    if (!this.savesMenu.hidden) {
      this.savesMenu.hidden = true
      return
    }
    this.renderSaves()
    this.savesMenu.hidden = false
  }

  private renderSaves() {
    const keys = Object.keys(allSaves())
    const remove = (key: string | null) => async () => {
      await (key === null ? savesFromOutside.clear() : savesFromOutside.remove(key))
      this.renderSaves()
    }
    this.savesMenu.replaceChildren(
      ...(keys.length
        ? keys.map((k) => h('div', { className: 'play-save' }, h('span', {}, k),
          h('button', { type: 'button', className: 'icon', title: `Delete the save ${k}`, 'aria-label': `Delete ${k}`, html: icon('delete'), onclick: remove(k) })))
        : [h('div', { className: 'muted' }, 'No saves yet.')]),
      h('button', { type: 'button', disabled: keys.length === 0, onclick: remove(null) }, 'Clear all'),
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
    this.canvas.style.width = `${this.canvas.width / dpr}px`
    this.canvas.style.height = `${this.canvas.height / dpr}px`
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
  const [{ value: settings }, board, sounds, maps] = await Promise.all([project.loadSettings(), project.readBoard(), project.loadSounds(), project.loadMaps()])
  const items = (keep: (name: string) => boolean) => [...board].filter(([name]) => keep(name)).map(([name, files]) => [name, files.value] as [string, SpriteFiles])
  const [sprites, fonts, tilesets] = await Promise.all([
    loadSprites(project, items((name) => !isTileset(name) && !isFont(name))),
    loadFonts(project, items(isFont)),
    loadTilesets(project, items(isTileset)),
  ])
  return {
    settings,
    palette: project.palette,
    sprites,
    fonts,
    sounds: [...sounds].map(([name, sound]) => ({ name, sound: readOrThrow(sound.value) })),
    tilesets,
    maps: [...maps.values()].map((map) => readOrThrow(map.value)),
  }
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
      return { name: tilesetName(name), sheet: toCanvas(sprite.frames[0]), solid: sprite.meta.solid, above: sprite.meta.above }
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
    box: meta.box,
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
 *                                       // → { ticks, paused, actors, sounds: ['jump'] }: the sounds played, not heard
 *   lucarne.actors()              // [{ actor: 'hero', id: 'k3f9a2x1', map: 'town', x: 267, y: 120, … }]
 *   lucarne.services()            // { inventory: { coins: 3, items: ['key'] }, … }
 *   lucarne.scripts()             // [{ by: 'service dialogue', waiting: 'press action' }]
 *   lucarne.pause()               // { paused: true, holders: ['service dialogue'] }
 *   lucarne.saves()               // { slot1: { … } }; lucarne.saves.set(key, value), .remove(key), .clear()
 *   lucarne.seed()                // the seed of this Play
 *   await lucarne.play({ seed })  // the game again from scratch (?play&seed=42 too)
 *   lucarne.typeErrors()          // [{ file, line, col, message }] from the last type check
 *   lucarne.ui()                  // the text on screen: ['♥ 3', 'Want a sword?']
 *   lucarne.camera()              // { x, y, map }: where the camera is, and in which map
 *   lucarne.picture()             // the frame at game resolution, as a PNG data URL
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
  ;(window as unknown as { lucarne: unknown }).lucarne = {
    async step(count = 1, buttons: Button[] = []) {
      checkTypes()
      heardSounds()
      const r = runner()
      const done = r.step(count, buttons)
      player.renderBar()
      await done
      return { ticks: time.ticks, paused: isPaused(), actors: describeActors(), sounds: heardSounds() }
    },
    async play(options: { seed?: number } = {}) {
      await player.play(options)
      checkTypes()
      runner()
    },
    actors: describeActors,
    services: describeServices,
    camera: () => ({ x: camera.x, y: camera.y, map: camera.map }),
    ui: () => writtenText().map((t) => t.text),
    scripts: waitingScripts,
    pause: () => ({ paused: isPaused(), holders: pauseHolders() }),
    saves,
    seed: () => runner().seed,
    typeErrors: () => player.typeErrors.map((e) => ({ ...e })),
    timings: () => ({ ...runner().timings }),
    /** The world as shown now, at 1 display pixel per game pixel. */
    async picture() {
      const r = runner()
      const canvas = new OffscreenCanvas(r.width, r.height)
      attachScreen(canvas)
      try {
        const g = gameService()
        drawWorld(1, g?.draw ? () => g.draw!() : undefined, g?.ui ? () => g.ui!() : undefined)
      } finally {
        attachScreen(r.canvas, r.scale)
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

const round = (v: number) => Math.round(v * 1000) / 1000

/**
 * A value as the AI handle shows it, JSON-safe: an actor as `{ actor, id }`, an animation as
 * `{ sprite, frame, speed }`, a signal as "signal", a sprite by its name; numbers rounded;
 * what has no plain form (a function, an object of a class) is left out (undefined).
 */
function plain(v: unknown, depth = 0): unknown {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v
  if (typeof v === 'number') return Number.isFinite(v) ? round(v) : String(v)
  if (typeof v !== 'object' || depth > 8) return undefined
  if (v instanceof Actor) return { actor: actorName(v.constructor) ?? v.constructor.name, id: v.id }
  if (isAnimation(v)) return { sprite: v.sprite.name, frame: v.frame, speed: v.speed }
  if (v instanceof Signal) return 'signal'
  if (v instanceof Sprite) return v.name
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1) ?? null)
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return undefined
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) {
    const p = plain(x, depth + 1)
    if (p !== undefined) out[k] = p
  }
  return out
}

/** Each actor's name, id, map and position; its declared values, then its plain fields as they
 * are now; and its box where it is in the world, to check walls without a picture. */
function describeActors() {
  return worldActors()
    .filter((t) => !t.removed)
    .map((t) => {
      const out: Record<string, unknown> = { actor: actorName(t.constructor) ?? t.constructor.name, id: t.id, map: t.map, x: round(t.x), y: round(t.y) }
      const fields = t as unknown as Record<string, unknown>
      for (const d of schemaOf(t.constructor).declarations) out[d.name] = plain(fields[d.name]) ?? null
      for (const [k, v] of Object.entries(t)) {
        if (k in out) continue
        const p = plain(v)
        if (p !== undefined) out[k] = p
      }
      if (t.box) {
        const { x, y, width, height } = t.box
        out.box = { x: round(t.x + x), y: round(t.y + y), width, height }
      }
      return out
    })
}

/** Each service's plain fields, by name. */
function describeServices() {
  const out: Record<string, Record<string, unknown>> = {}
  for (const name of serviceNames()) {
    const s = serviceNamed(name)
    if (!s) continue
    out[name] = plain(Object.fromEntries(Object.entries(s))) as Record<string, unknown>
  }
  return out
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
