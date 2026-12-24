// A game's web build (player.html, see server/export.mjs): it plays the game, and nothing
// else. The game's files sit in the build under game/, as they are in the game folder, with
// game/files.json listing them: the same Project and the same loading as Play in the editor
// (gamedata.ts) read them from there.
//
// What the editor's Play adds is not here: no play bar, no pause (Esc is the game's), no
// `window.lucarne`, no type check (a build is refused while the code has type errors). Each
// launch has a fresh seed. Online play goes through the engine's meeting point, as in the
// editor: a build and the editor play together when they hold the same game. Saves are the browser's, as in the
// editor (IndexedDB, under the game's name).

import { describeGameError, playGame } from '../../../runtime/engine'
import { DEFAULT_SETTINGS, screenSize } from '../../../runtime/game'
import { Runner } from '../../../runtime/runner'
import { freshSeed } from '../../../runtime/random'
import { openSaves } from '../../../runtime/saves'
import { resetSeats, setLocalPlayer } from '../../../runtime/players'
import { readLanguages } from '../../../runtime/language'
import { resetNet, setNetwork } from '../../../runtime/net/net'
import { shaderErrors } from '../../../runtime/gpu/webgl'
import { gameDataFrom, gameVersion, importGame, localPlayerId, meetingPoint } from './gamedata'
import { WebNetwork } from '../../../runtime/net/webrtc'
import { Project } from '../project'
import { IndexedSaves } from './saves'
import { readText, type Storage } from '../storage'
import { GAME_CODE_FILE } from '../../../server/layout.mjs'

/** game/files.json, written by the build: the game's name, and its files by folder ('' for the top). */
export interface BuildManifest {
  name: string
  files: Record<string, string[]>
}

/** Where the game's files are in the build. */
const GAME_DIR = 'game'

/** The game's files, as the build holds them: read only, fetched next to the page. */
class BuildStorage implements Storage {
  readonly kind = 'build'
  readonly readOnly = true
  readonly label: string

  constructor(private readonly manifest: BuildManifest) {
    this.label = manifest.name
  }

  private has(path: string) {
    // A file in a group of the board is listed with its folder's ("farm/cow.png" in sprites).
    const at = path.indexOf('/')
    return this.list(at < 0 ? '' : path.slice(0, at)).then((names) => names.includes(path.slice(at + 1)))
  }

  async read(path: string) {
    // A file the build does not have is a file the game does not have: no request for it.
    if (!(await this.has(path))) return null
    const res = await fetch(`${GAME_DIR}/${path}`)
    if (!res.ok) throw new Error(`${path} could not be read from the build (${res.status}).`)
    return new Uint8Array(await res.arrayBuffer())
  }

  async readAll(dir: string) {
    const names = await this.list(dir)
    const files = await Promise.all(names.map((name) => this.read(dir ? `${dir}/${name}` : name)))
    return new Map(names.map((name, i) => [name, files[i]!] as const))
  }

  async list(dir: string) {
    return this.manifest.files[dir] ?? []
  }

  async write(path: string): Promise<void> {
    throw new Error(`A web build writes no file (${path}).`)
  }

  async remove(path: string): Promise<void> {
    throw new Error(`A web build removes no file (${path}).`)
  }

  watch() {}
}

const canvas = document.getElementById('game') as HTMLCanvasElement
const message = document.getElementById('message') as HTMLElement

function say(text: string) {
  canvas.hidden = true
  message.hidden = false
  message.textContent = text
}

async function main() {
  const res = await fetch(`${GAME_DIR}/files.json`)
  if (!res.ok) throw new Error(`${GAME_DIR}/files.json is missing: this is not a whole build.`)
  const manifest = (await res.json()) as BuildManifest
  document.title = manifest.name
  const storage = new BuildStorage(manifest)
  const project = new Project(storage)
  await project.load()
  const code = await readText(storage, GAME_CODE_FILE)
  if (code === null) throw new Error(`${GAME_CODE_FILE} is missing from the build.`)
  const data = await gameDataFrom(project)
  // A build is made from a game whose shaders were read, not compiled: a compiler says the rest here.
  const broken = shaderErrors(data.shaders ?? [])
  if (broken.length) throw new Error(`The game's shaders do not compile:\n${broken.map((e) => `${e.file}:${e.line}:${e.col} ${e.message}`).join('\n')}`)

  setLocalPlayer(localPlayerId(), readLanguages(navigator.languages))
  resetSeats()
  resetNet()
  setNetwork(new WebNetwork(meetingPoint()), () => gameVersion(code, data))
  await openSaves(new IndexedSaves(manifest.name), (err) => console.error('A save could not be kept:', err))

  const runner: Runner = new Runner(
    canvas,
    (err) => say(`The game stopped on an error:\n\n${describeGameError(err, runner.seed)}`),
    (seed) => playGame(data, () => importGame(code), seed),
    freshSeed(),
    screenSize({ ...DEFAULT_SETTINGS, ...data.settings }),
  )
  // The window's own pixels: the runner picks the largest whole scale, and the canvas is shown
  // at one canvas pixel per display pixel, centered on black.
  const fit = () => {
    const dpr = window.devicePixelRatio || 1
    runner.fit(Math.floor(window.innerWidth * dpr), Math.floor(window.innerHeight * dpr))
    canvas.style.width = `${canvas.width / dpr}px`
    canvas.style.height = `${canvas.height / dpr}px`
  }
  // In an iframe (itch.io), the keys go to the game without a click on it first. The host page's
  // fullscreen button takes the focus when pressed, and going in or out of fullscreen resizes
  // the game's window: it takes the keys back then, or the keyboard would play the host page.
  window.addEventListener('resize', () => {
    fit()
    window.focus()
  })
  // Out of sight (another tab, another app on a phone), no update runs: without a pause, the
  // music would go on alone.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') runner.pause()
    else runner.resume()
  })
  fit()
  window.focus()
  await runner.start()
}

main().catch((err) => {
  console.error(err)
  say(`The game could not start:\n\n${describeGameError(err)}`)
})
