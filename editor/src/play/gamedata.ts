// The game as the engine plays it, read from the game folder: its data (settings, palette,
// shaders, sprites, fonts, texts, tilesets, maps, sounds, songs and instruments) and its code (game.js). Shared by Play
// in the editor (play.ts), the world editor (actortypes.ts), and a game's web build
// (player.ts), which reads the same files from the build instead of the game folder.

import * as engine from '../../../runtime/index'
import { describeGameError, loadGame, type GameData, type GameModule } from '../../../runtime/engine'
import { MEETING_POINT } from '../../../runtime/net/webrtc'
import type { TilesetData } from '../../../runtime/maps'
import type { FontData } from '../../../runtime/fonts'
import type { SpriteData } from '../../../runtime/sprites'
import type { Bitmap } from '../bitmap'
import { TRANSPARENT } from '../color'
import { toImageData } from '../png'
import type { Project, SpriteFiles } from '../project'
import { Instruments } from '../music/instruments'
import { composeSheet, defaultMeta, fontName, isFont, isTileset, parseMeta, tilesetName, type SpriteMeta } from '../sprite'

const describe = (err: unknown) => describeGameError(err)

/** The game's data, as the engine takes it (see `loadGame`): its settings and every sprite, font,
 * sound, tileset and map, as saved, before its code runs. */
export async function gameDataFrom(project: Project): Promise<GameData> {
  // Read as the files are now, and held by no page: the game shows none of them to edit.
  const [{ value: settings }, board, sounds, songs, maps, instruments, shaders, texts] = await Promise.all([project.loadSettings(), project.readBoard(), project.loadSounds(), project.loadSongs(), project.loadMaps(), instrumentsOf(project), project.loadShaders(), project.loadTexts()])
  if (project.twice) throw new Error(project.twice)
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
    shaders,
    sprites,
    fonts,
    texts: texts.value === null ? undefined : readOrThrow(texts.value),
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
 * Where games meet to play online: the engine's one meeting point, unless this editor's server
 * serves its own (`lucarne dev --local-meet`, for working on the meeting point itself), which
 * it says in the page (see server/meet.mjs).
 */
export function meetingPoint(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="lucarne-meet"]')?.content || MEETING_POINT
}

/**
 * The version of a game, to play together: guests must have the same code and the same files
 * (sprites, maps, texts, sounds, songs, instruments, shaders), since they paint and play from their own copy.
 * From the files' bytes, never from decoded pictures: two browsers may decode a PNG to colors
 * a hair apart, and would see two versions of one game.
 */
export async function gameVersion(code: string, data: GameData): Promise<string> {
  const parts: BlobPart[] = [code, JSON.stringify([data.settings, data.palette, data.shadows, data.shaders, data.texts, data.sounds, data.songs])]
  for (const m of data.maps ?? []) parts.push(JSON.stringify({ ...m, planes: m.planes.map((p) => Array.from(p)) }))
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
      const format = sprite.meta.format
      // An autotile's frames side by side, played in step (see runtime/autotiles.ts).
      const sheet = toCanvas(format ? composeSheet(sprite) : sprite.frames[0])
      return { name: tilesetName(name), sheet, boxes: sprite.meta.boxes, layers: sprite.meta.layers, animations: sprite.meta.animations, ...(format && { format, durations: sprite.meta.frames.map((f) => f.duration) }) }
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
        const { meta, frames } = await project.spriteFrom(name, files)
        return toFontData(fontName(name), frames[0], meta.characters)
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
    ...(meta.layer && { layer: meta.layer }),
    sheet,
  }
}

export function toFontData(name: string, sheet: Bitmap, characters = ''): FontData {
  return { name, characters, sheet: toCanvas(sheet), width: sheet.width, height: sheet.height, ink: (x, y) => sheet.get(x, y) !== TRANSPARENT }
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
