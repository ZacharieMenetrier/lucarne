// A map = maps/<name>.json: its place in the world, its size, and its cells, all in cells.
//
//   {
//     "version": 1,
//     "x": 0, "y": 0, "width": 24, "height": 14,
//     "tilesets": ["outdoor", "house"],
//     "frozen": true,                                    only when its actors start frozen
//     "cells": [
//       [0, 3, 1], [[0, 3, 1], [1, 0, 4]], null, …,      one line per row of the map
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
// A tile is [tileset, column, row]: the tileset by its place in "tilesets", then the tile
// by its column and row in that tileset, and a 4th number when the tile is turned (see
// `Turn` in runtime/tilecodes.ts; left out when it is not). An animation of a tileset is
// [tileset, "name"], and its turn after when it has one. An autotile tileset's autotile is
// [tileset] alone: its pieces are worked out as it is drawn (see runtime/autotiles.ts). A cell is its tile, a list of its
// tiles when it holds more than one (one per layer: grass, a flower over it), or null when
// it is empty. Each tile is drawn on the layer its tileset gives it (see runtime/layers.ts).
// "tilesets" lists only the tilesets the map uses. In memory, a tile is a number (see
// `tileCode` in runtime/tilecodes.ts), a cell's tiles are on the map's planes, and a map's
// `tilesets` may list more than it uses: the file is written with only those.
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
// "frozen" is the map's Frozen switch: the actors it places start frozen (`MapRect.frozen` in
// runtime/maps.ts), a room asleep or a pattern for `addMap`. Left out when off.
//
// A sprite placed on the map is its name (sprites/<name>.png), where its origin is, in game
// pixels from the map's top left corner, like an actor's feet, and how it is turned around
// it when it is (the same numbers as a tile's, see `turnedAround` in runtime/tilecodes.ts): a
// table, a tree, with no code (see "Placed sprites" in runtime/world.ts). A map without any
// has no "sprites".

import { type MapData, type Placement, type SpritePlacement } from '../../runtime/maps'
import { ANIMATION, AUTO, TILESET_COLUMNS, animationCode, autoCode, codeAnimation, codeIndex, codeTileset, codeTurn, indexColumn, indexRow, tileCode, type Tile } from '../../runtime/tilecodes'
import { inlineJson } from './actors'
import type { Point } from './bitmap'

export type { Placement, SpritePlacement, Tile }
export type GameMap = MapData

export function newMap(name: string, x: number, y: number, width: number, height: number): GameMap {
  return { name, x, y, width, height, tilesets: [], planes: [new Uint32Array(width * height)], actors: [], sprites: [] }
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/** The most rows a tileset's tiles can be found on: past them, a tile's code says an animation (see `tileCode`). */
const MAX_ROWS = Math.floor(ANIMATION / TILESET_COLUMNS)

/** Reads a map file, tolerating what it can: a broken cell is an empty one. */
export function parseMap(name: string, text: string): GameMap {
  const raw = JSON.parse(text) as Record<string, unknown>
  const size = (v: unknown) => (isInt(v) && v > 0 ? v : 1)
  const map = newMap(name, isInt(raw.x) ? raw.x : 0, isInt(raw.y) ? raw.y : 0, size(raw.width), size(raw.height))
  map.tilesets = Array.isArray(raw.tilesets) ? raw.tilesets.map(String) : []
  if (raw.frozen === true) map.frozen = true
  const cells = Array.isArray(raw.cells) ? raw.cells : []
  const n = Math.min(cells.length, map.width * map.height)
  const animations: string[] = []
  const read = (c: unknown): number => {
    if (Array.isArray(c) && c.length === 1) return isInt(c[0]) && c[0] >= 0 && c[0] < map.tilesets.length ? autoCode(c[0]) : 0
    if (Array.isArray(c) && typeof c[1] === 'string' && (c.length === 2 || c.length === 3)) {
      const [t, name, turn = 0] = c as unknown[]
      if (!isInt(t) || t < 0 || t >= map.tilesets.length || !isInt(turn) || turn < 0 || turn > 7 || !name) return 0
      let k = animations.indexOf(name as string)
      if (k < 0) k = animations.push(name as string) - 1
      return animationCode(t, k, turn)
    }
    if (!Array.isArray(c) || (c.length !== 3 && c.length !== 4)) return 0
    const [t, col, row, turn = 0] = c as unknown[]
    // A column at or over the packing stride would land on another row: left out, an empty cell.
    if (!isInt(t) || !isInt(col) || !isInt(row) || t < 0 || t >= map.tilesets.length || col < 0 || col >= TILESET_COLUMNS || row < 0 || row >= MAX_ROWS) return 0
    if (!isInt(turn) || turn < 0 || turn > 7) return 0
    return tileCode(t, col, row, turn)
  }
  for (let i = 0; i < n; i++) {
    const c = cells[i] as unknown
    // A list of tiles (its first item a tile itself), or one tile.
    const list = Array.isArray(c) && Array.isArray(c[0]) ? c : [c]
    let plane = 0
    for (const item of list) {
      const code = read(item)
      if (!code) continue
      putCode(map, plane++, i, code)
    }
  }
  if (animations.length) map.animations = animations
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
  const tile = (code: number) => {
    const i = codeIndex(code)
    const turn = codeTurn(code)
    const k = codeAnimation(code)
    if (i === AUTO) return `[${index[codeTileset(code)]}]`
    if (k >= 0) return `[${index[codeTileset(code)]}, ${JSON.stringify(map.animations![k])}${turn ? `, ${turn}` : ''}]`
    return `[${index[codeTileset(code)]}, ${indexColumn(i)}, ${indexRow(i)}${turn ? `, ${turn}` : ''}]`
  }
  const cell = (i: number) => {
    const codes = codesAt(map, i)
    return !codes.length ? 'null' : codes.length === 1 ? tile(codes[0]) : `[${codes.map(tile).join(', ')}]`
  }
  const rows: string[] = []
  for (let y = 0; y < map.height; y++) {
    const row: string[] = []
    for (let x = 0; x < map.width; x++) row.push(cell(y * map.width + x))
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
    ...(map.frozen ? ['  "frozen": true,'] : []),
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
  for (const plane of map.planes) for (const code of plane) if (code) used.add(codeTileset(code))
  return [...new Set([...used].map((t) => map.tilesets[t]))].sort()
}

export function cloneMap(map: GameMap): GameMap {
  return { ...map, tilesets: [...map.tilesets], ...(map.animations && { animations: [...map.animations] }), planes: map.planes.map((p) => p.slice()), actors: map.actors.map(clonePlacement), sprites: map.sprites.map((s) => ({ ...s })) }
}

/** The codes of a cell's tiles (its place, row by row), in the order of the planes. */
export function codesAt(map: GameMap, i: number): number[] {
  const out: number[] = []
  for (const plane of map.planes) if (plane[i]) out.push(plane[i])
  return out
}

/** Puts a tile's code on a plane of a cell, adding planes up to it. */
function putCode(map: GameMap, plane: number, i: number, code: number) {
  while (map.planes.length <= plane) map.planes.push(new Uint32Array(map.width * map.height))
  map.planes[plane][i] = code
}

/** Drops the planes after the first that hold no tile: a map's cells take the room they need. */
function dropEmptyPlanes(map: GameMap) {
  while (map.planes.length > 1 && map.planes[map.planes.length - 1].every((c) => !c)) map.planes.pop()
}

/** The tile of a cell's code, or null for an empty one. */
export function tileOf(map: GameMap, code: number): Tile | null {
  if (!code) return null
  const i = codeIndex(code)
  const k = codeAnimation(code)
  if (i === AUTO) return { tileset: map.tilesets[codeTileset(code)], col: 0, row: 0, auto: true }
  const tile: Tile = k >= 0
    ? { tileset: map.tilesets[codeTileset(code)], col: 0, row: 0, anim: map.animations?.[k] ?? '' }
    : { tileset: map.tilesets[codeTileset(code)], col: indexColumn(i), row: indexRow(i) }
  const turn = codeTurn(code)
  if (turn) tile.turn = turn
  return tile
}

/** The tiles of a cell at a world cell, in no order (an empty list for none), or undefined outside the map. */
export function tilesAt(map: GameMap, cx: number, cy: number): Tile[] | undefined {
  const x = cx - map.x
  const y = cy - map.y
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return undefined
  return codesAt(map, y * map.width + x).map((code) => tileOf(map, code)!)
}

/** A tile's code in this map, its tileset added to the map's list if it is not there yet. */
export function codeOf(map: GameMap, tile: Tile | null): number {
  if (!tile) return 0
  let t = map.tilesets.indexOf(tile.tileset)
  if (t < 0) t = map.tilesets.push(tile.tileset) - 1
  if (tile.auto) return autoCode(t)
  if (tile.anim !== undefined) {
    const list = (map.animations ??= [])
    let k = list.indexOf(tile.anim)
    if (k < 0) k = list.push(tile.anim) - 1
    return animationCode(t, k, tile.turn)
  }
  return tileCode(t, tile.col, tile.row, tile.turn)
}

/** Where a tile is drawn: its layer's place from the bottom (see runtime/layers.ts), as its tileset says now. */
export type LayerOf = (tile: Tile) => number

/**
 * Paints a tile at a world cell: it replaces the tiles of its layer there, and leaves the
 * others (a flower painted over grass keeps the grass). False if the cell is outside the map
 * or unchanged.
 */
export function paintCell(map: GameMap, cx: number, cy: number, tile: Tile, layerOf: LayerOf): boolean {
  const changed = putTile(map, cx, cy, tile, layerOf)
  if (changed) dropEmptyPlanes(map)
  return changed
}

/** Paints a stamp or an area with one pass to drop any planes it emptied. */
export function paintCells(map: GameMap, tiles: Iterable<readonly [Point, Tile]>, layerOf: LayerOf) {
  let changed = false
  for (const [cell, tile] of tiles) {
    if (putTile(map, cell.x, cell.y, tile, layerOf)) changed = true
  }
  if (changed) dropEmptyPlanes(map)
}

function putTile(map: GameMap, cx: number, cy: number, tile: Tile, layerOf: LayerOf): boolean {
  const x = cx - map.x
  const y = cy - map.y
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false
  const i = y * map.width + x
  const code = codeOf(map, tile)
  const layer = layerOf(tile)
  const codes = codesAt(map, i)
  const kept = codes.filter((c) => layerOf(tileOf(map, c)!) !== layer)
  // Already there, alone on its layer: nothing changes.
  if (kept.length === codes.length - 1 && codes.includes(code)) return false
  writeCell(map, i, [...kept, code])
  return true
}

/**
 * Erases at a world cell the tiles of one layer (its place from the bottom), or all of them
 * (null): what the eraser does, on the layer chosen in its bar. False if the cell is outside
 * the map or had none.
 */
export function eraseCell(map: GameMap, cx: number, cy: number, layer: number | null, layerOf: LayerOf): boolean {
  const x = cx - map.x
  const y = cy - map.y
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false
  const i = y * map.width + x
  const codes = codesAt(map, i)
  const kept = layer === null ? [] : codes.filter((c) => layerOf(tileOf(map, c)!) !== layer)
  if (kept.length === codes.length) return false
  writeCell(map, i, kept)
  dropEmptyPlanes(map)
  return true
}

/** Sets a cell's tiles. The caller drops any empty planes once its edit is done. */
function writeCell(map: GameMap, i: number, codes: number[]) {
  for (let p = 0; p < map.planes.length; p++) map.planes[p][i] = 0
  codes.forEach((code, p) => putCode(map, p, i, code))
}

/** Do two maps hold the same tiles, even with their tilesets listed in another order, or a cell's tiles on other planes? */
export function sameCells(a: GameMap, b: GameMap): boolean {
  if (a.width * a.height !== b.width * b.height) return false
  const key = (m: GameMap, code: number) => {
    const k = codeAnimation(code)
    return `${m.tilesets[codeTileset(code)]}:${k >= 0 ? `"${m.animations?.[k]}` : codeIndex(code)}:${codeTurn(code)}`
  }
  for (let i = 0; i < a.width * a.height; i++) {
    const p = codesAt(a, i)
    const q = codesAt(b, i)
    if (p.length !== q.length) return false
    if (p.length === 1 && p[0] === q[0] && a.tilesets[codeTileset(p[0])] === b.tilesets[codeTileset(q[0])] && codeIndex(p[0]) < ANIMATION) continue
    const ps = p.map((c) => key(a, c)).sort()
    const qs = q.map((c) => key(b, c)).sort()
    if (ps.some((k, j) => k !== qs[j])) return false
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
  if (map.animations) out.animations = [...map.animations]
  out.planes = map.planes.map(() => new Uint32Array(width * height))
  for (let cy = Math.max(y, map.y); cy < Math.min(y + height, map.y + map.height); cy++) {
    for (let cx = Math.max(x, map.x); cx < Math.min(x + width, map.x + map.width); cx++) {
      const from = (cy - map.y) * map.width + (cx - map.x)
      map.planes.forEach((plane, p) => (out.planes[p][(cy - y) * width + (cx - x)] = plane[from]))
    }
  }
  dropEmptyPlanes(out)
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
  for (const plane of map.planes) for (const code of plane) if (code && codeTileset(code) === t) return true
  return false
}

/** Renames an animation of a tileset in a map's cells. Returns whether the map changed (a cell holds it). */
export function renameAnimation(map: GameMap, tileset: string, from: string, to: string): boolean {
  const t = map.tilesets.indexOf(tileset)
  const k = map.animations?.indexOf(from) ?? -1
  if (t < 0 || k < 0) return false
  let changed = false
  for (const plane of map.planes) {
    plane.forEach((code, i) => {
      if (!code || codeTileset(code) !== t || codeAnimation(code) !== k) return
      plane[i] = codeOf(map, { tileset, col: 0, row: 0, anim: to, turn: codeTurn(code) })
      changed = true
    })
  }
  return changed
}

/** Does a map hold an animation of a tileset? */
export function holdsAnimation(map: GameMap, tileset: string, name: string): boolean {
  const t = map.tilesets.indexOf(tileset)
  const k = map.animations?.indexOf(name) ?? -1
  if (t < 0 || k < 0) return false
  return map.planes.some((plane) => plane.some((code) => code !== 0 && codeTileset(code) === t && codeAnimation(code) === k))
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
