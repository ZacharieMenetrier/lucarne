// The engine's one way in: `loadGame` empties it and gives it a game, before the game's code
// runs. Every part of the engine keeps its own state (the world in world.ts, the sprites in
// sprites.ts…), and this is the only place that sets them all, so a game never starts on
// pieces of an older one. The editor plays a game, draws its actors on the World page and
// shows the night scene through it; the tests start from it too.
//
//   loadGame({ settings, palette, sprites, fonts, sounds, tilesets, maps })   // every part optional
//   const config = await import(game.js)                                      // the game's code runs
//   placeActors()                                                             // the maps' actors
//   new Runner(config, canvas, onError).start()
//
// `emptyWorld` takes the actors out and keeps the rest: the World page runs the game's code to
// draw its actors, then lets them go (a large game's thousands), and the sounds already made
// stay for the next game (see `setSounds`).

import { DEFAULT_SETTINGS, screenSize, type GameSettings } from './game'
import { setFonts, type FontData } from './fonts'
import { resetInput } from './input'
import { setMaps, type MapData, type TilesetData } from './maps'
import { setScreenSize } from './screen'
import { setShade } from './shade'
import { setSounds, type SoundData } from './sounds'
import { setSprites, type SpriteData } from './sprites'
import { resetTime } from './time'
import { resetActorClasses, resetWorld } from './world'

/** Everything a game is besides its code, as the editor reads it from the game folder. */
export interface GameData {
  settings?: GameSettings
  /** The palette's colors ("#1a1c2c"): shadows darken a color into the next darker one. */
  palette?: string[]
  sprites?: SpriteData[]
  fonts?: FontData[]
  sounds?: SoundData[]
  tilesets?: TilesetData[]
  maps?: MapData[]
}

/**
 * Empties the engine (no actor, no class, no script, the clocks at zero, the camera at
 * (0, 0)) and gives it the game's data. The screen has the game's size from here on, so the
 * game's code may use `screen.width` and `camera.follow` at its top level.
 */
export function loadGame(data: GameData = {}) {
  const settings = data.settings ?? DEFAULT_SETTINGS
  resetWorld()
  resetActorClasses()
  resetTime()
  resetInput()
  setScreenSize(screenSize(settings))
  setSprites(data.sprites ?? [])
  setFonts(data.fonts ?? [])
  setSounds(data.sounds ?? [])
  setMaps(settings.tileSize, data.tilesets ?? [], data.maps ?? [])
  setShade(data.palette ?? [], [...(data.sprites ?? []), ...(data.tilesets ?? [])].map((d) => d.sheet))
}

/** Takes every actor out of the world (and every script, the camera back at (0, 0)), and keeps
 * the game's data and classes. */
export function emptyWorld() {
  resetWorld()
}
