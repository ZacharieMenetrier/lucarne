// The engine's one way in: it empties the engine, gives it a game, starts it, and runs its
// updates and frames. Every part of the engine keeps its own state (the world in world.ts, the
// sprites in sprites.ts…), and this is the only place that sets them all, so a game never
// starts on pieces of an older one. The editor plays a game, draws its actors on the World
// page and shows the night scene through it; the tests start from it too.
//
// A game starts in this order (`playGame`), and `game.restart()` does it all again:
//
//   1. loadGame: settings, palette, shaders, sprites, tiles, fonts, sounds and maps; the clocks at 0,
//      the camera, `random` seeded. (The saves are loaded before, once per Play: see
//      saves.ts.)
//   2. game.js is imported: the modules' top-level code runs, and may not change the world.
//   3. The actors and services are registered, with their checks.
//   4. Every service is built, in file-name order.
//   5. Each service's create() runs, in file-name order.
//   6. Every placed actor is built and put in the world, map by map; ids and links checked.
//   7. Each placed actor's create() runs, in the same order.
//   8. The first pictures are recorded (see pictures.ts), and the runner paints player 1's.
//
// One update (`updateGame`): it begins; each player's actors run their `control()` (see
// world.ts); the waiting scripts wake (see scripts.ts), a frozen
// actor's skipped; the cameras follow; removed actors leave the lists, and the update ends.
// Then each player's picture is recorded and their sounds mixed. There is no actor loop: what
// actors do each update is their scripts, woken.
//
// `emptyWorld` takes the actors out and keeps the rest: the World page runs the game's code to
// draw its actors, then lets them go (a large game's thousands).

import { followCameras, resetCameras, settleCameras, startCameras } from './camera'
import { DEFAULT_SETTINGS, screenSize, type GameSettings } from './game'
import { setFonts, type FontData } from './fonts'
import { setTexts } from './texts'
import type { TextsFile } from '../server/texts.mjs'
import { resetInput } from './input'
import { setLayers } from './layers'
import { setMaps, type MapData, type TilesetData } from './maps'
import { blame, blameOf, inPhase, setPhase } from './phase'
import { seedRandom } from './random'
import { declareValues, setScreenSize } from './screen'
import { buildServices, createServices, gameService, registerServices, resetServices } from './services'
import { setSounds, type SoundData } from './sound/sounds'
import { setSongs, type SongEntry } from './sound/music'
import type { Instrument } from './sound/sound'
import { resetRumbles, settleRumbles } from './rumble'
import { mixSounds, resetHearing } from './sound/hearing'
import { pictureOf, recordPictures, resetPictures } from './pictures'
import { paintPicture, useRender, type Frame } from './frame'
import { newArt, type ShaderData } from './paint'
import { localPlayer, players, seatPlayers } from './players'
import { setSprites, type SpriteData } from './sprites'
import { setTags } from './tags'
import { resetScripts, wakeScripts } from './scripts'
import { resetTime } from './time'
import { endWorldUpdate, placeActors, registerActors, resetActorClasses, resetWorld, runControls, startUpdate } from './world'
import { controlFrames } from './net/net'
import { resetSeen } from './net/seen'
import { resetSnapshots } from './net/snapshot'

/** Everything a game is besides its code, as the editor reads it from the game folder. */
export interface GameData {
  settings?: GameSettings
  /** The palette's colors ("#1a1c2c"). */
  palette?: string[]
  /** Each color's shadow, as chosen in the editor (palette.json's `shadows`, see palette.ts):
   * art data, which the engine itself does not draw with; shaders read it (`shadowOf()`). */
  shadows?: Record<string, string>
  /** The game's shaders, as saved (shaders/<name>.glsl). */
  shaders?: ShaderData[]
  sprites?: SpriteData[]
  fonts?: FontData[]
  /** The game's texts in each of its languages (texts.json). */
  texts?: TextsFile
  sounds?: SoundData[]
  songs?: SongEntry[]
  /** The instruments the songs and the sounds play with: the engine's, and the game's own over them. */
  instruments?: (name: string) => Instrument | undefined
  tilesets?: TilesetData[]
  maps?: MapData[]
}

/**
 * What game.js exports (see server/build.mjs): the default export of each file, by name, and
 * the `render` and `values` of the game's own render.ts, when it has one.
 */
export interface GameModule {
  actors?: Record<string, unknown>
  services?: Record<string, unknown>
  render?: unknown
  /** What render.ts declares for `screen.set`, when it does. */
  values?: unknown
}

/**
 * Empties the engine (no actor, no class, no service, no script, the clocks at zero, the
 * camera at (0, 0)) and gives it the game's data, `random` seeded with `seed`. The screen has
 * the game's size from here on, so the game's code may use `screen.width` at its top level.
 */
export function loadGame(data: GameData = {}, seed = 0) {
  // What a settings object leaves out gets its default (a test gives the screen alone).
  const settings: GameSettings = { ...DEFAULT_SETTINGS, ...data.settings }
  setPhase('idle')
  resetScripts()
  resetWorld()
  resetCameras()
  resetActorClasses()
  resetServices()
  resetTime()
  resetInput()
  resetPictures()
  resetHearing()
  resetRumbles()
  // What was sent to the players online, and where its actors were, was of the game before.
  resetSnapshots()
  resetSeen()
  seatPlayers()
  seedRandom(seed)
  setScreenSize(screenSize(settings))
  setTags(settings)
  setLayers(settings)
  newArt(data)
  useRender(null)
  declareValues(undefined)
  setSprites(data.sprites ?? [])
  setFonts(data.fonts ?? [])
  setTexts(data.texts)
  setSounds(data.sounds ?? [], data.instruments)
  setSongs(data.songs ?? [], data.instruments ?? (() => undefined))
  setMaps(settings.tileSize, data.tilesets ?? [], data.maps ?? [])
}

/**
 * Steps 2 and 3: imports game.js with `load` (its modules' top level runs in the `top-level`
 * phase, where the world cannot change), then registers its actors and services.
 */
export async function importGame(load: () => Promise<GameModule>): Promise<void> {
  setPhase('top-level')
  let mod: GameModule
  try {
    mod = await load()
  } finally {
    setPhase('idle')
  }
  if (!mod || typeof mod !== 'object') throw new Error('game.js exports no game: build it again with `lucarne dev`.')
  registerActors(mod.actors ?? {})
  registerServices(mod.services ?? {})
  // A game's own pipeline replaces the engine's (decisions/drawing.md).
  if (mod.render !== undefined) {
    if (typeof mod.render !== 'function') throw new Error('render.ts exports a render that is not a function: export function render(frame: Frame), as lucarne/render.ts does.')
    useRender(mod.render as (frame: Frame) => void)
    try {
      declareValues(mod.values)
    } catch (err) {
      throw blame(err, 'render.ts')
    }
  }
}

/** Steps 4 to 7: the services built and created, then the placed actors, in the `start` phase. */
export function startGame() {
  inPhase('start', () => {
    buildServices()
    createServices()
    placeActors()
  })
  settleCameras()
  recordGame()
}

/** Records every player's picture, mixes their sounds and settles their rumbles: after the start and every update. */
export function recordGame() {
  const g = gameService()
  // A player online draws their own screen, on their machine (net/replica.ts): not here.
  recordPictures(players.filter((p) => !p.remote), g?.draw ? () => g.draw!() : undefined, g?.ui ? () => g.ui!() : undefined)
  mixSounds()
  settleRumbles()
}

/** A whole start: steps 1 to 7. What the runner calls to start, and to start again. */
export async function playGame(data: GameData, load: () => Promise<GameModule>, seed: number) {
  loadGame(data, seed)
  await importGame(load)
  startGame()
}

/** One update (see the top of this file). Returns false when `game.restart()` ended it. */
export function updateGame(): boolean {
  startUpdate()
  startCameras()
  const ok = inPhase('update', () => {
    runControls(controlFrames)
    if (!wakeScripts()) return false
    followCameras()
    endWorldUpdate()
    return true
  })
  if (ok) recordGame()
  return ok
}

/** Paints player 1's last picture, `alpha` of the way between the last two updates. */
export function drawGame(alpha: number) {
  const p = localPlayer()
  const pic = p && pictureOf(p)
  if (pic) paintPicture(pic, alpha)
}

/** Takes every actor out of the world (and every script, the camera back at (0, 0)), and keeps
 * the game's data and classes. */
export function emptyWorld() {
  resetScripts()
  resetWorld()
  resetCameras()
  resetPictures()
}

/**
 * A game's error for a person to read: who threw it (`guard k3f9a2x1`, `service dialogue`),
 * what it says, and the seed it happened with, to play it again (`?play&seed=…`).
 */
export function describeGameError(err: unknown, seed?: number): string {
  const who = blameOf(err)
  const what = err instanceof Error ? `${err.name === 'Error' ? '' : `${err.name}: `}${err.message}` : String(err)
  return `${who ? `${who}: ` : ''}${what}${seed === undefined ? '' : `\n\nseed ${seed}`}`
}
