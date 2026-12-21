// The game folder as the editor sees it: the settings, the palette, the sprites, the
// tilesets, the maps, the fonts, the instruments, the songs and the
// sounds.
//
// Other apps change the folder while the editor is open (an AI, git, the editor in another
// window). A page shows what it read, and its saves must not undo a change it has not seen:
// - What a page reads comes as `Loaded`, with the files it was read from. The page `hold`s
//   it once it shows it: the project then knows the version of those files the pages hold.
//   Reading alone holds nothing (playing reads the files too, and shows none of them).
// - A save replaces only the version held (storage.ts): when the file is another one by now,
//   it throws `ChangedOnDisk`, and the page reads it again (autosave.ts).
// - `onChange` hears of each file another app changes, for the page to read it again.
// - `codeRevision` counts the changes to what the game's code runs with, by anyone.

import { Bitmap, resized } from './bitmap'
import { parseBoard, serializeBoard, type BoardFile } from './board'
import { isHex } from './color'
import { parseFontCharacters, serializeFontCharacters, whiteInk } from './font'
import { fontRows } from '../../runtime/fonts'
import { parseSettings, serializeSettings, type GameSettings } from '../../runtime/game'
import { shadowsOf } from '../../runtime/palette'
import { AUTOTILE_SIZE } from '../../runtime/autotiles'
import { parseMap, serializeMap, type GameMap } from './map'
import { decodeWav, encodeWav, parseInstrumentFile, parseSong, serializeInstrumentFile, serializeSong, type InstrumentFile, type Song } from '../../runtime/sound/sound'
import { parseSound, serializeSound, type Sound } from '../../runtime/sound/sfx'
import { decodePng, encodePng } from './png'
import {
  FONT_PREFIX,
  TILESET_COLUMNS,
  TILESET_PREFIX,
  composeSheet,
  fontName,
  isFont,
  isTileset,
  tilesetName,
  defaultMeta,
  parseMeta,
  parseTilesetTiles,
  serializeMeta,
  serializeTilesetTiles,
  splitSheet,
  type Sprite,
} from './sprite'
import { readText, versionOf, type Storage } from './storage'
import { NAME_RE } from '../../server/names.mjs'
import { parseTexts, type TextsFile } from '../../server/texts.mjs'
import {
  BOARD_FILE,
  FONTS_DIR,
  GAME_CODE_FILE,
  INSTRUMENTS_DIR,
  MAPS_DIR,
  PALETTE_FILE,
  TEXTS_FILE,
  SETTINGS_FILE,
  SHADERS_DIR,
  SONGS_DIR,
  SOUNDS_DIR,
  SPRITES_DIR,
  TILES_DIR,
  isCodeSource,
} from '../../server/layout.mjs'

/** Default palette for a new project: Sweetie 16, by GrafxKid. */
export const DEFAULT_PALETTE = [
  '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179',
  '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57',
]

/** Beyond this, the editor shows a warning (without blocking anything). */
export const PALETTE_WARNING = 32


/**
 * Black at half opacity: what the shade ink the editor once had saved. Art drawn with it keeps
 * its pixels, drawn as saved; the editor adds the color to a palette that lacks it while the
 * art uses it, so it can still be picked, drawn with and given a shadow.
 */
export const HALF_BLACK = '#00000080'

/** The colors of a palette: a list of them, or palette.json's `colors`. */
export function parsePalette(text: string): string[] {
  return parsePaletteFile(text).colors
}

/**
 * palette.json: `{ "colors": [...], "shadows": { "#ffd4a3": "#ffaa5e", ... } }`, each color's
 * shadow as picked in the editor (see runtime/palette.ts). A plain list of colors, as other
 * tools write it, has no shadows: they are guessed.
 */
export function parsePaletteFile(text: string): PaletteFile {
  const raw = JSON.parse(text) as unknown
  const list = Array.isArray(raw) ? raw : (raw as { colors?: unknown })?.colors
  if (!Array.isArray(list)) throw new Error('palette.json must contain a list of colors')
  const colors = list.filter((c): c is string => typeof c === 'string' && isHex(c)).map(normalizeHex)
  const shadows: Record<string, string> = {}
  const given = Array.isArray(raw) ? null : (raw as { shadows?: unknown }).shadows
  if (given && typeof given === 'object') {
    for (const [c, s] of Object.entries(given)) if (isHex(c) && typeof s === 'string' && isHex(s)) shadows[normalizeHex(c)] = normalizeHex(s)
  }
  return { colors, shadows: shadowsOf(colors, shadows) }
}

export interface PaletteFile {
  colors: string[]
  /** Each color's shadow, every color of the palette has one (itself: it does not darken). */
  shadows: Record<string, string>
}

export function normalizeHex(hex: string) {
  const h = hex.trim().toLowerCase()
  return h.startsWith('#') ? h : `#${h}`
}

/** A sprite's, tileset's or font's files: its PNG and its JSON, null when missing (a font has
 * no JSON). */
export interface SpriteFiles {
  png: Uint8Array | null
  json: string | null
}

const decoder = new TextDecoder()
const encoder = new TextEncoder()

/**
 * Something read from the game folder for a page, with the files it was read from. Once the
 * page shows it, it calls `hold`: its saves then replace that version of the files, and
 * only that one.
 */
export interface Loaded<T> {
  readonly value: T
  /** Its files are the very version the pages hold: there is nothing new in it. */
  readonly same: boolean
  hold(): void
}

/** What a file of the game folder is to the editor (see `Project.kindOf`). */
export type FileKind =
  | { kind: 'item'; name: string }
  | { kind: 'map' | 'sound' | 'song' | 'instrument'; name: string }
  | { kind: 'board' | 'palette' | 'settings' | 'texts' | 'code' }

/** The files of a board item, without their endings: sprites/<name>, tiles/<name> or fonts/<name>. */
export function boardBase(name: string) {
  return isFont(name) ? `${FONTS_DIR}/${fontName(name)}` : isTileset(name) ? `${TILES_DIR}/${tilesetName(name)}` : `${SPRITES_DIR}/${name}`
}

/** The files of a sound, without their endings. */
export function soundBase(name: string) {
  return `${SOUNDS_DIR}/${name}`
}

/** The files of a map. */
export function mapBase(name: string) {
  return `${MAPS_DIR}/${name}`
}

/** The files of a song. */
export function songBase(name: string) {
  return `${SONGS_DIR}/${name}`
}

/** Where the files of a board item are. */
function filesOf(name: string): { png: string; json: string } {
  const base = boardBase(name)
  return { png: `${base}.png`, json: `${base}.json` }
}

/** Reads a file of a `kind` ("map"), saying which one could not be read. */
const reader = <T>(kind: string, parse: (name: string, text: string) => T) => (name: string, text: string): T => {
  try {
    return parse(name, text)
  } catch (err) {
    throw new Error(`The ${kind} "${name}" could not be read: ${(err as Error).message}`)
  }
}

const mapFrom = reader('map', parseMap)
const soundFrom = reader('sound', (_, text) => parseSound(text))
const songFrom = reader('song', (_, text) => parseSong(text))

/** What a file is made into, or the error that stopped it. */
function attempt<T>(make: () => T): T | Error {
  try {
    return make()
  } catch (err) {
    return err as Error
  }
}

/**
 * Does the game's code run with that file (see `codeRevision`)? Its sources too: one that
 * does not build changes no game.js, and the build's error is what to show. The sounds and
 * songs too: `sound('jump')` or `song('forest')` at the top of a file throws while it is missing.
 * Not its texts: no actor is drawn otherwise for them, and each one written would run the code again.
 */
function runsWith(path: string, file: FileKind | null) {
  if (isCodeSource(path)) return true
  const kind = file?.kind
  return kind === 'code' || kind === 'item' || kind === 'sound' || kind === 'song' || kind === 'settings'
}

/** The names of the <name>.<ext> files among `files`, sorted (a name the editor cannot use is left out). */
function namesOf(files: Iterable<string>, ext: string): string[] {
  const out: string[] = []
  for (const f of files) {
    const name = f.endsWith(`.${ext}`) ? f.slice(0, -ext.length - 1) : ''
    if (NAME_RE.test(name)) out.push(name)
  }
  return out.sort()
}

/** The <name>.json files of a folder, by name (sorted), read in one go. */
async function readJsonFiles(storage: Storage, dir: string): Promise<[string, Uint8Array][]> {
  const files = await storage.readAll(dir)
  return namesOf(files.keys(), 'json').map((name) => [name, files.get(`${name}.json`)!])
}

export class Project {
  palette: string[] = []
  /** Each color's shadow: always one for every color of the palette (see `setPalette`). */
  shadows: Record<string, string> = {}
  settings: GameSettings = parseSettings(null)
  /**
   * The version of each file as the pages hold it, from what they read or saved (null: no
   * file). A save replaces that version only. A file they never read (a new sprite) is
   * written whatever is there.
   */
  private readonly versions = new Map<string, string | null>()
  private readonly listeners = new Set<(path: string) => void>()
  /**
   * Counts the changes to what the game's code runs with, its maps aside: the code, the
   * sprites, tilesets and fonts, the sounds, the songs and the settings (what `loadGameFrom`
   * loads), whether a page saved them or another app changed them. Running the code takes a second in a large
   * game (the World page runs it to draw the actors): it runs again only when this moved.
   */
  codeRevision = 0
  private readonly codeListeners = new Set<() => void>()

  constructor(readonly storage: Storage) {}

  get name() {
    return this.storage.label
  }

  /**
   * Calls `fn` with each file of the game folder another app changes, or the editor in
   * another window: its version is not the one the pages hold.
   */
  onChange(fn: (path: string) => void) {
    this.watch()
    this.listeners.add(fn)
  }

  /** Calls `fn` whenever `codeRevision` moves. */
  onCodeChange(fn: () => void) {
    this.watch()
    this.codeListeners.add(fn)
  }

  private watching = false
  private watch() {
    if (this.watching) return
    this.watching = true
    this.storage.watch((path, version) => {
      // The pages' own saves come back: they hold that version already.
      if (this.versions.get(path) === version) return
      this.wrote(path)
      for (const listener of this.listeners) listener(path)
    })
  }

  /** A file of the game folder changed (`path`): the code may run differently. */
  private wrote(path: string) {
    if (!runsWith(path, this.kindOf(path))) return
    this.codeRevision++
    for (const fn of this.codeListeners) fn()
  }

  /** What a file of the game folder is to the editor, by the name the pages know it by; null
   * for what no page shows. */
  kindOf(path: string): FileKind | null {
    if (path === BOARD_FILE) return { kind: 'board' }
    if (path === PALETTE_FILE) return { kind: 'palette' }
    if (path === SETTINGS_FILE) return { kind: 'settings' }
    if (path === TEXTS_FILE) return { kind: 'texts' }
    if (path === GAME_CODE_FILE) return { kind: 'code' }
    const m = /^([a-z]+)\/(.+)\.(png|json|wav)$/.exec(path)
    if (!m || !NAME_RE.test(m[2])) return null
    const [, dir, name, ext] = m
    if (dir === SPRITES_DIR && ext !== 'wav') return { kind: 'item', name }
    if (dir === TILES_DIR && ext !== 'wav') return { kind: 'item', name: TILESET_PREFIX + name }
    if (dir === FONTS_DIR && ext !== 'wav') return { kind: 'item', name: FONT_PREFIX + name }
    if (dir === MAPS_DIR && ext === 'json') return { kind: 'map', name }
    if (dir === SOUNDS_DIR && ext === 'json') return { kind: 'sound', name }
    if (dir === SONGS_DIR && ext === 'json') return { kind: 'song', name }
    if (dir === INSTRUMENTS_DIR && ext !== 'png') return { kind: 'instrument', name }
    return null
  }

  /** What was read from these files (bytes, null: missing), to hold once shown. */
  private loaded<T>(value: T, files: [path: string, data: Uint8Array | null][]): Loaded<T> {
    const held = this.versions
    let versions: [string, string | null][] | null = null
    const read = () => (versions ??= files.map(([path, data]) => [path, data ? versionOf(data) : null]))
    return {
      value,
      get same() {
        return read().every(([path, version]) => held.get(path) === version)
      },
      hold() {
        for (const [path, version] of read()) held.set(path, version)
      },
    }
  }

  /** Writes a file over the version the pages hold (see `versions`). */
  private put(path: string, data: Uint8Array) {
    return this.queue(path, async () => {
      await this.storage.write(path, data, this.versions.get(path))
      this.versions.set(path, versionOf(data))
      this.wrote(path)
    })
  }

  /** The last write or removal of each file, while it runs. */
  private writing = new Map<string, Promise<unknown>>()

  /**
   * Runs a write or a removal of a file once the one before it is done: each says which version
   * it replaces, so two at once (two layers added in a row) would find the file changed by the
   * other, as if on disk.
   */
  private queue(path: string, run: () => Promise<void>): Promise<void> {
    const before = this.writing.get(path) ?? Promise.resolve()
    const now = before.catch(() => {}).then(run)
    this.writing.set(path, now)
    void now.catch(() => {}).finally(() => {
      if (this.writing.get(path) === now) this.writing.delete(path)
    })
    return now
  }

  private putText(path: string, text: string) {
    return this.put(path, encoder.encode(text))
  }

  /** Removes a file, if it is still the version the pages hold. */
  private drop(path: string) {
    return this.queue(path, async () => {
      await this.storage.remove(path, this.versions.get(path))
      this.versions.set(path, null)
      this.wrote(path)
    })
  }

  private async readFile(path: string): Promise<[string, Uint8Array | null]> {
    return [path, await this.storage.read(path)]
  }

  async load() {
    const settings = await this.loadSettings()
    this.settings = settings.value
    settings.hold()
    const palette = await this.loadPalette()
    if (palette.value instanceof Error) throw palette.value
    if (palette.value === null) {
      this.setPalette([...DEFAULT_PALETTE], {})
      // Read only, the default palette is played from memory: the editor writes it when it opens.
      if (!this.storage.readOnly) await this.savePalette()
    } else {
      this.setPalette(palette.value.colors, palette.value.shadows)
      palette.hold()
    }
  }

  /**
   * Sets the palette's colors and their shadows. A color whose shadow is not given, or is no
   * longer in the palette, gets the guess (`shadowsOf`), kept from then on: adding a color
   * never changes the shadow of another.
   */
  setPalette(colors: string[], shadows: Record<string, string> = this.shadows) {
    this.palette = colors
    this.shadows = shadowsOf(colors, shadows)
  }

  /**
   * Adds `HALF_BLACK` to the palette, once its art is read and found to use it (see its
   * comment): palette.json is read again and written over as it is on disk now, so a change
   * made there meanwhile is kept. Whether it was added (not when the palette has it already,
   * cannot be read, or the folder is read only).
   */
  async addHalfBlack(): Promise<boolean> {
    if (this.storage.readOnly) return false
    const loaded = await this.loadPalette()
    if (loaded.value instanceof Error) return false
    const now = loaded.value ?? { colors: this.palette, shadows: this.shadows }
    if (now.colors.includes(HALF_BLACK)) return false
    loaded.hold()
    this.setPalette([...now.colors, HALF_BLACK], now.shadows)
    await this.savePalette()
    return true
  }

  /** game.json, as it is now (each page takes `settings`, which `load` reads). */
  async loadSettings(): Promise<Loaded<GameSettings>> {
    const file = await this.readFile(SETTINGS_FILE)
    return this.loaded(parseSettings(file[1] && decoder.decode(file[1])), [file])
  }

  async saveSettings(settings: GameSettings) {
    await this.putText(SETTINGS_FILE, serializeSettings(settings))
    this.settings = settings
  }

  /** palette.json; null when there is none, its error when it cannot be read. */
  async loadPalette(): Promise<Loaded<PaletteFile | Error | null>> {
    return this.loadJson(PALETTE_FILE, parsePaletteFile)
  }

  async savePalette() {
    const file: PaletteFile = { colors: this.palette, shadows: this.shadows }
    await this.putText(PALETTE_FILE, JSON.stringify(file, null, 2) + '\n')
  }

  /** The game's texts in each of its languages, null while it has none. */
  async loadTexts(): Promise<Loaded<TextsFile | Error | null>> {
    return this.loadJson(TEXTS_FILE, parseTexts)
  }

  async saveTexts(text: string) {
    await this.putText(TEXTS_FILE, text)
  }

  /** Sprite positions and board color (empty if the file is missing or unreadable). */
  async loadBoard(): Promise<Loaded<BoardFile>> {
    const file = await this.readFile(BOARD_FILE)
    const board = file[1] && attempt(() => parseBoard(decoder.decode(file[1]!)))
    const empty: BoardFile = { placements: new Map(), background: null, paletteRows: null }
    return this.loaded(board && !(board instanceof Error) ? board : empty, [file])
  }

  async saveBoard(board: BoardFile) {
    await this.putText(BOARD_FILE, serializeBoard(board))
  }

  /** Sprite names (a PNG alone, without JSON, counts too). */
  async listSprites(): Promise<string[]> {
    const names = new Set<string>()
    for (const file of await this.storage.list(SPRITES_DIR)) {
      const m = /^(.+)\.(png|json)$/.exec(file)
      if (m && NAME_RE.test(m[1])) names.add(m[1])
    }
    return [...names].sort()
  }

  /** What sits on the board: the sprites, the tilesets ("tiles/<name>"), then the fonts
   * ("fonts/<name>"). */
  async listBoard(): Promise<string[]> {
    const [sprites, tiles, fonts] = await Promise.all([this.listSprites(), this.storage.list(TILES_DIR), this.storage.list(FONTS_DIR)])
    const images = (files: string[], prefix: string) => namesOf(files, 'png').map((n) => prefix + n)
    return [...sprites, ...images(tiles, TILESET_PREFIX), ...images(fonts, FONT_PREFIX)]
  }

  /** Font names: fonts/<name>.png. */
  async listFonts(): Promise<string[]> {
    return (await this.listBoard()).filter(isFont).map(fontName)
  }

  /** A sprite's, a tileset's or a font's files, by its board name: null for none (see
   * `spriteFrom`). */
  async loadSprite(name: string): Promise<Loaded<SpriteFiles | null>> {
    const { png, json } = filesOf(name)
    const files = await Promise.all([this.readFile(png), this.readFile(json)])
    return this.spriteLoaded(name, files[0][1], files[1][1])
  }

  /** A board item's files, as `spriteFrom` takes them: none when it is not one any more (a
   * sprite with neither file, a tileset or a font without its PNG). */
  private spriteLoaded(name: string, png: Uint8Array | null, json: Uint8Array | null): Loaded<SpriteFiles | null> {
    const paths = filesOf(name)
    const files: [string, Uint8Array | null][] = [[paths.png, png], [paths.json, json]]
    const exists = isTileset(name) || isFont(name) ? png !== null : png !== null || json !== null
    return this.loaded(exists ? { png, json: json && decoder.decode(json) } : null, files)
  }

  /**
   * The files of every sprite, tileset and font, by board name, in the order of `listBoard`:
   * each folder is read in one go, which is what opening the board and playing need.
   */
  async readBoard(): Promise<Map<string, Loaded<SpriteFiles>>> {
    const [sprites, tiles, fonts] = await Promise.all([SPRITES_DIR, TILES_DIR, FONTS_DIR].map((dir) => this.storage.readAll(dir)))
    const board = new Map<string, Loaded<SpriteFiles>>()
    // A sprite can be a JSON alone (its frames are blank); a tileset or a font is its PNG.
    const add = (files: Map<string, Uint8Array>, prefix: string, jsonAlone: boolean) => {
      const names = new Set<string>()
      for (const file of files.keys()) {
        const m = /^(.+)\.(png|json)$/.exec(file)
        if (m && NAME_RE.test(m[1]) && (m[2] === 'png' || jsonAlone)) names.add(m[1])
      }
      for (const n of [...names].sort()) {
        board.set(prefix + n, this.spriteLoaded(prefix + n, files.get(`${n}.png`) ?? null, files.get(`${n}.json`) ?? null) as Loaded<SpriteFiles>)
      }
    }
    add(sprites, '', true)
    add(tiles, TILESET_PREFIX, false)
    add(fonts, FONT_PREFIX, false)
    return board
  }

  /** A sprite, a tileset ("tiles/<name>": one frame, cut in tiles by the game) or a font
   * ("fonts/<name>": one frame, cut in characters), made from its files. */
  async spriteFrom(name: string, { png, json }: SpriteFiles): Promise<Sprite> {
    if (isFont(name)) {
      if (!png) throw new Error(`Font not found: ${fontName(name)}`)
      const sheet = await decodePng(png)
      const meta = defaultMeta(sheet.width, sheet.height)
      const characters = json === null ? '' : parseFontCharacters(json)
      if (characters) {
        // Its cells come from its rows: off by one, every character would be cut in two.
        const rows = fontRows(characters)
        if (sheet.height % rows) throw new Error(`its JSON makes ${rows} rows of characters, and its image is ${sheet.height} pixels high: it must be a multiple of ${rows}`)
        meta.characters = characters
      }
      return { name, meta, frames: [sheet] }
    }
    if (isTileset(name)) {
      if (!png) throw new Error(`Tileset not found: ${tilesetName(name)}`)
      const tiles = json === null ? null : parseTilesetTiles(json, this.settings.tileSize)
      // An autotile tileset: 4 × 4 tiles, its frames side by side (see runtime/autotiles.ts).
      if (tiles?.format) {
        const side = AUTOTILE_SIZE * this.settings.tileSize
        const meta = defaultMeta(side, side)
        meta.format = tiles.format
        if (tiles.frames) meta.frames = tiles.frames
        if (tiles.boxes.length) meta.boxes = tiles.boxes
        if (tiles.layers.length) meta.layers = tiles.layers
        return { name, meta, frames: splitSheet(await decodePng(png), meta) }
      }
      const sheet = widenTileset(await decodePng(png), this.settings.tileSize)
      const meta = defaultMeta(sheet.width, sheet.height)
      if (tiles?.boxes.length) meta.boxes = tiles.boxes
      if (tiles?.layers.length) meta.layers = tiles.layers
      if (tiles?.animations) meta.animations = tiles.animations
      return { name, meta, frames: [sheet] }
    }
    if (!png && json === null) throw new Error(`Sprite not found: ${name}`)
    const sheet = png ? await decodePng(png) : null
    const meta = json !== null ? parseMeta(json) : defaultMeta(sheet!.width, sheet!.height)
    const filled = sheet ?? new Bitmap(meta.frameWidth * meta.frames.length, meta.frameHeight)
    return { name, meta, frames: splitSheet(filled, meta) }
  }

  async saveSprite(sprite: Sprite) {
    for (const [path, data] of await this.filesOfSprite(sprite)) {
      if (data) await this.put(path, data)
      else await this.drop(path)
    }
  }

  /** The files a sprite, a tileset or a font is saved as (null: one it must not have). */
  async filesOfSprite(sprite: Sprite): Promise<[path: string, data: Uint8Array | null][]> {
    const { png, json } = filesOf(sprite.name)
    if (isFont(sprite.name)) {
      // The JSON only lists the characters it has of its own: none, no file.
      const own = sprite.meta.characters
      return [[png, await encodePng(whiteInk(sprite.frames[0]))], [json, own ? encoder.encode(serializeFontCharacters(own)) : null]]
    }
    if (isTileset(sprite.name)) {
      // An autotile's frames side by side, like a sprite's; a plain tileset is one image.
      const sheet = await encodePng(sprite.meta.format ? composeSheet(sprite) : sprite.frames[0])
      // The JSON only says the tiles' boxes, the tiles on a layer of their own and the
      // animations: none, no file.
      const boxes = sprite.meta.boxes ?? []
      const layers = sprite.meta.layers ?? []
      const animations = sprite.meta.animations ?? []
      const format = sprite.meta.format
      const some = format || boxes.length || layers.length || animations.length
      return [[png, sheet], [json, some ? encoder.encode(serializeTilesetTiles({ boxes, layers, animations, format, frames: format ? sprite.meta.frames : undefined })) : null]]
    }
    return [[png, await encodePng(composeSheet(sprite))], [json, encoder.encode(serializeMeta(sprite.meta))]]
  }

  /**
   * Adds files the game does not have, all or none, and the settings they need (an item of the
   * store's, see store/storepage.ts). They are written as another app would write them: each
   * page hears of its own, and shows it.
   */
  async addFiles(files: ReadonlyMap<string, Uint8Array>, settings: GameSettings | null) {
    if (settings) await this.storage.write(SETTINGS_FILE, encoder.encode(serializeSettings(settings)), this.versions.get(SETTINGS_FILE))
    const written: string[] = []
    try {
      for (const [path, data] of files) {
        await this.storage.write(path, data, null)
        written.push(path)
      }
    } catch (err) {
      for (const path of written) await this.storage.remove(path).catch(() => {})
      throw err
    }
  }

  /**
   * Takes out files `addFiles` added, and puts back the settings from before when it changed them
   * (Undo, on the Community page): as another app would, so each page hears of it.
   */
  async removeFiles(paths: Iterable<string>, settings: GameSettings | null) {
    for (const path of paths) await this.storage.remove(path)
    if (!settings) return
    // Over the game.json `addFiles` wrote, as it is now: the Community page has checked that it is
    // the one Add left.
    const now = await this.storage.read(SETTINGS_FILE)
    await this.storage.write(SETTINGS_FILE, encoder.encode(serializeSettings(settings)), now && versionOf(now))
  }

  /** Saves the license of a file (`base`: its path without its ending, see `boardBase`), in
   * <base>.license.txt: it travels with it. */
  async saveLicense(base: string, license: string) {
    await this.putText(`${base}.license.txt`, license)
  }

  /** A copy, or what is renamed, takes the license with it, when there is one. */
  async copyLicense(from: string, to: string) {
    const license = await readText(this.storage, `${from}.license.txt`)
    if (license !== null) await this.saveLicense(to, license)
  }

  async deleteSprite(name: string) {
    if (isFont(name)) {
      await this.drop(`${FONTS_DIR}/${fontName(name)}.png`)
      await this.drop(`${FONTS_DIR}/${fontName(name)}.json`)
      await this.drop(`${FONTS_DIR}/${fontName(name)}.license.txt`)
      return
    }
    if (isTileset(name)) {
      await this.drop(`${TILES_DIR}/${tilesetName(name)}.png`)
      await this.drop(`${TILES_DIR}/${tilesetName(name)}.json`)
      await this.drop(`${TILES_DIR}/${tilesetName(name)}.license.txt`)
      return
    }
    await this.drop(`${SPRITES_DIR}/${name}.png`)
    await this.drop(`${SPRITES_DIR}/${name}.json`)
    await this.drop(`${SPRITES_DIR}/${name}.license.txt`)
  }

  /** Map names: maps/<name>.json. */
  async listMaps(): Promise<string[]> {
    return namesOf(await this.storage.list(MAPS_DIR), 'json')
  }

  /** A map; null when there is none, its error when it cannot be read. */
  async loadMap(name: string): Promise<Loaded<GameMap | Error | null>> {
    return this.loadJson(`${MAPS_DIR}/${name}.json`, (text) => mapFrom(name, text))
  }

  /** Every map, by name, reading the folder in one go; a map that cannot be read is its error. */
  async loadMaps(): Promise<Map<string, Loaded<GameMap | Error>>> {
    return this.loadJsons(MAPS_DIR, mapFrom)
  }

  async saveMap(map: GameMap) {
    await this.putText(`${MAPS_DIR}/${map.name}.json`, serializeMap(map))
  }

  async deleteMap(name: string) {
    await this.drop(`${MAPS_DIR}/${name}.json`)
    await this.drop(`${MAPS_DIR}/${name}.license.txt`)
  }

  /** One JSON file made into something: null when there is none, its error when it cannot be read. */
  private async loadJson<T>(path: string, make: (text: string) => T): Promise<Loaded<T | Error | null>> {
    const file = await this.readFile(path)
    return this.loaded(file[1] && attempt(() => make(decoder.decode(file[1]!))), [file])
  }

  /** Each <name>.json of a folder made into something, by name (sorted), or the error that
   * stopped it; the folder is read in one go. */
  private async loadJsons<T>(dir: string, make: (name: string, text: string) => T): Promise<Map<string, Loaded<T | Error>>> {
    const out = new Map<string, Loaded<T | Error>>()
    for (const [name, data] of await readJsonFiles(this.storage, dir)) {
      out.set(name, this.loaded(attempt(() => make(name, decoder.decode(data))), [[`${dir}/${name}.json`, data]]))
    }
    return out
  }

  /** The game's own instruments: instruments/<name>.wav (its .json, when it has a note or a volume). */
  async listInstruments(): Promise<string[]> {
    return this.instrumentNames('wav')
  }

  /**
   * The instruments with a .json. One without a .wav sets the volume of the engine's
   * instrument of that name, in this game.
   */
  async listInstrumentFiles(): Promise<string[]> {
    return this.instrumentNames('json')
  }

  private async instrumentNames(ext: string): Promise<string[]> {
    return namesOf(await this.storage.list(INSTRUMENTS_DIR), ext)
  }

  // Only the music page reads the instruments, and it shows what it reads: they are held as
  // they are read (see `Loaded`).

  /** A game's instrument: its recording, its note (none: a drum) and its volume. */
  async loadInstrument(name: string): Promise<{ data: Float32Array } & InstrumentFile> {
    const path = `${INSTRUMENTS_DIR}/${name}.wav`
    const [wav, file] = await Promise.all([this.storage.read(path), this.loadInstrumentFile(name)])
    this.loaded(null, [[path, wav]]).hold()
    if (!wav) throw new Error(`Instrument not found: ${name}`)
    return { data: decodeWav(wav).data, note: file?.note ?? null, volume: file?.volume }
  }

  /** An instrument's .json; null if it has none. */
  async loadInstrumentFile(name: string): Promise<InstrumentFile | null> {
    const file = await this.readFile(`${INSTRUMENTS_DIR}/${name}.json`)
    this.loaded(null, [file]).hold()
    return file[1] && parseInstrumentFile(decoder.decode(file[1]))
  }

  /** Saves an instrument as it plays, at volume 0 (a new recording, a new level). */
  async saveInstrument(name: string, data: Float32Array, note: number | null, license: string | null = null) {
    await this.put(`${INSTRUMENTS_DIR}/${name}.wav`, encodeWav(data))
    await this.saveInstrumentFile(name, { note })
    if (license !== null) await this.putText(`${INSTRUMENTS_DIR}/${name}.license.txt`, license)
  }

  /** Writes an instrument's .json, or removes it when it would hold nothing. */
  async saveInstrumentFile(name: string, file: InstrumentFile) {
    const path = `${INSTRUMENTS_DIR}/${name}.json`
    const text = serializeInstrumentFile(file)
    if (text === null) await this.drop(path)
    else await this.putText(path, text)
  }

  async deleteInstrument(name: string) {
    for (const ext of ['wav', 'json', 'license.txt']) await this.drop(`${INSTRUMENTS_DIR}/${name}.${ext}`)
  }

  /** Song names: songs/<name>.json. */
  async listSongs(): Promise<string[]> {
    return namesOf(await this.storage.list(SONGS_DIR), 'json')
  }

  /** A song; null when there is none, its error when it cannot be read. */
  async loadSong(name: string): Promise<Loaded<Song | Error | null>> {
    return this.loadJson(`${SONGS_DIR}/${name}.json`, (text) => songFrom(name, text))
  }

  /** Every song, by name, reading the folder in one go; a song that cannot be read is its error. */
  async loadSongs(): Promise<Map<string, Loaded<Song | Error>>> {
    return this.loadJsons(SONGS_DIR, songFrom)
  }

  async saveSong(name: string, song: Song) {
    await this.putText(`${SONGS_DIR}/${name}.json`, serializeSong(song))
  }

  async deleteSong(name: string) {
    await this.drop(`${SONGS_DIR}/${name}.json`)
    await this.drop(`${SONGS_DIR}/${name}.license.txt`)
  }

  /**
   * The game's shaders, shaders/<name>.glsl as saved, sorted by name. A file named as no
   * shader may be is read too: the engine says what is wrong with it (server/shaders.mjs).
   */
  async loadShaders(): Promise<{ name: string; source: string }[]> {
    const files = await this.storage.readAll(SHADERS_DIR)
    return [...files]
      .filter(([file]) => file.endsWith('.glsl'))
      .map(([file, data]) => ({ name: file.slice(0, -5), source: decoder.decode(data) }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  /** Sound names: sounds/<name>.json (the game's own). */
  async listSounds(): Promise<string[]> {
    return namesOf(await this.storage.list(SOUNDS_DIR), 'json')
  }

  /** A sound; null when there is none, its error when it cannot be read. */
  async loadSound(name: string): Promise<Loaded<Sound | Error | null>> {
    return this.loadJson(`${SOUNDS_DIR}/${name}.json`, (text) => soundFrom(name, text))
  }

  /** Every sound, by name, reading the folder in one go; a sound that cannot be read is its error. */
  async loadSounds(): Promise<Map<string, Loaded<Sound | Error>>> {
    return this.loadJsons(SOUNDS_DIR, soundFrom)
  }

  async saveSound(name: string, sound: Sound) {
    await this.putText(`${SOUNDS_DIR}/${name}.json`, serializeSound(sound))
  }

  async deleteSound(name: string) {
    await this.drop(`${SOUNDS_DIR}/${name}.json`)
    await this.drop(`${SOUNDS_DIR}/${name}.license.txt`)
  }
}

/** A tileset narrower than TILESET_COLUMNS tiles (made elsewhere, or before the rule) gets
 *  empty columns on its right: its tiles keep their column and row, so maps are unchanged.
 *  A wider one is left as it is: cutting it would lose tiles. */
export function widenTileset(sheet: Bitmap, tileSize: number): Bitmap {
  const w = TILESET_COLUMNS * tileSize
  return sheet.width < w ? resized(sheet, w, sheet.height, 0, 0) : sheet
}
