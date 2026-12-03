// A map = maps/<name>.json: its place in the world, its size, and its cells, all in cells.
//
//   {
//     "version": 1,
//     "x": 0, "y": 0, "width": 24, "height": 14,
//     "tilesets": ["outdoor", "house"],
//     "cells": [
//       [0, 3, 1], [0, 3, 1], null, …,      one line per row of the map
//       …
//     ],
//     "actors": [
//       { "actor": "villager", "id": "k3f9a2x1", "x": 40, "y": 96 },  one line per actor
//       { "actor": "villager", "id": "p0q7m2c9", "x": 72, "y": 96, "lines": ["Nice weather."] },
//       …
//     ],
//     "sprites": [
//       { "sprite": "bookshelf", "x": 72, "y": 48 },  one line per sprite
//       { "sprite": "bench", "x": 40, "y": 96, "turn": 4 },
//       …
//     ]
//   }
//
// A cell is [tileset, column, row]: the tileset by its place in "tilesets", then the tile
// by its column and row in that tileset, and a 4th number when the tile is turned (see
// `Turn` in runtime/maps.ts; left out when it is not). null is an empty cell. "tilesets" lists only the
// tilesets the map uses. In memory, a cell is a number (see `tileCode` in runtime/maps.ts),
// and a map's `tilesets` may list more than it uses: the file is written with only those.
//
// An actor is its name (actors/<name>.ts), its permanent id, where its feet are, in game
// pixels from the map's top left corner (actors move with their map), and the values set for
// this one alone: every other field is one its header declares (see runtime/values.ts). They
// are checked against the actor's code when the game starts, not here: the editor reads maps
// even when the code does not build. A map without actors has no "actors".
//
// The id is 8 characters of lowercase base 36, random, unique in the whole game: links
// between placed actors and saves rely on it. The editor gives one to every actor it places,
// pastes as a copy or duplicates, and keeps it when an actor moves (dragged, nudged, cut and
// pasted, into another map) or its map moves. A map read without ids gets them, and is saved.
//
// A sprite placed on the map is its name (sprites/<name>.png), where its origin is, in game
// pixels from the map's top left corner, like an actor's feet, and how it is turned around
// it when it is (the same numbers as a tile's, see `turnedAround` in runtime/maps.ts): a
// table, a tree, with no code (see "Placed sprites" in runtime/world.ts). A map without any
// has no "sprites".

import { TILESET_COLUMNS, codeIndex, codeTileset, codeTurn, tileCode, type MapData, type Placement, type SpritePlacement, type Tile } from '../../runtime/maps'
import { inlineJson } from './actors'

export type { Placement, SpritePlacement, Tile }
export type GameMap = MapData

export function newMap(name: string, x: number, y: number, width: number, height: number): GameMap {
  return { name, x, y, width, height, tilesets: [], cells: new Uint32Array(width * height), actors: [], sprites: [] }
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/** The most rows a tileset's tiles can be found on (see `tileCode`). */
const MAX_ROWS = 0x10000 / TILESET_COLUMNS

/** Reads a map file, tolerating what it can: a broken cell is an empty one. */
export function parseMap(name: string, text: string): GameMap {
  const raw = JSON.parse(text) as Record<string, unknown>
  const size = (v: unknown) => (isInt(v) && v > 0 ? v : 1)
  const map = newMap(name, isInt(raw.x) ? raw.x : 0, isInt(raw.y) ? raw.y : 0, size(raw.width), size(raw.height))
  map.tilesets = Array.isArray(raw.tilesets) ? raw.tilesets.map(String) : []
  const cells = Array.isArray(raw.cells) ? raw.cells : []
  const n = Math.min(cells.length, map.cells.length)
  for (let i = 0; i < n; i++) {
    const c = cells[i] as unknown
    if (!Array.isArray(c) || (c.length !== 3 && c.length !== 4)) continue
    const [t, col, row, turn = 0] = c as unknown[]
    if (!isInt(t) || !isInt(col) || !isInt(row) || t < 0 || t >= map.tilesets.length || col < 0 || col >= TILESET_COLUMNS || row < 0 || row >= MAX_ROWS) continue
    if (!isInt(turn) || turn < 0 || turn > 7) continue
    map.cells[i] = tileCode(t, col, row, turn)
  }
  // A broken actor is left out; one outside the map too (it could never be selected).
  const actors = Array.isArray(raw.actors) ? raw.actors : []
  for (const t of actors as Record<string, unknown>[]) {
    if (!t || typeof t.actor !== 'string' || !t.actor || typeof t.x !== 'number' || typeof t.y !== 'number') continue
    if (!insideMap(map, t.x, t.y)) continue
    const { actor, id, x, y, ...values } = t
    map.actors.push(typeof id === 'string' && id ? { actor, id, x, y, values } : { actor, x, y, values })
  }
  const sprites = Array.isArray(raw.sprites) ? raw.sprites : []
  for (const s of sprites as Record<string, unknown>[]) {
    if (!s || typeof s.sprite !== 'string' || !s.sprite || typeof s.x !== 'number' || typeof s.y !== 'number') continue
    if (!holdsSprite(map, s.x, s.y)) continue
    const placed: SpritePlacement = { sprite: s.sprite, x: s.x, y: s.y }
    // A turn that is no turn is left out, as in the file.
    if (isInt(s.turn) && s.turn > 0 && s.turn <= 7) placed.turn = s.turn
    map.sprites.push(placed)
  }
  return map
}

/**
 * Is an actor at (x, y), in pixels from the map's top left, in the map? Its feet stand on
 * the pixel just above y: an actor at the bottom edge stands on the map's last row.
 */
export function insideMap(map: GameMap, x: number, y: number, tileSize = 0) {
  const w = tileSize ? map.width * tileSize : Infinity
  const h = tileSize ? map.height * tileSize : Infinity
  return x >= 0 && y > 0 && x < w && y <= h
}

/**
 * Is a sprite placed at (x, y), in pixels from the map's top left, in the map? Its origin is
 * a pixel of its art, which lands on (x, y): the map holds that pixel. A sprite's origin is
 * its top left unless set, so a rug at the map's top left corner is at (0, 0).
 */
export function holdsSprite(map: GameMap, x: number, y: number, tileSize = 0) {
  const w = tileSize ? map.width * tileSize : Infinity
  const h = tileSize ? map.height * tileSize : Infinity
  return x >= 0 && y >= 0 && x < w && y < h
}

/** Readable JSON, one line per row, for clean Git diffs. */
export function serializeMap(map: GameMap): string {
  const tilesets = tilesetsOf(map)
  // The place of each of the map's tilesets in the file's list.
  const index = map.tilesets.map((t) => tilesets.indexOf(t))
  const cell = (code: number) => {
    if (!code) return 'null'
    const i = codeIndex(code)
    const turn = codeTurn(code)
    return `[${index[codeTileset(code)]}, ${i % TILESET_COLUMNS}, ${Math.floor(i / TILESET_COLUMNS)}${turn ? `, ${turn}` : ''}]`
  }
  const rows: string[] = []
  for (let y = 0; y < map.height; y++) {
    const row: string[] = []
    for (let x = 0; x < map.width; x++) row.push(cell(map.cells[y * map.width + x]))
    rows.push(`    ${row.join(', ')}`)
  }
  // Each list after the cells only when it holds something, separated by commas.
  const lists = [
    ['cells', rows],
    ['actors', map.actors.map(serializePlacement)],
    ['sprites', map.sprites.map(serializeSprite)],
  ] as const
  const body = lists.filter(([name, items]) => name === 'cells' || items.length).map(([name, items]) => `  "${name}": [\n${items.join(',\n')}\n  ]`)
  return [
    '{',
    '  "version": 1,',
    `  "x": ${map.x}, "y": ${map.y}, "width": ${map.width}, "height": ${map.height},`,
    `  "tilesets": ${JSON.stringify(tilesets)},`,
    body.join(',\n'),
    '}',
    '',
  ].join('\n')
}

/** One placed sprite, on one line: its name, where its origin is, and its turn when it has one. */
function serializeSprite(s: SpritePlacement) {
  return `    { "sprite": ${JSON.stringify(s.sprite)}, "x": ${s.x}, "y": ${s.y}${s.turn ? `, "turn": ${s.turn}` : ''} }`
}

/** One placed actor, on one line: its name, its id, its feet, then its own values by name. */
function serializePlacement(t: Placement) {
  const values = Object.keys(t.values).sort().map((k) => `, ${JSON.stringify(k)}: ${inlineJson(t.values[k])}`)
  const id = t.id ? `, "id": ${JSON.stringify(t.id)}` : ''
  return `    { "actor": ${JSON.stringify(t.actor)}${id}, "x": ${t.x}, "y": ${t.y}${values.join('')} }`
}

/** A placed actor's copy, sharing nothing with it: the same actor, its id too (see `newActorId` for a copy that is another actor). */
export function clonePlacement(t: Placement): Placement {
  // Most placed actors set no value of their own: undo copies every actor of a map changed,
  // and structuredClone of an empty object was most of a nudge of 15,000 actors.
  const values = hasKeys(t.values) ? structuredClone(t.values) : {}
  return t.id ? { actor: t.actor, id: t.id, x: t.x, y: t.y, values } : { actor: t.actor, x: t.x, y: t.y, values }
}

function hasKeys(o: object) {
  for (const _ in o) return true
  return false
}

/** The tilesets a map uses, sorted. */
export function tilesetsOf(map: GameMap): string[] {
  const used = new Set<number>()
  for (const code of map.cells) if (code) used.add(codeTileset(code))
  return [...new Set([...used].map((t) => map.tilesets[t]))].sort()
}

export function cloneMap(map: GameMap): GameMap {
  return { ...map, tilesets: [...map.tilesets], cells: map.cells.slice(), actors: map.actors.map(clonePlacement), sprites: map.sprites.map((s) => ({ ...s })) }
}

/** The tile of a cell's code, or null for an empty one. */
export function tileOf(map: GameMap, code: number): Tile | null {
  if (!code) return null
  const i = codeIndex(code)
  const tile: Tile = { tileset: map.tilesets[codeTileset(code)], col: i % TILESET_COLUMNS, row: Math.floor(i / TILESET_COLUMNS) }
  const turn = codeTurn(code)
  if (turn) tile.turn = turn
  return tile
}

/** The cell at a world cell, or undefined outside the map. */
export function cellAt(map: GameMap, cx: number, cy: number): Tile | null | undefined {
  const x = cx - map.x
  const y = cy - map.y
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return undefined
  return tileOf(map, map.cells[y * map.width + x])
}

/** A tile's code in this map, its tileset added to the map's list if it is not there yet. */
export function codeOf(map: GameMap, tile: Tile | null): number {
  if (!tile) return 0
  let t = map.tilesets.indexOf(tile.tileset)
  if (t < 0) t = map.tilesets.push(tile.tileset) - 1
  return tileCode(t, tile.col, tile.row, tile.turn)
}

/** Sets the cell at a world cell; false if it is outside the map or unchanged. */
export function setCell(map: GameMap, cx: number, cy: number, tile: Tile | null): boolean {
  const x = cx - map.x
  const y = cy - map.y
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false
  const code = codeOf(map, tile)
  const i = y * map.width + x
  if (map.cells[i] === code) return false
  map.cells[i] = code
  return true
}

/** Do two maps hold the same tiles, even with their tilesets listed in another order? */
export function sameCells(a: GameMap, b: GameMap): boolean {
  if (a.cells.length !== b.cells.length) return false
  const sameList = a.tilesets.length === b.tilesets.length && a.tilesets.every((t, i) => t === b.tilesets[i])
  for (let i = 0; i < a.cells.length; i++) {
    const p = a.cells[i]
    const q = b.cells[i]
    if (p === q && (sameList || !p)) continue
    if (!p || !q || codeIndex(p) !== codeIndex(q) || codeTurn(p) !== codeTurn(q) || a.tilesets[codeTileset(p)] !== b.tilesets[codeTileset(q)]) return false
  }
  return true
}

/**
 * The map moved to a new place and size in the world (in cells): its tiles, actors and
 * sprites stay where they are in the world, cells are added or dropped at the edges, and
 * the actors and sprites left outside are dropped.
 */
export function reframe(map: GameMap, x: number, y: number, width: number, height: number, tileSize: number): GameMap {
  const out = newMap(map.name, x, y, width, height)
  out.tilesets = [...map.tilesets]
  for (let cy = Math.max(y, map.y); cy < Math.min(y + height, map.y + map.height); cy++) {
    for (let cx = Math.max(x, map.x); cx < Math.min(x + width, map.x + map.width); cx++) {
      out.cells[(cy - y) * width + (cx - x)] = map.cells[(cy - map.y) * map.width + (cx - map.x)]
    }
  }
  const dx = (map.x - x) * tileSize
  const dy = (map.y - y) * tileSize
  for (const t of map.actors) {
    const moved = { ...clonePlacement(t), x: t.x + dx, y: t.y + dy }
    if (insideMap(out, moved.x, moved.y, tileSize)) out.actors.push(moved)
  }
  for (const s of map.sprites) {
    const moved = { ...s, x: s.x + dx, y: s.y + dy }
    if (holdsSprite(out, moved.x, moved.y, tileSize)) out.sprites.push(moved)
  }
  return out
}

/** Renames a tileset in a map's cells. Returns whether the map changed (a cell uses it). */
export function renameTileset(map: GameMap, from: string, to: string): boolean {
  const t = map.tilesets.indexOf(from)
  if (t < 0) return false
  map.tilesets[t] = to
  for (const code of map.cells) if (code && codeTileset(code) === t) return true
  return false
}

/** Renames a placed sprite in a map. Returns whether the map changed (it places one). */
export function renameSprite(map: GameMap, from: string, to: string): boolean {
  let changed = false
  for (const s of map.sprites) {
    if (s.sprite !== from) continue
    s.sprite = to
    changed = true
  }
  return changed
}

/** Renames an actor in a map: every one placed there (an actor file renamed). Returns whether any was. */
export function renameActor(map: GameMap, from: string, to: string): boolean {
  let changed = false
  for (const t of map.actors) {
    if (t.actor !== from) continue
    t.actor = to
    changed = true
  }
  return changed
}

/** A new id for a placed actor: 8 characters of lowercase base 36, not in `taken`. */
export function newActorId(taken: (id: string) => boolean): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(8))
    // 36 × 7 = 252: bytes from 252 up are drawn again, so each character is as likely.
    let id = ''
    for (const b of bytes) {
      if (b >= 252) break
      id += (b % 36).toString(36)
    }
    if (id.length === 8 && !taken(id)) return id
  }
}

/**
 * Gives an id to every placed actor that has none (a map written by hand, or before ids), and a
 * new one to the second of two with the same id. Returns the names of the maps changed, to save.
 */
export function repairIds(maps: Iterable<GameMap>): string[] {
  const list = [...maps].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const seen = new Set<string>()
  const changed: string[] = []
  const missing: Placement[] = []
  for (const m of list) {
    for (const t of m.actors) {
      if (t.id && !seen.has(t.id)) seen.add(t.id)
      else {
        missing.push(t)
        if (!changed.includes(m.name)) changed.push(m.name)
      }
    }
  }
  for (const t of missing) {
    t.id = newActorId((id) => seen.has(id))
    seen.add(t.id)
  }
  return changed
}
