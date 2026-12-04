// A sprite = a PNG sheet + a JSON file, in sprites/.
//
// The sheet is a strip: the animation frames side by side, left to right, all
// the same size.
//
//   sprites/hero.png
//   sprites/hero.json  { "version": 1, "frameWidth": 16, "frameHeight": 16,
//                        "frames": [{ "duration": 100, "points": { "hand": { "x": 12, "y": 9 } } }],
//                        "origin": { "x": 8, "y": 15 },
//                        "box": { "x": 3, "y": 10, "width": 10, "height": 6 } }
//
// The box is in the frame's pixels, like the origin: it stays on the art when the origin
// moves. The runtime makes it relative to the origin (runtime/sprites.ts).
//
// Points are named pixels where another sprite is attached in the game (a hand, a hat): its
// origin goes on them. They are per frame, as a hand moves in a walk, so each frame lists
// them; every frame has every point, so the game never finds one missing on some frame.

import { Bitmap, blit, extract } from './bitmap'
import { TILESET_COLUMNS, type TileBox, type TileCell } from '../../runtime/maps'

export type { TileBox, TileCell }

/** A sprite's box, in its frame's pixels. */
export interface SpriteBox {
  x: number
  y: number
  width: number
  height: number
}

/** A sprite's points on one frame, by name, in the frame's pixels. */
export type FramePoints = Record<string, { x: number; y: number }>

/** One animation frame: its duration in milliseconds, and its points, if the sprite has some. */
export interface FrameMeta {
  duration: number
  points?: FramePoints
}

export interface SpriteMeta {
  version: 1
  frameWidth: number
  frameHeight: number
  /** One entry per frame. */
  frames: FrameMeta[]
  /** Origin pixel of the sprite (where it is anchored in the game), if set. */
  origin?: { x: number; y: number }
  /** The sprite's box, in the frame's pixels, if drawn: the body of an actor whose code takes it. */
  box?: SpriteBox
  /** Placed on maps by itself, with no code (a table, a tree): listed with the actors in the
   * world editor. Only the editor reads it; the game places whatever a map names. */
  place?: true
  /** A tileset's solid tiles (tiles/<name>.json), sorted by row then column. */
  solid?: TileBox[]
  /** A tileset's tiles drawn over the actors (tiles/<name>.json), sorted by row then column. */
  above?: TileCell[]
}

export interface Sprite {
  name: string
  meta: SpriteMeta
  /** The animation frames, in order. */
  frames: Bitmap[]
}


/**
 * Tilesets (tiles/<name>.png) sit on the board like sprites, under the name "tiles/<name>":
 * a tileset and a sprite may then share a name. A tileset is one image: the game's tile
 * size says how to cut it, so it has no animation and no origin. Its JSON
 * (tiles/<name>.json) only says which tiles are solid and which are drawn above the actors,
 * and exists only when some are.
 */
export const TILESET_PREFIX = 'tiles/'

/**
 * A tileset is always TILESET_COLUMNS tiles wide; it grows only in rows. One width for every
 * tileset keeps the panel that picks tiles one picture wide at a readable scale, and a tile
 * keeps its column when rows are added.
 */
export { TILESET_COLUMNS }

export function isTileset(name: string) {
  return name.startsWith(TILESET_PREFIX)
}

/** "tiles/outdoor" → "outdoor". */
export function tilesetName(boardName: string) {
  return boardName.slice(TILESET_PREFIX.length)
}

/** "outdoor" → "tiles/outdoor". */
export function tilesetKey(name: string) {
  return TILESET_PREFIX + name
}
/**
 * Fonts (fonts/<name>.png) sit on the board like tilesets, under the name "fonts/<name>":
 * one image, a fixed grid of characters (runtime/fonts.ts), no animation and no origin.
 */
export const FONT_PREFIX = 'fonts/'

export function isFont(name: string) {
  return name.startsWith(FONT_PREFIX)
}

/** "fonts/small" → "small". */
export function fontName(boardName: string) {
  return boardName.slice(FONT_PREFIX.length)
}

/** "small" → "fonts/small". */
export function fontKey(name: string) {
  return FONT_PREFIX + name
}

/** A tileset or a font: one image, no animation, no origin. */
export function isStill(name: string) {
  return isTileset(name) || isFont(name)
}

/** The name shown for something on the board: without its folder. */
export function shownName(boardName: string) {
  return isTileset(boardName) ? tilesetName(boardName) : isFont(boardName) ? fontName(boardName) : boardName
}

export const MAX_SIZE = 512

export function defaultMeta(frameWidth: number, frameHeight: number): SpriteMeta {
  return {
    version: 1,
    frameWidth,
    frameHeight,
    frames: [{ duration: 100 }],
  }
}

export function newSprite(name: string, width: number, height: number): Sprite {
  return { name, meta: defaultMeta(width, height), frames: [new Bitmap(width, height)] }
}

function positiveInt(v: unknown, fallback: number) {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : fallback
}

/** Reads a sprite JSON, tolerating missing fields (and ignoring unknown ones). */
export function parseMeta(text: string): SpriteMeta {
  const raw = JSON.parse(text) as Partial<SpriteMeta>
  const frames: FrameMeta[] = Array.isArray(raw.frames) && raw.frames.length
    ? raw.frames.map((f) => ({ duration: positiveInt(f?.duration, 100) }))
    : [{ duration: 100 }]
  const points = Array.isArray(raw.frames) ? framePoints(raw.frames.map((f) => f?.points), frames.length) : []
  points.forEach((p, i) => (frames[i].points = p))
  const o = raw.origin
  const origin = o && Number.isInteger(o.x) && Number.isInteger(o.y) ? { x: o.x, y: o.y } : undefined
  const b = raw.box
  const box = b && [b.x, b.y, b.width, b.height].every(Number.isInteger) && b.width > 0 && b.height > 0
    ? { x: b.x, y: b.y, width: b.width, height: b.height }
    : undefined
  return {
    version: 1,
    frameWidth: positiveInt(raw.frameWidth, 16),
    frameHeight: positiveInt(raw.frameHeight, 16),
    frames,
    ...(origin && { origin }),
    ...(box && { box }),
    ...(raw.place === true && { place: true as const }),
  }
}

/**
 * The points of each frame, as read: each name on every frame (a frame without one takes the
 * frame before's, or the first that has it), in the order they first appear. None: no list.
 */
function framePoints(raw: unknown[], count: number): FramePoints[] {
  const read = Array.from({ length: count }, (_, i) => {
    const out: FramePoints = {}
    const r = raw[i]
    if (!r || typeof r !== 'object') return out
    for (const [name, p] of Object.entries(r as Record<string, { x?: unknown; y?: unknown }>)) {
      if (isPointName(name) && Number.isInteger(p?.x) && Number.isInteger(p?.y)) out[name] = { x: p.x as number, y: p.y as number }
    }
    return out
  })
  const names = [...new Set(read.flatMap((p) => Object.keys(p)))]
  if (!names.length) return []
  return read.map((p, i) => Object.fromEntries(names.map((n) => {
    const found = p[n] ?? read.slice(0, i).reverse().find((q) => q[n])?.[n] ?? read.find((q) => q[n])![n]
    return [n, { ...found }]
  })))
}

/** A point's name is what the code writes, `anim.point('hand')`: a word, letters, digits, `-`, `_`. */
export function isPointName(name: string) {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)
}

/** The names of a sprite's points, in their order. */
export function pointNames(meta: SpriteMeta): string[] {
  return Object.keys(meta.frames[0]?.points ?? {})
}

/** Readable JSON: one line per frame, for clean Git diffs. */
export function serializeMeta(meta: SpriteMeta): string {
  const obj = (o: object): string =>
    `{ ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${v && typeof v === 'object' ? obj(v) : JSON.stringify(v)}`).join(', ')} }`
  const list = (items: object[]) =>
    items.length === 1 ? `[${obj(items[0])}]` : `[\n${items.map((i) => `    ${obj(i)}`).join(',\n')}\n  ]`
  const lines = [
    `  "version": ${meta.version}`,
    `  "frameWidth": ${meta.frameWidth}`,
    `  "frameHeight": ${meta.frameHeight}`,
    `  "frames": ${list(meta.frames)}`,
    ...(meta.origin ? [`  "origin": ${obj(meta.origin)}`] : []),
    ...(meta.box ? [`  "box": ${obj(meta.box)}`] : []),
    ...(meta.place ? ['  "place": true'] : []),
  ]
  return `{\n${lines.join(',\n')}\n}\n`
}

export function splitSheet(sheet: Bitmap, meta: SpriteMeta): Bitmap[] {
  const { frameWidth: w, frameHeight: h } = meta
  return meta.frames.map((_, i) => extract(sheet, { x: i * w, y: 0, w, h }))
}

export function composeSheet(sprite: Sprite): Bitmap {
  const { frameWidth: w, frameHeight: h, frames } = sprite.meta
  const sheet = new Bitmap(w * frames.length, h)
  sprite.frames.forEach((bmp, i) => blit(sheet, bmp, i * w, 0, false))
  return sheet
}

/** What tiles/<name>.json says of a tileset's tiles. */
export interface TilesetTiles {
  solid: TileBox[]
  above: TileCell[]
}

/**
 * Reads tiles/<name>.json: the solid tiles, each one rectangle inside its tile, and the tiles
 * drawn above the actors. Rectangles that do not fit in a tile of `tileSize` are cut to it,
 * empty ones are dropped, and a tile listed twice keeps its last one.
 */
export function parseTilesetTiles(text: string, tileSize: number): TilesetTiles {
  const raw = JSON.parse(text) as { solid?: unknown; above?: unknown }
  const byTile = new Map<string, TileBox>()
  const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : NaN)
  for (const b of Array.isArray(raw?.solid) ? (raw.solid as Record<string, unknown>[]) : []) {
    const column = int(b?.column)
    const row = int(b?.row)
    const x = Math.max(0, int(b?.x))
    const y = Math.max(0, int(b?.y))
    const width = Math.min(tileSize - x, int(b?.width) - (x - int(b?.x)))
    const height = Math.min(tileSize - y, int(b?.height) - (y - int(b?.y)))
    if (!(column >= 0 && column < TILESET_COLUMNS && row >= 0 && width > 0 && height > 0)) continue
    byTile.set(`${column},${row}`, { column, row, x, y, width, height })
  }
  const above = new Map<string, TileCell>()
  for (const c of Array.isArray(raw?.above) ? (raw.above as Record<string, unknown>[]) : []) {
    const column = int(c?.column)
    const row = int(c?.row)
    if (column >= 0 && column < TILESET_COLUMNS && row >= 0) above.set(`${column},${row}`, { column, row })
  }
  return { solid: sortTileBoxes([...byTile.values()]), above: sortTileBoxes([...above.values()]) }
}

export function sortTileBoxes<T extends TileCell>(boxes: T[]): T[] {
  return boxes.sort((a, b) => a.row - b.row || a.column - b.column)
}

/** tiles/<name>.json: one line per tile, for clean Git diffs; a list only when it has tiles. */
export function serializeTilesetTiles({ solid, above }: TilesetTiles): string {
  const box = (b: TileBox) =>
    `    { "column": ${b.column}, "row": ${b.row}, "x": ${b.x}, "y": ${b.y}, "width": ${b.width}, "height": ${b.height} }`
  const cell = (c: TileCell) => `    { "column": ${c.column}, "row": ${c.row} }`
  const lists: string[] = []
  if (solid.length) lists.push(['  "solid": [', sortTileBoxes([...solid]).map(box).join(',\n'), '  ]'].join('\n'))
  if (above.length) lists.push(['  "above": [', sortTileBoxes([...above]).map(cell).join(',\n'), '  ]'].join('\n'))
  return ['{', '  "version": 1,', lists.join(',\n'), '}', ''].join('\n')
}
