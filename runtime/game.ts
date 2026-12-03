// The game itself, as its code sees it (`game`), and its settings (game.json).
//
// `game` is the engine's: game code asks it to pause the world, to start again from scratch,
// or to darken the world. What the game is (its title, its menus) is the game's own code, in
// services/ (see services.ts).

import { askRestart, holdPause, isPaused, releasePause } from './scripts'

export interface Game {
  /**
   * Stops the world: actors freeze, the world's clock (`time.ms`) and the camera stop;
   * services keep running, on the real clock. Only a service's script pauses: the pause is
   * held by that script, and lasts until it ends, however it ends. Calling it again in the
   * same script changes nothing.
   */
  pause(): void
  /** Lets go of the calling script's pause before it ends (nothing when it holds none). */
  resume(): void
  /** True while a script holds the pause. Read-only: pause with `game.pause()` in a service's script. */
  readonly paused: boolean
  /**
   * Starts the game again from scratch, as ■ then ▶ would: every actor, service and script is
   * thrown away (without their finally blocks), and the game starts as at first. Saves stay.
   * The calling script ends here. Works in a script, once the game has started.
   */
  restart(): never
  /**
   * How many palette steps darker the world is drawn: 0, as drawn. Each step, every color of
   * the world (the ground, the maps, the actors, their shadows) takes its next darker color
   * of the palette, as under a shadow; the darkest color stays. The UI is not darkened: a menu
   * stays bright over a dimmed world. A fade to black steps it up, a whole number at a time,
   * until the lightest color has reached the darkest (7 steps for a ramp of 8 colors).
   */
  darkness: number
}

export const game: Game = {
  pause() {
    holdPause()
  },
  resume() {
    releasePause()
  },
  get paused() {
    return isPaused()
  },
  restart() {
    return askRestart()
  },
  darkness: 0,
}
// A setter that says what to do: assigning a getter alone would only say "read-only".
Object.defineProperty(game, 'paused', {
  get: isPaused,
  set() {
    throw new Error('game.paused is read-only: call game.pause() in a service\'s script.')
  },
})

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
}

/** 320 × 176 pixels: ×6 on a 1080p display, with thin bars above and below. */
export const DEFAULT_COLUMNS = 20
export const DEFAULT_ROWS = 11
/** The most common tile size in pixel art: most games never set it. */
export const DEFAULT_TILE_SIZE = 16
export const DEFAULT_SETTINGS: GameSettings = { columns: DEFAULT_COLUMNS, rows: DEFAULT_ROWS, tileSize: DEFAULT_TILE_SIZE }

/** Bounds of each setting: the screen in tiles, the tile size in game pixels. */
export const SETTING_LIMITS: Record<keyof GameSettings, { min: number; max: number }> = {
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
  const read = (key: keyof GameSettings) => {
    const { min, max } = SETTING_LIMITS[key]
    return whole(raw[key], min, max)
  }
  const tileSize = read('tileSize') ?? DEFAULT_TILE_SIZE
  const fit = (n: number) => Math.min(n, Math.floor(MAX_SCREEN_PIXELS / tileSize))
  return {
    columns: fit(read('columns') ?? DEFAULT_COLUMNS),
    rows: fit(read('rows') ?? DEFAULT_ROWS),
    tileSize,
  }
}

/** game.json as the editor writes it: every setting, so the file says what the game is. */
export function serializeSettings(s: GameSettings): string {
  return `{ "columns": ${s.columns}, "rows": ${s.rows}, "tileSize": ${s.tileSize} }\n`
}

/** Updates per second. */
export const TICK_RATE = 60
