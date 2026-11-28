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
// starts, and what this one does differently (its values).
//
// The editor loads every tileset and map before the game's code runs.

import { drawTile } from './screen'

/** Tilesets are this many tiles wide, and grow only in rows: a tile keeps its column and row. */
export const TILESET_COLUMNS = 8

/** A tile: a cell of a tileset, by its column and row (they stay put when a tileset grows). */
export interface Tile {
  tileset: string
  col: number
  row: number
}

/**
 * A tile as a map's cells hold it: a number, 0 for an empty cell. It says the tileset (by its
 * place in the map's `tilesets`), then the tile's row and column in it. A cell is 4 bytes
 * this way, where an object each took about 50: a large game's maps hold a million cells.
 */
export function tileCode(tileset: number, col: number, row: number): number {
  return tileset * 0x10000 + row * TILESET_COLUMNS + col + 1
}

/** The place of a tile's tileset in its map's `tilesets` (code not 0). */
export function codeTileset(code: number): number {
  return (code - 1) >>> 16
}

/** A tile's place in its tileset, row by row (`row * TILESET_COLUMNS + col`; code not 0). */
export function codeIndex(code: number): number {
  return (code - 1) & 0xffff
}

/**
 * An actor placed on a map: its name (its file in actors/), where it starts (its feet), in
 * game pixels from the map's top left corner, and the values set for this one alone (see
 * values.ts). Placed actors move with their map.
 */
export interface Placement {
  actor: string
  x: number
  y: number
  values: Record<string, unknown>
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
}

/**
 * The solid part of a tile (tiles/<name>.json): one rectangle, in pixels inside the tile.
 * A tile has at most one; a tile without one is not solid.
 */
export interface TileBox {
  column: number
  row: number
  x: number
  y: number
  width: number
  height: number
}

export interface TilesetData {
  name: string
  /** Its pixels: whole tiles, `tileSize` wide and high. */
  sheet: CanvasImageSource
  /** Its solid tiles (none if left out). */
  solid?: TileBox[]
}

/** A rectangle in the world, in game pixels. */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** A map's place in the world, in game pixels. */
export interface MapRect {
  readonly name: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** A map as the engine keeps it: with its tiles' pictures and solid parts by tileset. */
interface LoadedMap {
  data: MapData
  /** By the place of each tileset in the map's `tilesets`. */
  sheets: (CanvasImageSource | undefined)[]
  /** By tileset, then by tile (`codeIndex`): its solid part, if it has one. */
  solids: ((TileBox | undefined)[] | undefined)[]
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
      const byTile: (TileBox | undefined)[] = []
      for (const b of t.solid ?? []) byTile[b.row * TILESET_COLUMNS + b.column] = b
      return [t.name, byTile]
    }),
  )
  maps = list.map((data) => ({ data, sheets: data.tilesets.map((t) => sheets.get(t)), solids: data.tilesets.map((t) => solids.get(t)) }))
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
 * Pushes into `out` the solid rectangles (world pixels) of the cells that a rectangle of
 * the world touches: the solid part of each tile there, and every cell outside the maps,
 * whole. The camera never leaves the maps, so neither does anything that collides: the
 * space between them is a wall. A game with no maps has no walls at all.
 */
export function solidsIn(left: number, top: number, right: number, bottom: number, out: Rect[]) {
  if (!maps.length) return
  const x0 = Math.floor(left / size)
  const y0 = Math.floor(top / size)
  const x1 = Math.ceil(right / size) - 1
  const y1 = Math.ceil(bottom / size) - 1
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const m = mapOfCell(cx, cy)
      if (!m) {
        out.push({ x: cx * size, y: cy * size, width: size, height: size })
        continue
      }
      const d = m.data
      const code = d.cells[(cy - d.y) * d.width + (cx - d.x)]
      const b = code ? m.solids[codeTileset(code)]?.[codeIndex(code)] : undefined
      if (b) out.push({ x: cx * size + b.x, y: cy * size + b.y, width: b.width, height: b.height })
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
  const m = byName.get(name)
  if (!m) throw new Error(`No map named "${name}" in maps/`)
  return rectOf(m.data)
}

/**
 * Every actor placed on the maps, in the world (game pixels): map by map, by name, then in
 * each map's order. The same order every time, so updates run in the same order too.
 */
export function placements(): (Placement & { map: string })[] {
  return maps
    .map((m) => m.data)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .flatMap((m) => m.actors.map((t) => ({ ...t, map: m.name, x: m.x * size + t.x, y: m.y * size + t.y })))
}

function rectOf(m: MapData): MapRect {
  return { name: m.name, x: m.x * size, y: m.y * size, width: m.width * size, height: m.height * size }
}

/**
 * Draws the tiles seen by a camera at (camX, camY) showing `width` × `height` game pixels.
 * Only the tiles on screen are drawn, from the tilesets themselves (no picture of the map
 * is kept), so a tileset or a map can change at any time.
 */
export function drawMaps(camX: number, camY: number, width: number, height: number) {
  const left = Math.floor(camX / size)
  const top = Math.floor(camY / size)
  const right = Math.floor((camX + width) / size)
  const bottom = Math.floor((camY + height) / size)
  for (const m of maps) {
    const d = m.data
    const x0 = Math.max(left, d.x)
    const y0 = Math.max(top, d.y)
    const x1 = Math.min(right, d.x + d.width - 1)
    const y1 = Math.min(bottom, d.y + d.height - 1)
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const code = d.cells[(cy - d.y) * d.width + (cx - d.x)]
        if (!code) continue
        const sheet = m.sheets[codeTileset(code)]
        const i = codeIndex(code)
        if (sheet) drawTile(sheet, (i % TILESET_COLUMNS) * size, Math.floor(i / TILESET_COLUMNS) * size, size, cx * size, cy * size)
      }
    }
  }
}
