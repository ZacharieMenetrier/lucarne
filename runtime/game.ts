// The game itself, as its code sees it (`game`), and its settings (game.json).
//
// `game` is the engine's: game code asks it to freeze every actor, or to start again from
// scratch. What the game is (its title, its menus) is the game's own code, in services/ (see
// services.ts).
//
// There is no pause in the engine: a game freezes what it wants frozen (`actor.frozen`,
// `game.frozen`) and its services go on. With players online, one player's menu must not stop
// the others' game: what freezes, and for whom, is the game's choice. The editor's own pause
// (Esc) stops the whole game, for everyone.

import { askRestart } from './scripts'
import { DEFAULT_LAYER, parseLayers } from './layers'
import { DEFAULT_TAG, parseTags } from './tags'
import { freezeGame, gameFrozen } from './world'

export interface Game {
  /**
   * Freezes every actor, including the ones created while it is on: their scripts don't run,
   * their waits don't count, their animations hold their frame (see `Actor.frozen`). Services
   * go on. Turning it off leaves each actor's own `frozen` as it was.
   */
  frozen: boolean
  /**
   * Starts the game again from scratch, as ■ then ▶ would: every actor, service and script is
   * thrown away (without their finally blocks), and the game starts as at first. Saves stay,
   * and so do the players online, who join again (see `joined`). The calling script ends here.
   * Works in a script, once the game has started.
   */
  restart(): never
}

export const game: Game = {
  get frozen() {
    return gameFrozen()
  },
  set frozen(on: boolean) {
    freezeGame(on)
  },
  restart() {
    return askRestart()
  },
}

/**
 * The settings of the whole game, in game.json at the root of the game folder:
 * `{ "columns": 20, "rows": 11, "tileSize": 16 }`. Every one is optional.
 *
 * The screen is counted in tiles, so it always holds whole tiles: the smallest map (one
 * screen) fits it exactly. `screenSize` gives it in game pixels.
 *
 * They are not in the code: the editor needs them to paint maps, and reading them from the
 * code would mean running the game (and nothing could be painted while the code is broken).
 */
export interface GameSettings {
  /**
   * Width of the screen, in tiles. Every display shows exactly this much of the world: the
   * engine scales it by the largest whole number that fits, with black bars around.
   */
  columns: number
  /** Height of the screen, in tiles. See `columns`. */
  rows: number
  /** Size of a tile (a square), in game pixels: tilesets are cut in tiles of that size. */
  tileSize: number
  /** The names of the 32 tag slots, '' for an unused one (see tags.ts). */
  tags: string[]
  /** The pairs of tag slots that collide (see tags.ts). */
  collide: [number, number][]
  /** The layers, from the bottom up (see layers.ts). */
  layers: string[]
  /** The layer of what has none of its own (see layers.ts). */
  defaultLayer: string
}

/** 320 × 176 pixels: ×6 on a 1080p display, with thin bars above and below. */
export const DEFAULT_COLUMNS = 20
export const DEFAULT_ROWS = 11
/** The most common tile size in pixel art: most games never set it. */
export const DEFAULT_TILE_SIZE = 16
export const DEFAULT_SETTINGS: GameSettings = { columns: DEFAULT_COLUMNS, rows: DEFAULT_ROWS, tileSize: DEFAULT_TILE_SIZE, tags: [DEFAULT_TAG], collide: [[0, 0]], layers: [DEFAULT_LAYER], defaultLayer: DEFAULT_LAYER }

/** The settings that are numbers. */
type Sizes = 'columns' | 'rows' | 'tileSize'

/** Bounds of each setting: the screen in tiles, the tile size in game pixels. */
export const SETTING_LIMITS: Record<Sizes, { min: number; max: number }> = {
  columns: { min: 1, max: 256 },
  rows: { min: 1, max: 256 },
  // 64 at most: a tileset is 8 tiles wide, and an image is 512 pixels at most.
  tileSize: { min: 4, max: 64 },
}

/** The screen's width and height, in game pixels, at most this much. */
export const MAX_SCREEN_PIXELS = 4096

/** The screen, in game pixels: what the game shows of the world. */
export function screenSize(s: GameSettings): { width: number; height: number } {
  return { width: s.columns * s.tileSize, height: s.rows * s.tileSize }
}

/** What is wrong with these settings, for a person to read, or null if nothing is. */
export function settingsError(s: GameSettings): string | null {
  const names = { columns: 'Columns', rows: 'Rows', tileSize: 'Tile size' }
  for (const key of ['columns', 'rows', 'tileSize'] as const) {
    const { min, max } = SETTING_LIMITS[key]
    if (!Number.isInteger(s[key]) || s[key] < min || s[key] > max) {
      return `${names[key]}: a whole number between ${min} and ${max}.`
    }
  }
  const { width, height } = screenSize(s)
  if (width > MAX_SCREEN_PIXELS || height > MAX_SCREEN_PIXELS) {
    return `The screen would be ${width} × ${height} pixels: ${MAX_SCREEN_PIXELS} at most each way.`
  }
  return null
}

/** Reads game.json (null: no file), tolerating missing or wrong fields: they get their default. */
export function parseSettings(text: string | null): GameSettings {
  let raw: Record<string, unknown> = {}
  if (text !== null) {
    try {
      const parsed = JSON.parse(text) as unknown
      if (parsed && typeof parsed === 'object') raw = parsed as Record<string, unknown>
    } catch {
      // A broken file counts as no file: the defaults.
    }
  }
  const whole = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null
  const read = (key: Sizes) => {
    const { min, max } = SETTING_LIMITS[key]
    return whole(raw[key], min, max)
  }
  const tileSize = read('tileSize') ?? DEFAULT_TILE_SIZE
  const fit = (n: number) => Math.min(n, Math.floor(MAX_SCREEN_PIXELS / tileSize))
  return {
    columns: fit(read('columns') ?? DEFAULT_COLUMNS),
    rows: fit(read('rows') ?? DEFAULT_ROWS),
    tileSize,
    ...parseTags(raw),
    ...parseLayers(raw),
  }
}

/** game.json as the editor writes it: every setting, so the file says what the game is. */
export function serializeSettings(s: GameSettings): string {
  const pairs = s.collide.map(([a, b]) => `[${a}, ${b}]`).join(', ')
  const list = (names: string[]) => JSON.stringify(names).replace(/","/g, '", "')
  return `{\n  "columns": ${s.columns},\n  "rows": ${s.rows},\n  "tileSize": ${s.tileSize},\n  "tags": ${list(s.tags)},\n  "collide": [${pairs}],\n  "layers": ${list(s.layers)},\n  "defaultLayer": ${JSON.stringify(s.defaultLayer)}\n}\n`
}

/** Updates per second. */
export const TICK_RATE = 60
