// The game's maps (maps/*.json) and the tilesets they take their tiles from (tiles/*.png).
//
// The whole game sits in one world: each map has its place in it, and every map is there
// from the start. The engine draws them itself, under the actors, and the camera stays
// inside the map that holds the actor it follows (see world.ts). Nothing to write in the
// game's code to see them: a door to another map is `hero.place(x, y)`, and `map(name)` or
// `mapAt(x, y)` say where a map is (to place an actor in it, or keep it inside).
//
// A map also says which actors stand in it when the game starts (see `placeActors` in
// world.ts): actors/villager.ts says what a villager is, the map says where each one
// starts, and what this one does differently (its values). And it places sprites: a table,
// a tree, a bookshelf, with no code. Each stands where it is placed, drawn among the actors
// and a wall by the boxes drawn on it, as a tile is by its own (see "Placed sprites" in
// world.ts). Whom a wall stops is its tag's (see tags.ts): water stops walkers, not flyers.
//
// A tile is drawn under the actors, or over them when its tileset marks it "above" (see
// `drawMaps`): a door frame, a roof, that the actors walk under. It is the tile's, not the
// map's: one click on the tileset changes it in every map. Maps have no layers: a cell
// holds one tile, above or not, so a door frame is drawn with what is under it.
//
// The editor loads every tileset and map before the game's code runs.

import type { Rect, Rects } from './collision'
import { drawTile } from './screen'

/** Tilesets are this many tiles wide, and grow only in rows: a tile keeps its column and row. */
export const TILESET_COLUMNS = 8

/**
 * How a tile is turned on a map, 0 to 7: its quarter turns clockwise (0 to 3), plus 4 when
 * it is mirrored left to right first. Those 8 are every way a square can be laid down, so
 * one tile drawn once makes the four corners of a fence, or both sides of a path.
 */
export type Turn = number

/** A tile mirrored left to right (a `Turn`). */
export const MIRRORED = 4

/** A turn given another quarter turn clockwise. */
export function turnRight(turn: Turn): Turn {
  return (turn & MIRRORED) | ((turn + 1) & 3)
}

/** A turn mirrored left to right, as it is seen (or top to bottom: `vertical`). */
export function turnMirrored(turn: Turn, vertical = false): Turn {
  // Mirroring what is seen undoes its quarter turns, then mirrors the tile itself:
  // the tile is mirrored first, then turned. Top to bottom is left to right, half a turn.
  return ((turn ^ MIRRORED) & MIRRORED) | (((vertical ? 2 : 0) - turn) & 3)
}

/** A tile: a cell of a tileset, by its column and row (they stay put when a tileset grows),
 * and how it is turned on the map (0 if left out). */
export interface Tile {
  tileset: string
  col: number
  row: number
  turn?: Turn
}

/**
 * A tile as a map's cells hold it: a number, 0 for an empty cell. It says the tileset (by its
 * place in the map's `tilesets`), how the tile is turned, then the tile's row and column in
 * it. A cell is 4 bytes this way, where an object each took about 50: a large game's maps
 * hold a million cells.
 */
export function tileCode(tileset: number, col: number, row: number, turn: Turn = 0): number {
  return tileset * 0x80000 + turn * 0x10000 + row * TILESET_COLUMNS + col + 1
}

/** The place of a tile's tileset in its map's `tilesets` (code not 0). */
export function codeTileset(code: number): number {
  return (code - 1) >>> 19
}

/** How a tile is turned (code not 0). */
export function codeTurn(code: number): Turn {
  return ((code - 1) >>> 16) & 7
}

/** A tile's place in its tileset, row by row (`row * TILESET_COLUMNS + col`; code not 0). */
export function codeIndex(code: number): number {
  return (code - 1) & 0xffff
}

/** A rectangle inside a tile of `size` pixels, where it goes once the tile is turned. */
export function turnedRect<R extends { x: number; y: number; width: number; height: number }>(r: R, turn: Turn, size: number): R {
  let { x, y, width, height } = r
  if (turn & MIRRORED) x = size - x - width
  for (let i = 0; i < (turn & 3); i++) [x, y, width, height] = [size - y - height, x, height, width]
  return { ...r, x, y, width, height }
}

/**
 * A rectangle relative to a pixel's top left (an origin pixel), where it goes once turned
 * around that pixel: mirrored, the pixel stays where it is, and so it does turned. A placed
 * sprite turns this way, its frame and its box with it.
 */
export function turnedAround<R extends { x: number; y: number; width: number; height: number }>(r: R, turn: Turn): R {
  let { x, y, width, height } = r
  // Around the pixel's middle, (0.5, 0.5): mirrored, x becomes 1 - x; turned clockwise, (x, y)
  // becomes (1 - y, x).
  if (turn & MIRRORED) x = 1 - x - width
  for (let i = 0; i < (turn & 3); i++) [x, y, width, height] = [1 - y - height, x, height, width]
  return { ...r, x, y, width, height }
}

/**
 * An actor placed on a map: its name (its file in actors/), where it starts (its feet), in
 * game pixels from the map's top left corner, and the values set for this one alone (see
 * values.ts). Placed actors move with their map.
 */
export interface Placement {
  actor: string
  /**
   * Its permanent id: 8 characters of lowercase base 36, unique in the whole game, written by
   * the editor when the actor is placed. Links between placed actors and saves use it. A map
   * written by hand may lack it until the editor opens it (see editor/src/map.ts).
   */
  id?: string
  x: number
  y: number
  values: Record<string, unknown>
}

/**
 * A sprite placed on a map: its name (sprites/<name>.png), where its origin is, in game
 * pixels from the map's top left corner, like an actor's feet, and how it is turned around
 * its origin (see `turnedAround`; 0 if left out), as a tile is: a table facing the other way,
 * a fence turned along a wall. It has no code and no values: what it is, its box among it,
 * is drawn on the sprite, and turns with it.
 */
export interface SpritePlacement {
  sprite: string
  x: number
  y: number
  turn?: Turn
}

/** A map as the editor hands it to the engine. Positions and sizes are in cells. */
export interface MapData {
  name: string
  x: number
  y: number
  width: number
  height: number
  /** The tilesets its cells take their tiles from, by their place (see `tileCode`). */
  tilesets: string[]
  /** Its cells, row by row from the top left: a tile's code (`tileCode`), 0 for an empty
   * cell (the background shows). */
  cells: Uint32Array
  /** The actors that start in it, in the order they are created. */
  actors: Placement[]
  /** The sprites placed on it. */
  sprites: SpritePlacement[]
}

/**
 * A box drawn on a tile (tiles/<name>.json): its tag's slot (see tags.ts) and its rectangle,
 * in pixels inside the tile. A tile has one per tag at most; a tile without one is no wall.
 */
export interface TileBox {
  column: number
  row: number
  tag: number
  x: number
  y: number
  width: number
  height: number
}

/** A tile of a tileset, by its column and row. */
export interface TileCell {
  column: number
  row: number
}

export interface TilesetData {
  name: string
  /** Its pixels: whole tiles, `tileSize` wide and high. */
  sheet: CanvasImageSource
  /** The boxes of its tiles (none if left out). */
  boxes?: TileBox[]
  /** Its tiles drawn over the actors (none if left out). */
  above?: TileCell[]
}

export type { Rect }

/** A map's place in the world, in game pixels. */
export interface MapRect {
  readonly name: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** A map as the engine keeps it: with its tiles' pictures and boxes by tileset. */
interface LoadedMap {
  data: MapData
  /** By the place of each tileset in the map's `tilesets`. */
  sheets: (CanvasImageSource | undefined)[]
  /** By tileset, then by tile (`codeIndex`): its boxes, if it has some. */
  solids: ((TileBox[] | undefined)[] | undefined)[]
  /** By tileset: its tiles drawn over the actors, by `codeIndex`. */
  above: (Set<number> | undefined)[]
  /** Does any of its tilesets have tiles drawn over the actors? */
  hasAbove: boolean
}

/**
 * Maps are found by the cell they hold through square chunks of CHUNK cells: each chunk lists
 * the few maps that overlap it. A lookup reads one chunk, however many maps there are.
 */
const CHUNK = 32

let size = 16
let maps: LoadedMap[] = []
let byName = new Map<string, LoadedMap>()
let chunks = new Map<number, LoadedMap[]>()
/** The map found last: the next lookup is usually in it (an actor moves a little). */
let last: LoadedMap | null = null

function chunkKey(cx: number, cy: number) {
  return (cx + 0x100000) * 0x200000 + (cy + 0x100000)
}

/** Called by `loadGame`, before the game's code runs. */
export function setMaps(tileSize: number, tilesets: TilesetData[], list: MapData[]) {
  size = tileSize
  const sheets = new Map(tilesets.map((t) => [t.name, t.sheet]))
  const solids = new Map(
    tilesets.map((t) => {
      const byTile: (TileBox[] | undefined)[] = []
      for (const b of t.boxes ?? []) (byTile[b.row * TILESET_COLUMNS + b.column] ??= []).push(b)
      return [t.name, byTile]
    }),
  )
  const aboves = new Map(tilesets.map((t) => [t.name, new Set((t.above ?? []).map((c) => c.row * TILESET_COLUMNS + c.column))]))
  maps = list.map((data) => {
    const above = data.tilesets.map((t) => aboves.get(t))
    return { data, sheets: data.tilesets.map((t) => sheets.get(t)), solids: data.tilesets.map((t) => solids.get(t)), above, hasAbove: above.some((s) => !!s?.size) }
  })
  byName = new Map(maps.map((m) => [m.data.name, m]))
  chunks = new Map()
  last = null
  for (const m of maps) {
    const d = m.data
    for (let cy = Math.floor(d.y / CHUNK); cy <= Math.floor((d.y + d.height - 1) / CHUNK); cy++) {
      for (let cx = Math.floor(d.x / CHUNK); cx <= Math.floor((d.x + d.width - 1) / CHUNK); cx++) {
        const k = chunkKey(cx, cy)
        const list = chunks.get(k)
        if (list) list.push(m)
        else chunks.set(k, [m])
      }
    }
  }
}

function holds(d: MapData, cx: number, cy: number) {
  return cx >= d.x && cy >= d.y && cx < d.x + d.width && cy < d.y + d.height
}

/** The map holding a cell, if any. */
function mapOfCell(cx: number, cy: number): LoadedMap | null {
  if (last && holds(last.data, cx, cy)) return last
  const list = chunks.get(chunkKey(Math.floor(cx / CHUNK), Math.floor(cy / CHUNK)))
  if (!list) return null
  for (const m of list) {
    if (holds(m.data, cx, cy)) return (last = m)
  }
  return null
}

/**
 * Pushes into `out` the walls (world pixels) of the cells that a rectangle of the world
 * touches, for a box whose tag collides with the tags in `mask` (see tags.ts): the boxes of
 * the tiles there with one of those tags, and every cell outside the maps, whole, whatever
 * the tag. The camera never leaves the maps, so neither does anything that collides: the
 * space between them is a wall. A game with no maps has no walls at all.
 */
export function solidsIn(left: number, top: number, right: number, bottom: number, out: Rects, mask = 0xffffffff) {
  if (!maps.length) return
  const x0 = Math.floor(left / size)
  const y0 = Math.floor(top / size)
  const x1 = Math.ceil(right / size) - 1
  const y1 = Math.ceil(bottom / size) - 1
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const m = mapOfCell(cx, cy)
      if (!m) {
        out.add(cx * size, cy * size, size, size)
        continue
      }
      const d = m.data
      const code = d.cells[(cy - d.y) * d.width + (cx - d.x)]
      const boxes = code ? m.solids[codeTileset(code)]?.[codeIndex(code)] : undefined
      if (!boxes) continue
      for (let b of boxes) {
        if (!(mask & (1 << b.tag))) continue
        if (codeTurn(code)) b = turnedRect(b, codeTurn(code), size)
        out.add(cx * size + b.x, cy * size + b.y, b.width, b.height)
      }
    }
  }
}

/** The map under a world point (game pixels), or null between maps. Maps never overlap. */
export function mapAt(x: number, y: number): MapRect | null {
  const m = mapOfCell(Math.floor(x / size), Math.floor(y / size))
  return m ? rectOf(m.data) : null
}

/**
 * A map's place in the world (game pixels), by its name (its file name, without `.json`):
 * where to put the hero, or the edges to keep it in. Throws if the game has no such map.
 */
export function map(name: string): MapRect {
  const m = maybeMap(name)
  if (!m) throw new Error(`No map named "${name}" in maps/`)
  return m
}

/** A map's place in the world, or null when the game has no such map. */
export function maybeMap(name: string): MapRect | null {
  const m = byName.get(name)
  return m ? rectOf(m.data) : null
}

/**
 * Every actor placed on the maps, in the world (game pixels): map by map, by name, then in
 * each map's order. The same order every time, so updates run in the same order too.
 */
export function placements(): (Placement & { map: string; localX: number; localY: number })[] {
  return mapsByName().flatMap((m) => m.actors.map((t) => ({ ...t, map: m.name, localX: t.x, localY: t.y, x: m.x * size + t.x, y: m.y * size + t.y })))
}

/** Every sprite placed on the maps, in the world (game pixels), map by map, by name. */
export function placedSprites(): (SpritePlacement & { map: string; turn: Turn })[] {
  return mapsByName().flatMap((m) => m.sprites.map((s) => ({ sprite: s.sprite, map: m.name, x: m.x * size + s.x, y: m.y * size + s.y, turn: s.turn ?? 0 })))
}

/** The maps by name: the order what they place is created in, the same every time. */
function mapsByName(): MapData[] {
  return maps.map((m) => m.data).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

function rectOf(m: MapData): MapRect {
  return { name: m.name, x: m.x * size, y: m.y * size, width: m.width * size, height: m.height * size }
}

/**
 * Draws the tiles seen by a camera at (camX, camY) showing `width` × `height` game pixels:
 * those under the actors, or with `above`, those over them (see the top of this file).
 * Only the tiles on screen are drawn, from the tilesets themselves (no picture of the map
 * is kept), so a tileset or a map can change at any time.
 */
export function drawMaps(camX: number, camY: number, width: number, height: number, above = false) {
  const left = Math.floor(camX / size)
  const top = Math.floor(camY / size)
  const right = Math.floor((camX + width) / size)
  const bottom = Math.floor((camY + height) / size)
  for (const m of maps) {
    // Most maps have no tile above: their second pass reads no cell.
    if (above && !m.hasAbove) continue
    const d = m.data
    const x0 = Math.max(left, d.x)
    const y0 = Math.max(top, d.y)
    const x1 = Math.min(right, d.x + d.width - 1)
    const y1 = Math.min(bottom, d.y + d.height - 1)
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const code = d.cells[(cy - d.y) * d.width + (cx - d.x)]
        if (!code) continue
        const t = codeTileset(code)
        const i = codeIndex(code)
        if ((m.above[t]?.has(i) ?? false) !== above) continue
        const sheet = m.sheets[t]
        if (sheet) drawTile(sheet, (i % TILESET_COLUMNS) * size, Math.floor(i / TILESET_COLUMNS) * size, size, cx * size, cy * size, codeTurn(code))
      }
    }
  }
}
