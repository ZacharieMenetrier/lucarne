// The screen settings in game.json, shared by the engine and the native build tools.

/** 320 × 176 pixels: ×6 on a 1080p display, with thin bars above and below. */
export const DEFAULT_COLUMNS = 20
export const DEFAULT_ROWS = 11
/** The most common tile size in pixel art: most games never set it. */
export const DEFAULT_TILE_SIZE = 16

/** Bounds of each setting: the screen in tiles, the tile size in game pixels. */
export const SETTING_LIMITS = {
  columns: { min: 1, max: 256 },
  rows: { min: 1, max: 256 },
  // 64 at most: a tileset is 8 tiles wide, and an image is 512 pixels at most.
  tileSize: { min: 4, max: 64 },
}

/** The screen's width and height, in game pixels, at most this much. */
export const MAX_SCREEN_PIXELS = 4096

/** The screen, in game pixels: what the game shows of the world. */
export function screenSize(settings) {
  return { width: settings.columns * settings.tileSize, height: settings.rows * settings.tileSize }
}

/** Reads game.json (null: no file). A broken file counts as no file. */
export function readSettings(text) {
  if (text !== null) {
    try {
      const raw = JSON.parse(text)
      if (raw && typeof raw === 'object') return raw
    } catch {
      // The settings use their defaults.
    }
  }
  return {}
}

/** Missing or invalid settings use their defaults, and each side fits the engine's limit. */
export function parseScreenSettings(raw) {
  const read = (key) => {
    const { min, max } = SETTING_LIMITS[key]
    const value = raw[key]
    return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null
  }
  const tileSize = read('tileSize') ?? DEFAULT_TILE_SIZE
  const fit = (tiles) => Math.min(tiles, Math.floor(MAX_SCREEN_PIXELS / tileSize))
  return {
    columns: fit(read('columns') ?? DEFAULT_COLUMNS),
    rows: fit(read('rows') ?? DEFAULT_ROWS),
    tileSize,
  }
}
