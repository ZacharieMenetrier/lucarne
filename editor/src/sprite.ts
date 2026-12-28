// A sprite = a PNG sheet + a JSON file, in sprites/.
//
// The sheet is a strip: the animation frames side by side, left to right, all
// the same size.
//
//   sprites/hero.png
//   sprites/hero.json  { "version": 1, "frameWidth": 16, "frameHeight": 16,
//                        "frames": [{ "duration": 100, "points": { "hand": { "x": 12, "y": 9 } },
//                                     "boxes": [{ "tag": 0, "x": 3, "y": 10, "width": 10, "height": 6 }] }],
//                        "origin": { "x": 8, "y": 15 } }
//
// Boxes are drawn on each frame (the card's Boxes list), one per tag at most: the tag by its slot
// (see runtime/tags.ts, the names are game.json's). A frame may lack a tag another has (a
// frame of a hit with no hurt box). They are in the frame's pixels, like the origin: they
// stay on the art when the origin moves. The runtime makes them relative to the origin
// (runtime/sprites.ts).
//
// Points are named pixels where another sprite is attached in the game (a hand, a hat): its
// origin goes on them. They are per frame, as a hand moves in a walk, so each frame lists
// them; every frame has every point, so the game never finds one missing on some frame.

import { Bitmap, blit, extract } from './bitmap'
import { readFormat, type AutotileFormat } from '../../runtime/autotiles'
import { type TileAnimation, type TileBox, type TileCell, type TileLayer } from '../../runtime/maps'
import { MAX_TILESET_COLUMNS, MIN_TILESET_COLUMNS } from '../../runtime/tilecodes'
import type { BoxData } from '../../runtime/sprites'
import { isLayerName } from '../../runtime/layers'
import { TAG_SLOTS } from '../../runtime/tags'
import { MAX_ART_SIZE } from '../../server/layout.mjs'

export { MAX_ART_SIZE }

export type { TileAnimation, TileBox, TileCell, TileLayer }

/**
 * A sprite's origin: every sprite has one, its top left until it is moved. That default is
 * the runtime's too (runtime/sprites.ts), so the file leaves it out.
 */
export function originOf(meta: SpriteMeta): { x: number; y: number } {
  return meta.origin ? { ...meta.origin } : { x: 0, y: 0 }
}

/** Sets a sprite's origin; its top left is the default, kept out of the file. */
export function storeOrigin(meta: SpriteMeta, p: { x: number; y: number }) {
  if (p.x === 0 && p.y === 0) delete meta.origin
  else meta.origin = { x: p.x, y: p.y }
}

/** A box of a sprite's frame: its tag's slot, and its rectangle in the frame's pixels. */
export type SpriteBox = BoxData

/** A sprite's points on one frame, by name, in the frame's pixels. */
export type FramePoints = Record<string, { x: number; y: number }>

/** One animation frame: its duration in milliseconds, its points, if the sprite has some, and its boxes, if it has some (by tag, in order). */
export interface FrameMeta {
  duration: number
  points?: FramePoints
  boxes?: SpriteBox[]
}

export interface SpriteMeta {
  version: 1
  frameWidth: number
  frameHeight: number
  /** One entry per frame. */
  frames: FrameMeta[]
  /** Origin pixel of the sprite (where it is anchored in the game); its top left when left
   * out. Read it with `originOf`, set it with `storeOrigin`. */
  origin?: { x: number; y: number }
  /** Placed on maps by itself, with no code (a table, a tree): listed with the actors in the
   * world editor. Only the editor reads it; the game places whatever a map names. */
  place?: true
  /** The layer a sprite is on when placed on a map (see runtime/layers.ts): the default one
   * when left out. */
  layer?: string
  /** A tileset's tile boxes (tiles/<name>.json), sorted by row, column, then tag. */
  boxes?: TileBox[]
  /** A tileset's tiles on a layer of their own (tiles/<name>.json), sorted by row then
   * column: the others are on the default layer. */
  layers?: TileLayer[]
  /** A tileset's animations (tiles/<name>.json), in the order they were made. */
  animations?: TileAnimation[]
  /** An autotile tileset's format (tiles/<name>.json, see runtime/autotiles.ts): it is then
   * 4 × 4 tiles, its frames side by side like a sprite's. A plain tileset has none. */
  format?: AutotileFormat
  /** The characters a font has after the ones they all have (fonts/<name>.json, see runtime/fonts.ts). */
  characters?: string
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
 * (tiles/<name>.json) only says the boxes drawn on its tiles and which tiles are drawn above
 * the actors, and exists only when there are some.
 */
export const TILESET_PREFIX = 'tiles/'

/**
 * A tileset is MIN_TILESET_COLUMNS to MAX_TILESET_COLUMNS tiles wide, and as many rows as
 * wanted. Its width and its rows change alike, from its bottom right corner: a tile keeps its
 * column and row, and the tiles past a smaller width or height are cut.
 */
export { MAX_TILESET_COLUMNS, MIN_TILESET_COLUMNS }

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

/** One image, no frames: a font, or a plain tileset (an autotile tileset has frames, played in step). */
export function isStillImage(sprite: Sprite) {
  return isFont(sprite.name) || (isTileset(sprite.name) && !sprite.meta.format)
}

/** The name shown for something on the board: without its folder. */
export function shownName(boardName: string) {
  return isTileset(boardName) ? tilesetName(boardName) : isFont(boardName) ? fontName(boardName) : boardName
}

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
  const raw = JSON.parse(text) as Partial<SpriteMeta> & { box?: Partial<SpriteBox> }
  const frames: FrameMeta[] = Array.isArray(raw.frames) && raw.frames.length
    ? raw.frames.map((f) => ({ duration: positiveInt(f?.duration, 100) }))
    : [{ duration: 100 }]
  const points = Array.isArray(raw.frames) ? framePoints(raw.frames.map((f) => f?.points), frames.length) : []
  points.forEach((p, i) => (frames[i].points = p))
  frames.forEach((f, i) => {
    const boxes = readBoxes(Array.isArray(raw.frames) ? raw.frames[i]?.boxes : undefined)
    if (boxes.length) f.boxes = boxes
  })
  // An older sprite had one box, the same on every frame: the first tag's.
  const old = readBoxes(raw.box ? [{ ...raw.box, tag: 0 }] : [])[0]
  if (old) for (const f of frames) if (!f.boxes?.some((b) => b.tag === 0)) f.boxes = sortBoxes([...(f.boxes ?? []), { ...old }])
  const o = raw.origin
  const origin = o && Number.isInteger(o.x) && Number.isInteger(o.y) ? { x: o.x, y: o.y } : undefined
  return {
    version: 1,
    frameWidth: positiveInt(raw.frameWidth, 16),
    frameHeight: positiveInt(raw.frameHeight, 16),
    frames,
    ...(origin && { origin }),
    ...(raw.place === true && { place: true as const }),
    ...(typeof raw.layer === 'string' && isLayerName(raw.layer) && { layer: raw.layer }),
  }
}

/** A frame's boxes as read: whole numbers, a size, a tag slot, one per tag (the last kept). */
function readBoxes(raw: unknown): SpriteBox[] {
  const byTag = new Map<number, SpriteBox>()
  for (const b of Array.isArray(raw) ? (raw as Partial<SpriteBox>[]) : []) {
    if (!b || ![b.tag, b.x, b.y, b.width, b.height].every(Number.isInteger)) continue
    const { tag, x, y, width, height } = b as SpriteBox
    if (tag < 0 || tag >= TAG_SLOTS || width <= 0 || height <= 0) continue
    byTag.set(tag, { tag, x, y, width, height })
  }
  return sortBoxes([...byTag.values()])
}

/** Boxes by tag. */
export function sortBoxes<T extends { tag: number }>(boxes: T[]): T[] {
  return boxes.sort((a, b) => a.tag - b.tag)
}

/** The tags of a sprite's boxes, on any frame, in order. */
export function boxTags(meta: SpriteMeta): number[] {
  return [...new Set(meta.frames.flatMap((f) => (f.boxes ?? []).map((b) => b.tag)))].sort((a, b) => a - b)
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

/** A point's name is what the code writes, `anim.sprite.point('hand')`: a word, letters, digits, `-`, `_`. */
export function isPointName(name: string) {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)
}

/** The names of a sprite's points, in their order. */
export function pointNames(meta: SpriteMeta): string[] {
  return Object.keys(meta.frames[0]?.points ?? {})
}

/** Readable JSON: one line per frame, for clean Git diffs. */
export function serializeMeta(meta: SpriteMeta): string {
  const value = (v: unknown): string => (Array.isArray(v) ? `[${v.map(value).join(', ')}]` : v && typeof v === 'object' ? obj(v) : JSON.stringify(v))
  const obj = (o: object): string => `{ ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${value(v)}`).join(', ')} }`
  const list = (items: object[]) =>
    items.length === 1 ? `[${obj(items[0])}]` : `[\n${items.map((i) => `    ${obj(i)}`).join(',\n')}\n  ]`
  const lines = [
    `  "version": ${meta.version}`,
    `  "frameWidth": ${meta.frameWidth}`,
    `  "frameHeight": ${meta.frameHeight}`,
    `  "frames": ${list(meta.frames)}`,
    ...(meta.origin ? [`  "origin": ${obj(meta.origin)}`] : []),
    ...(meta.place ? ['  "place": true'] : []),
    ...(meta.layer ? [`  "layer": ${JSON.stringify(meta.layer)}`] : []),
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
  boxes: TileBox[]
  layers: TileLayer[]
  animations?: TileAnimation[]
  /** An autotile's format, and its frames when it has more than one. */
  format?: AutotileFormat
  frames?: FrameMeta[]
}

/** The speed of a new animation, in frames per second: the frames panel's middle. */
export const ANIMATION_FPS = 8

/** An animation's name: one word, as maps and code write it (letters, digits, `-`, `_`). */
export function isAnimationName(name: string) {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)
}

/**
 * The layer an older tileset's tiles "above the actors" go on: tiles were under the actors or
 * above them before games made their own layers. The editor adds it to the game's layers, at
 * the top, when a tileset names it (see `Project.load`).
 */
export const ABOVE_LAYER = 'above'

/**
 * Reads tiles/<name>.json: the boxes of the tiles, each one rectangle inside its tile with
 * its tag's slot, and the tiles on a layer of their own. Rectangles that do not fit in a tile of
 * `tileSize` are cut to it, empty ones are dropped, and a tag listed twice for a tile keeps its
 * last one. (An older tileset's `solid` tiles are boxes of the first tag, and its `above` tiles
 * are on the layer `above`.)
 */
export function parseTilesetTiles(text: string, tileSize: number): TilesetTiles {
  const raw = JSON.parse(text) as { boxes?: unknown; solid?: unknown; above?: unknown; layers?: unknown }
  const byTile = new Map<string, TileBox>()
  const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : NaN)
  const listed: Record<string, unknown>[] = [
    ...(Array.isArray(raw?.solid) ? (raw.solid as Record<string, unknown>[]).map((b) => ({ ...b, tag: 0 })) : []),
    ...(Array.isArray(raw?.boxes) ? (raw.boxes as Record<string, unknown>[]) : []),
  ]
  for (const b of listed) {
    const column = int(b?.column)
    const row = int(b?.row)
    const tag = int(b?.tag)
    const x = Math.max(0, int(b?.x))
    const y = Math.max(0, int(b?.y))
    const width = Math.min(tileSize - x, int(b?.width) - (x - int(b?.x)))
    const height = Math.min(tileSize - y, int(b?.height) - (y - int(b?.y)))
    if (!(column >= 0 && column < MAX_TILESET_COLUMNS && row >= 0 && tag >= 0 && tag < TAG_SLOTS && width > 0 && height > 0)) continue
    byTile.set(`${column},${row},${tag}`, { column, row, tag, x, y, width, height })
  }
  const layers = new Map<string, TileLayer>()
  const tiles: Record<string, unknown>[] = [
    ...(Array.isArray(raw?.above) ? (raw.above as Record<string, unknown>[]).map((c) => ({ ...c, layer: ABOVE_LAYER })) : []),
    ...(Array.isArray(raw?.layers) ? (raw.layers as Record<string, unknown>[]) : []),
  ]
  for (const c of tiles) {
    const column = int(c?.column)
    const row = int(c?.row)
    const layer = c?.layer
    if (column >= 0 && column < MAX_TILESET_COLUMNS && row >= 0 && typeof layer === 'string' && isLayerName(layer)) layers.set(`${column},${row}`, { column, row, layer })
  }
  const animations: TileAnimation[] = []
  for (const a of Array.isArray((raw as { animations?: unknown })?.animations) ? ((raw as { animations: unknown[] }).animations as Record<string, unknown>[]) : []) {
    const name = a?.name
    if (typeof name !== 'string' || !isAnimationName(name) || animations.some((x) => x.name === name)) continue
    const frames = (Array.isArray(a.frames) ? a.frames : []).filter((f): f is [number, number] => Array.isArray(f) && int(f[0]) >= 0 && int(f[0]) < MAX_TILESET_COLUMNS && int(f[1]) >= 0).map(([column, row]) => ({ column, row }))
    const fps = int(a.fps)
    animations.push({ name, frames, fps: fps >= 1 && fps <= 60 ? fps : ANIMATION_FPS })
  }
  const format = readFormat((raw as { format?: unknown })?.format)
  const rawFrames = (raw as { frames?: unknown })?.frames
  const frames = format && Array.isArray(rawFrames) && rawFrames.length > 1 ? (rawFrames as { duration?: unknown }[]).map((f) => ({ duration: positiveInt(f?.duration, 100) })) : undefined
  return {
    boxes: sortTileBoxes([...byTile.values()]),
    layers: sortTileBoxes([...layers.values()]),
    ...(animations.length && { animations }),
    ...(format && { format }),
    ...(frames && { frames }),
  }
}

/** By row, then column (then tag, for boxes). */
export function sortTileBoxes<T extends TileCell & { tag?: number }>(boxes: T[]): T[] {
  return boxes.sort((a, b) => a.row - b.row || a.column - b.column || (a.tag ?? 0) - (b.tag ?? 0))
}

/** tiles/<name>.json: one line per box or tile, for clean Git diffs; a list only when it has some. */
export function serializeTilesetTiles({ boxes, layers, animations = [], format, frames }: TilesetTiles): string {
  const box = (b: TileBox) =>
    `    { "column": ${b.column}, "row": ${b.row}, "tag": ${b.tag}, "x": ${b.x}, "y": ${b.y}, "width": ${b.width}, "height": ${b.height} }`
  const cell = (c: TileLayer) => `    { "column": ${c.column}, "row": ${c.row}, "layer": ${JSON.stringify(c.layer)} }`
  const lists: string[] = []
  if (format) lists.push(`  "format": ${JSON.stringify(format)}`)
  if (format && frames && frames.length > 1) lists.push(`  "frames": [${frames.map((f) => `{ "duration": ${f.duration} }`).join(', ')}]`)
  if (boxes.length) lists.push(['  "boxes": [', sortTileBoxes([...boxes]).map(box).join(',\n'), '  ]'].join('\n'))
  if (layers.length) lists.push(['  "layers": [', sortTileBoxes([...layers]).map(cell).join(',\n'), '  ]'].join('\n'))
  const animation = (a: TileAnimation) => `    { "name": ${JSON.stringify(a.name)}, "fps": ${a.fps}, "frames": [${a.frames.map((f) => `[${f.column}, ${f.row}]`).join(', ')}] }`
  if (animations.length) lists.push(['  "animations": [', animations.map(animation).join(',\n'), '  ]'].join('\n'))
  return ['{', '  "version": 1,', lists.join(',\n'), '}', ''].join('\n')
}

/**
 * The layer of a tileset's tile: its own, else the default one. A layer the game no longer
 * has (renamed by hand) is the default one too, as the game draws it (see runtime/layers.ts).
 */
export function tileLayerName(meta: SpriteMeta, column: number, row: number, layers: readonly string[], defaultLayer: string): string {
  const own = meta.layers?.find((c) => c.column === column && c.row === row)?.layer
  return own && layers.includes(own) ? own : defaultLayer
}
