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
import { ChangedOnDisk, readText, versionOf, type Base, type Storage } from './storage'
import { NAME_RE } from '../../server/names.mjs'
import { parseTexts, type TextsFile } from '../../server/texts.mjs'
import {
  ART_FOLDERS,
  BOARD_FILE,
  EDITOR_FOLDERS,
  FONTS_DIR,
  GAME_CODE_FILE,
  GROUP_FOLDERS,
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
  groupIn,
  isCodeSource,
  shaderIn,
  sameNameError,
  withoutGroup,
  type EditorFolder,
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

/** A sprite's, tileset's or font's files: its PNG and its JSON, null when missing (a font
 * has a JSON only for characters of its own). */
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

/**
 * The path a board item is known by, without the ending: sprites/<name>, tiles/<name> or
 * fonts/<name>. Its files are there, or in its group's folder (see `Project.fileOf`).
 */
export function boardBase(name: string) {
  return isFont(name) ? `${FONTS_DIR}/${fontName(name)}` : isTileset(name) ? `${TILES_DIR}/${tilesetName(name)}` : `${SPRITES_DIR}/${name}`
}

/**
 * The things of the game that are a JSON file each, in a folder of their own, maybe with a license
 * next to it: its maps, its songs or its sounds.
 */
export interface ThingFiles<T> {
  readonly kind: 'map' | 'song' | 'sound'
  /** What the files of one are known by ("maps/town"), as `boardBase`. */
  base(name: string): string
  /** One; null when there is none, its error when it cannot be read. */
  load(name: string): Promise<Loaded<T | Error | null>>
  /** Every one, by name (sorted), reading the folder in one go; one that cannot be read is its error. */
  loadAll(): Promise<Map<string, Loaded<T | Error>>>
  save(name: string, thing: T): Promise<void>
  /** Saves `thing` as a copy of `from`, its license with it. */
  copy(from: string, to: string, thing: T): Promise<void>
  /** Saves `thing`, which was `from`, as `to`. */
  rename(from: string, to: string, thing: T): Promise<void>
  /** Deletes one, and its license. */
  delete(name: string): Promise<void>
}

/** A path without its ending: maps/town.json → maps/town. */
const withoutEnding = (path: string) => path.replace(/\..*$/, '')

/** What the things of each folder are called, on the board (their prefix) or by their kind. */
const FOLDER_KINDS: Record<string, (name: string) => FileKind> = {
  [SPRITES_DIR]: (name) => ({ kind: 'item', name }),
  [TILES_DIR]: (name) => ({ kind: 'item', name: TILESET_PREFIX + name }),
  [FONTS_DIR]: (name) => ({ kind: 'item', name: FONT_PREFIX + name }),
  [MAPS_DIR]: (name) => ({ kind: 'map', name }),
  [SOUNDS_DIR]: (name) => ({ kind: 'sound', name }),
  [SONGS_DIR]: (name) => ({ kind: 'song', name }),
  [INSTRUMENTS_DIR]: (name) => ({ kind: 'instrument', name }),
}

/** The files at the top of the folder that a page shows. */
const FILE_KINDS: Record<string, FileKind> = {
  [BOARD_FILE]: { kind: 'board' },
  [PALETTE_FILE]: { kind: 'palette' },
  [SETTINGS_FILE]: { kind: 'settings' },
  [TEXTS_FILE]: { kind: 'texts' },
  [GAME_CODE_FILE]: { kind: 'code' },
}

/** A file's path in a group ("" for none): maps/town.json → maps/caves/town.json. */
function inGroup(path: string, group: string) {
  const slash = path.indexOf('/')
  return group ? `${path.slice(0, slash)}/${group}${path.slice(slash)}` : path
}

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

/** The names of the files among `files` with one of these endings, sorted (a name the editor cannot use is left out). */
function namesOf(files: Iterable<string>, ...endings: string[]): string[] {
  const names = new Set<string>()
  for (const file of files) {
    const dot = file.indexOf('.')
    if (endings.includes(file.slice(dot + 1)) && NAME_RE.test(file.slice(0, dot))) names.add(file.slice(0, dot))
  }
  return [...names].sort()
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
  /**
   * The group each thing is in on disk (GROUP_FOLDERS in server/layout.mjs), by its path without
   * its ending ("sprites/cow" → "farm"); the others are in none. What it is known by never says
   * it: only this class does, as it reads and writes the files.
   */
  private readonly groups = new Map<string, string>()
  private readonly groupListeners = new Set<() => void>()
  private readonly codeListeners = new Set<() => void>()

  readonly maps = this.things<GameMap>('map', MAPS_DIR, parseMap, serializeMap)
  readonly songs = this.things<Song>('song', SONGS_DIR, (_, text) => parseSong(text), serializeSong)
  readonly sounds = this.things<Sound>('sound', SOUNDS_DIR, (_, text) => parseSound(text), serializeSound)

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

  /** The group a board item's files are in, "" for none. */
  groupOf(name: string): string {
    return this.groupAt(boardBase(name))
  }

  /** The group files are in, "" for none, by the path they are known by without the ending ("maps/town"). */
  groupAt(base: string): string {
    return this.groups.get(base) ?? ''
  }

  /** Something new is first saved in this group ("" for none). */
  putIn(base: string, group: string) {
    if (group === this.groupAt(base)) return
    if (group) this.groups.set(base, group)
    else this.groups.delete(base)
    for (const fn of this.groupListeners) fn()
  }

  /** Calls `fn` whenever something is in another group, moved here or by another app. */
  onGroups(fn: () => void) {
    this.groupListeners.add(fn)
  }

  /** Where a file is, by the path it is known by: sprites/cow.png → sprites/farm/cow.png, in a group. */
  fileOf(path: string): string {
    return inGroup(path, this.groupAt(withoutEnding(path)))
  }

  /** Where the files of a board item are. */
  private filesOf(name: string): { png: string; json: string } {
    const base = boardBase(name)
    return { png: this.fileOf(`${base}.png`), json: this.fileOf(`${base}.json`) }
  }

  /** A file was found at `path`: its thing is in that group. */
  private found(path: string) {
    const known = withoutGroup(path)
    const base = withoutEnding(known)
    const before = this.fileOf(known)
    this.putIn(base, groupIn(path))
    // Moved by another app, it is still what the pages hold, unless it changed too: only its
    // place is new. (The board looks at its files again, to move what it shows.)
    const held = this.versions.get(before)
    if (before === path || !held || this.versions.has(path) || ART_FOLDERS.includes(path.split('/')[0])) return
    this.versions.set(path, held)
    this.versions.set(before, null)
  }

  /** Looks for a file that is not where it was: another app may have moved it to another group. */
  private async findAgain(paths: string[]): Promise<boolean> {
    const dir = paths[0].slice(0, Math.max(0, paths[0].indexOf('/')))
    if (!GROUP_FOLDERS.includes(dir)) return false
    const moved = (await this.storage.list(dir)).map((f) => `${dir}/${f}`).find((f) => paths.includes(withoutGroup(f)))
    if (moved) this.found(moved)
    else this.putIn(withoutEnding(paths[0]), '')
    return !!moved
  }

  /**
   * Moves the files of board items into their groups' folders (`groups`: each item's, by its
   * name, "" for none), those that are elsewhere only.
   */
  moveToGroups(groups: ReadonlyMap<string, string>): Promise<void> {
    return this.moveFiles(new Map([...groups].map(([name, group]) => [boardBase(name), group])))
  }

  /** The same for anything, by the path it is known by without the ending ("maps/town"). */
  moveFiles(groups: ReadonlyMap<string, string>): Promise<void> {
    const moved = this.moving.catch(() => {}).then(async () => {
      for (const [base, group] of groups) if (group !== this.groupAt(base)) await this.moveToGroup(base, group)
    })
    this.moving = moved
    return moved
  }

  /** The moves going on: halfway, a file is in both places, so the board is read once they are done. */
  private moving: Promise<void> = Promise.resolve()

  /** Waits for the moves going on: only then is it known where a file is to be saved. */
  private async moved() {
    for (let now: Promise<void> | null = null; now !== this.moving;) await (now = this.moving).catch(() => {})
  }

  /**
   * The files are copied as they are on disk, changed or not since they were read, then removed
   * where they were: a version no page has seen is still told apart, and read again.
   */
  private async moveToGroup(base: string, group: string) {
    const files: { from: string; to: string; data: Uint8Array }[] = []
    for (const ext of EDITOR_FOLDERS[base.slice(0, base.indexOf('/')) as EditorFolder]) {
      const path = `${base}.${ext}`
      const from = this.fileOf(path)
      // One being saved is moved as it is saved.
      await this.writing.get(from)?.catch(() => {})
      const data = await this.storage.read(from)
      if (data) files.push({ from, to: inGroup(path, group), data })
    }
    for (const { from, to, data } of files) {
      const held = this.versions.get(from)
      await this.queue(to, async () => {
        try {
          await this.storage.write(to, data, null)
        } catch (err) {
          if (err instanceof ChangedOnDisk) throw new Error(`${to} is there already: rename one of the two, or delete it`)
          throw err
        }
        // What the pages hold of it follows it, a version of before too: they read it again then.
        if (held === undefined) this.versions.delete(to)
        else this.versions.set(to, held)
      })
    }
    this.putIn(base, group)
    for (const { from, data } of files) {
      await this.queue(from, async () => {
        await this.storage.remove(from, versionOf(data))
        this.versions.set(from, null)
      })
    }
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
    this.storage.watch((path, version) => this.heard(path, version))
  }

  /** A file of the game folder changed (`version` null: removed): the pages that do not hold
   * that version show it. */
  private heard(path: string, version: string | null) {
    // A folder went whole (in the Finder): it is heard of alone, and what the pages hold of it went too.
    if (version === null) {
      for (const [file, held] of [...this.versions]) if (held !== null && file.startsWith(`${path}/`)) this.heard(file, null)
    }
    // The pages' own saves come back: they hold that version already.
    if (this.versions.get(path) === version) return
    if (version !== null && GROUP_FOLDERS.some((dir) => path.startsWith(`${dir}/`)) && this.kindOf(path)) this.found(path)
    this.wrote(path)
    for (const listener of this.listeners) listener(path)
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
    if (Object.hasOwn(FILE_KINDS, path)) return FILE_KINDS[path]
    const m = /^([a-z]+)\/(.+)\.(png|json|wav)$/.exec(withoutGroup(path))
    if (!m || !NAME_RE.test(m[2]) || !Object.hasOwn(FOLDER_KINDS, m[1])) return null
    const [, dir, name, ending] = m
    return EDITOR_FOLDERS[dir as EditorFolder].includes(ending) ? FOLDER_KINDS[dir](name) : null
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

  /** The files of one thing, by the paths they are known by, wherever they are now: looked for in another group when none is there. */
  private async readKnown(...paths: string[]): Promise<[string, Uint8Array | null][]> {
    const read = () => Promise.all(paths.map((path) => this.readFile(this.fileOf(path))))
    const files = await read()
    return !files.some(([, data]) => data) && (await this.findAgain(paths)) ? read() : files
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
    const empty: BoardFile = { placements: new Map(), groups: new Map(), background: null, paletteRows: null }
    return this.loaded(board && !(board instanceof Error) ? board : empty, [file])
  }

  async saveBoard(board: BoardFile) {
    await this.putText(BOARD_FILE, serializeBoard(board))
  }

  /** A sprite's, a tileset's or a font's files, by its board name: null for none (see
   * `spriteFrom`). */
  async loadSprite(name: string): Promise<Loaded<SpriteFiles | null>> {
    const [png, json] = await this.readKnown(`${boardBase(name)}.png`, `${boardBase(name)}.json`)
    return this.spriteLoaded(name, png[1], json[1])
  }

  /** A board item's files, as `spriteFrom` takes them: none when it is not one any more (a
   * sprite with neither file, a tileset or a font without its PNG). */
  private spriteLoaded(name: string, png: Uint8Array | null, json: Uint8Array | null): Loaded<SpriteFiles | null> {
    const paths = this.filesOf(name)
    const files: [string, Uint8Array | null][] = [[paths.png, png], [paths.json, json]]
    const exists = isTileset(name) || isFont(name) ? png !== null : png !== null || json !== null
    return this.loaded(exists ? { png, json: json && decoder.decode(json) } : null, files)
  }

  /** What is wrong with each folder read whole: two things of one name, in two groups. */
  private readonly twins = new Map<string, string>()

  /** What is wrong when two things read have one name in two groups, or null. */
  get twice(): string | null {
    return [...this.twins.values()][0] ?? null
  }

  /**
   * The files of a folder by their names, their groups left out and remembered. Of two things of
   * one name, the first counts (the one in no group), and all its files with it: `twice` says so.
   */
  private async readByName(dir: string): Promise<Map<string, Uint8Array>> {
    const files = await this.storage.readAll(dir)
    const twins = sameNameError([...files.keys()].map((f) => `${dir}/${f}`))
    if (twins) this.twins.set(dir, twins)
    else this.twins.delete(dir)
    const byName = new Map<string, Uint8Array>()
    const from = new Map<string, string>()
    for (const [file, data] of files) {
      const path = `${dir}/${file}`
      const known = withoutGroup(path)
      const base = withoutEnding(known)
      const group = groupIn(path)
      if (!from.has(base) && /\.(png|json)$/.test(file)) {
        from.set(base, group)
        this.found(path)
      }
      if (from.get(base) === group) byName.set(known.slice(dir.length + 1), data)
    }
    return byName
  }

  /**
   * The files of every sprite, tileset ("tiles/<name>") and font ("fonts/<name>"), by board name:
   * each folder is read in one go, which is what opening the board and playing need.
   */
  async readBoard(): Promise<Map<string, Loaded<SpriteFiles>>> {
    await this.moved()
    const [sprites, tiles, fonts] = await Promise.all(ART_FOLDERS.map((dir) => this.readByName(dir)))
    const board = new Map<string, Loaded<SpriteFiles>>()
    // A sprite can be a JSON alone (its frames are blank); a tileset or a font is its PNG.
    const add = (files: Map<string, Uint8Array>, prefix: string, ...endings: string[]) => {
      for (const n of namesOf(files.keys(), ...endings)) {
        board.set(prefix + n, this.spriteLoaded(prefix + n, files.get(`${n}.png`) ?? null, files.get(`${n}.json`) ?? null) as Loaded<SpriteFiles>)
      }
    }
    add(sprites, '', 'png', 'json')
    add(tiles, TILESET_PREFIX, 'png')
    add(fonts, FONT_PREFIX, 'png')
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
    const { png, json } = this.filesOf(sprite.name)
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

  /** Writes a file (null: removes it) as another app would: the pages hear of it, and show it. */
  private async putOutside(path: string, data: Uint8Array | null, base?: Base) {
    if (data) await this.storage.write(path, data, base)
    else await this.storage.remove(path, base)
    // The server tells of every change to the folder, the browser's storage of none.
    if (this.storage.kind !== 'server') this.heard(path, data && versionOf(data))
  }

  /**
   * Adds files the game does not have, and the settings they need, all or none (an item of the
   * store's, see store/storepage.ts). They are written as another app would write them: each
   * page hears of its own, and shows it.
   */
  async addFiles(files: ReadonlyMap<string, Uint8Array>, settings: GameSettings | null) {
    const written: [path: string, before: Uint8Array | null][] = []
    try {
      if (settings) {
        const before = await this.storage.read(SETTINGS_FILE)
        await this.putOutside(SETTINGS_FILE, encoder.encode(serializeSettings(settings)), this.versions.get(SETTINGS_FILE))
        written.push([SETTINGS_FILE, before])
      }
      for (const [path, data] of files) {
        await this.putOutside(path, data, null)
        written.push([path, null])
      }
    } catch (err) {
      for (const [path, before] of written) await this.putOutside(path, before).catch(() => {})
      throw err
    }
  }

  /**
   * Takes out files `addFiles` added, and puts back the settings from before when it changed them
   * (Undo, on the Community page): as another app would, so each page hears of it.
   */
  async removeFiles(paths: Iterable<string>, settings: GameSettings | null) {
    for (const path of paths) await this.putOutside(this.fileOf(path), null)
    if (!settings) return
    // Over the game.json `addFiles` wrote, as it is now: the Community page has checked that it is
    // the one Add left.
    const now = await this.storage.read(SETTINGS_FILE)
    await this.putOutside(SETTINGS_FILE, encoder.encode(serializeSettings(settings)), now && versionOf(now))
  }

  /** Saves the license of a file (`base`: its path without its ending, see `boardBase`), in
   * <base>.license.txt: it travels with it. */
  async saveLicense(base: string, license: string) {
    await this.putText(this.fileOf(`${base}.license.txt`), license)
  }

  /** A copy, or what is renamed, takes the license with it, when there is one. */
  async copyLicense(from: string, to: string) {
    const license = await readText(this.storage, this.fileOf(`${from}.license.txt`))
    if (license !== null) await this.saveLicense(to, license)
  }

  async deleteSprite(name: string) {
    await this.moved()
    const { png, json } = this.filesOf(name)
    const license = this.fileOf(`${boardBase(name)}.license.txt`)
    for (const path of [png, json, license]) await this.drop(path)
    this.groups.delete(boardBase(name))
  }

  /** The things of a folder that are a JSON file each (see `ThingFiles`). */
  private things<T>(kind: ThingFiles<T>['kind'], dir: string, parse: (name: string, text: string) => T, serialize: (thing: T) => string): ThingFiles<T> {
    const base = (name: string) => `${dir}/${name}`
    const from = (name: string, text: string) => {
      try {
        return parse(name, text)
      } catch (err) {
        throw new Error(`The ${kind} "${name}" could not be read: ${(err as Error).message}`)
      }
    }
    const files: ThingFiles<T> = {
      kind,
      base,
      load: (name) => this.loadJson(`${base(name)}.json`, (text) => from(name, text)),
      loadAll: () => this.loadJsons(dir, from),
      save: async (name, thing) => {
        const text = serialize(thing)
        await this.moved()
        await this.putText(this.fileOf(`${base(name)}.json`), text)
      },
      copy: async (from, to, thing) => {
        await files.save(to, thing)
        await this.copyLicense(base(from), base(to))
      },
      rename: async (from, to, thing) => {
        await files.copy(from, to, thing)
        await files.delete(from)
      },
      delete: async (name) => {
        await this.moved()
        await this.drop(this.fileOf(`${base(name)}.json`))
        await this.drop(this.fileOf(`${base(name)}.license.txt`))
        this.putIn(base(name), '')
      },
    }
    return files
  }

  /** One JSON file made into something: null when there is none, its error when it cannot be read. */
  private async loadJson<T>(path: string, make: (text: string) => T): Promise<Loaded<T | Error | null>> {
    const [file] = await this.readKnown(path)
    return this.loaded(file[1] && attempt(() => make(decoder.decode(file[1]!))), [file])
  }

  /** Each <name>.json of a folder made into something, by name (sorted), or the error that
   * stopped it; the folder is read in one go. */
  private async loadJsons<T>(dir: string, make: (name: string, text: string) => T): Promise<Map<string, Loaded<T | Error>>> {
    const out = new Map<string, Loaded<T | Error>>()
    await this.moved()
    const files = await this.readByName(dir)
    for (const name of namesOf(files.keys(), 'json')) {
      const data = files.get(`${name}.json`)!
      out.set(name, this.loaded(attempt(() => make(name, decoder.decode(data))), [[this.fileOf(`${dir}/${name}.json`), data]]))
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

  // One list of instruments reads them, the Music and Sounds pages', which show it: they are held as
  // they are read (see `Loaded`).

  /** A game's instrument: its recording, its note (none: a drum), its volume and what repeats. */
  async loadInstrument(name: string): Promise<{ data: Float32Array } & InstrumentFile> {
    const path = `${INSTRUMENTS_DIR}/${name}.wav`
    const [wav, file] = await Promise.all([this.storage.read(path), this.loadInstrumentFile(name)])
    this.loaded(null, [[path, wav]]).hold()
    if (!wav) throw new Error(`Instrument not found: ${name}`)
    return { data: decodeWav(wav).data, note: file?.note ?? null, volume: file?.volume, loop: file?.loop }
  }

  /** An instrument's .json; null if it has none. */
  async loadInstrumentFile(name: string): Promise<InstrumentFile | null> {
    const file = await this.readFile(`${INSTRUMENTS_DIR}/${name}.json`)
    this.loaded(null, [file]).hold()
    return file[1] && parseInstrumentFile(decoder.decode(file[1]))
  }

  /** Saves an instrument as it plays, at volume 0 (a new recording, a new level). */
  async saveInstrument(name: string, data: Float32Array, file: InstrumentFile, license: string | null = null) {
    await this.put(`${INSTRUMENTS_DIR}/${name}.wav`, encodeWav(data))
    await this.saveInstrumentFile(name, file)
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

  /**
   * The game's shaders, shaders/<name>.glsl as saved (in any folders inside), sorted by name. A file named as no
   * shader may be is read too: the engine says what is wrong with it (server/shaders.mjs).
   */
  async loadShaders(): Promise<{ name: string; source: string; file: string }[]> {
    const files = await this.storage.readAll(SHADERS_DIR)
    return [...files]
      .filter(([file]) => file.endsWith('.glsl'))
      .map(([file, data]) => ({ name: shaderIn(`${SHADERS_DIR}/${file}`)!, source: decoder.decode(data), file: `${SHADERS_DIR}/${file}` }))
      // Of two of one name, the first (the build says so).
      .filter(({ name }, i, all) => all.findIndex((s) => s.name === name) === i)
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }
}

/** A tileset narrower than TILESET_COLUMNS tiles (made elsewhere, or before the rule) gets
 *  empty columns on its right: its tiles keep their column and row, so maps are unchanged.
 *  A wider one is left as it is: cutting it would lose tiles. */
export function widenTileset(sheet: Bitmap, tileSize: number): Bitmap {
  const w = TILESET_COLUMNS * tileSize
  return sheet.width < w ? resized(sheet, w, sheet.height, 0, 0) : sheet
}
