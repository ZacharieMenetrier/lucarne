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
// A tile is drawn on its layer (see layers.ts), which its tileset gives it: the same in every
// map, so one click on the tileset moves it in all of them. A cell holds one tile per layer:
// grass on one, a flower over it on another, a roof above the actors. Painting a tile replaces
// the one of its layer in that cell and leaves the others (the editor's `paintCell`).
//
// A tileset may have animations: a torch, water. Each is its own thing, named, made of any of
// the tileset's tiles in any order, played at its own speed; its tiles stay tiles, placed one
// by one too. A cell holding an animation shows the frame its speed says now, on the game's
// clock, every cell of it in step. It is its first frame in everything but looks: its layer,
// its walls (walls never move: something whose wall changes is an actor).
//
// A map keeps its cells in planes, each a tile per cell: a cell's tiles are on the planes, in
// no particular order, and each is drawn on its tile's layer as the tileset says now. So a
// tile moved to another layer on its tileset never breaks a map: at worst, a cell holds two
// tiles of one layer, both drawn, until one is painted over.
//
// The editor loads every tileset and map before the game's code runs.
//
// The game may change tiles while it plays (tiles.ts; see "Changing cells" below), add a map
// of the files to the world again (`addMap` in world.ts) and remove any map. A map added is
// the map as it is drawn, whatever the game changed in the map of the same file, in another
// place, named after its file and its number (`dungeon#2`, the second added from
// maps/dungeon.json since the game started), so it is a map of its own to `mapAt`,
// `actor.map` and `camera.map`. It sits on a row right of every map of the files, one cell
// apart, at the first free place along it: a map added then removed leaves its place to the
// next. A map's Frozen (set in the editor, `MapRect.frozen`) freezes the actors it placed;
// a map added starts with its actors running. Changes, maps added and removals live in the
// running game only: a restart (`setMaps`) has none, and the files never see them.
//
// A guest online runs no game code: it draws the maps from its own files, told by each picture
// which maps there are (`worldText`) and the changed cells its camera sees (`editedCells`).

import type { Rect, Rects } from './collision'
import { AUTOTILE_SIZE, eachDualPart, fullPiece, linesMask, linesPiece, type AutotileFormat } from './autotiles'
import { artLayer } from './layers'
import { checkWorld } from './phase'
import { drawTile, drawTilePart } from './paint'

/** Tilesets are this many tiles wide, and grow only in rows: a tile keeps its column and row. */
export const TILESET_COLUMNS = 8

/**
 * How a tile is turned on a map, 0 to 7: its quarter turns clockwise (0 to 3), plus 4 when
 * it is mirrored left to right first. Those 8 are every way a square can be laid down, so
 * one tile drawn once makes the four corners of a fence, or both sides of a path.
 */
export type Turn = number

/**
 * Where a tile's place in its tileset (`codeIndex`) holds an animation instead: from here up,
 * the place is the animation's in its map's `animations` (see `animationCode`). A tileset of
 * 512 pixels has 4096 tiles at most (4-pixel tiles), far under it.
 */
export const ANIMATION = 0x8000

/** Where a tile's place in its tileset says the cell holds its tileset's autotile (see autotiles.ts). */
export const AUTO = 0xffff

/** A cell's code for an autotile: its tileset, by its place in the map's `tilesets`. Autotiles never turn. */
export function autoCode(tileset: number): number {
  return tileset * 0x80000 + AUTO + 1
}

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
  /** An animation of the tileset instead, by its name (`col` and `row` are then 0). */
  anim?: string
  /** The tileset's autotile instead (see autotiles.ts; `col` and `row` are then 0). */
  auto?: true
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

/** A cell's code for an animation: its tileset (by its place in the map's `tilesets`), the animation by its place in the map's `animations`, how it is turned. */
export function animationCode(tileset: number, animation: number, turn: Turn = 0): number {
  return tileset * 0x80000 + turn * 0x10000 + ANIMATION + animation + 1
}

/** The place of an animation in its map's `animations`, or -1 for a tile (code not 0). */
export function codeAnimation(code: number): number {
  const i = codeIndex(code)
  return i >= ANIMATION && i !== AUTO ? i - ANIMATION : -1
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
  /** The names of the animations its cells hold, by their place (see `animationCode`); each
   * cell says its tileset. None if left out. */
  animations?: string[]
  /** Its cells, in planes (at least one): each holds a tile's code (`tileCode`) per cell, row by
   * row from the top left, 0 for none. Where no plane holds a tile, the background shows. */
  planes: Uint32Array[]
  /** The actors that start in it, in the order they are created. */
  actors: Placement[]
  /** The sprites placed on it. */
  sprites: SpritePlacement[]
  /** Its actors start frozen (set in the editor; see `MapRect.frozen`). Left out: they run. */
  frozen?: boolean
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

/**
 * An animation of a tileset (tiles/<name>.json): its name, as maps place it, its frames, any
 * tiles of the tileset in any order (one may come back: it is shown longer), and its speed.
 */
export interface TileAnimation {
  name: string
  frames: TileCell[]
  /** Frames per second. */
  fps: number
}

/** A tile on a layer of its own (tiles/<name>.json): the others are on the default layer. */
export interface TileLayer extends TileCell {
  layer: string
}

export interface TilesetData {
  name: string
  /** Its pixels: whole tiles, `tileSize` wide and high. */
  sheet: CanvasImageSource
  /** The boxes of its tiles (none if left out). */
  boxes?: TileBox[]
  /** The layers of its tiles that are not on the default one (none if left out). */
  layers?: TileLayer[]
  /** Its animations (none if left out). */
  animations?: TileAnimation[]
  /** An autotile's format (see autotiles.ts); none for a plain tileset. */
  format?: AutotileFormat
  /** An autotile's frames, side by side in `sheet`, by their durations in milliseconds; one if left out. */
  durations?: number[]
}

export type { Rect }

/**
 * A map's place in the world, in game pixels, as `map()`, `mapAt()` and `addMap()` give it,
 * its freeze, and how to take it out of the world.
 */
export class MapRect {
  /** Its name: its file's (`dungeon`), or that of a map added while the game plays (`dungeon#2`, see `addMap`). */
  readonly name: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number

  /** @internal */
  constructor(name: string, x: number, y: number, width: number, height: number) {
    this.name = name
    this.x = x
    this.y = y
    this.width = width
    this.height = height
  }

  /** Was it taken out of the world? */
  get removed(): boolean {
    return !byName.has(this.name)
  }

  /**
   * Freezes the actors this map placed, or lets them run again: a room asleep until the
   * player comes, or a map that is only a pattern for `addMap`. Whoever else walks in (the
   * hero) runs as before, and its own actors stay frozen wherever they walk. An actor runs when
   * neither its own `frozen`, its map's nor `game.frozen` is set. It starts as the editor sets
   * it (the map's Frozen switch); a map added with `addMap` starts with its actors running.
   */
  get frozen(): boolean {
    return byName.get(this.name)?.home.frozen ?? false
  }
  set frozen(v: boolean) {
    freezeHook(this, v)
  }

  /**
   * Takes the map out of the world, now, with every actor standing in it (by its feet): the
   * hero too, if it is still there. A map of the files as well as one added: a bridge that
   * falls, a level left behind. A map of the files comes back only when the game starts again;
   * `addMap` can add it again, as it is drawn. Again: nothing happens.
   */
  remove(): void {
    if (!this.removed) removeHook(this)
  }
}

/** What `remove()` does, which world.ts sets: it takes out the actors too. */
let removeHook: (r: MapRect) => void = () => {}
/** What setting `frozen` does, which world.ts sets: the actors' clocks follow. */
let freezeHook: (r: MapRect, on: boolean) => void = () => {}

/** @internal Called once by world.ts. */
export function onRemoveMap(fn: (r: MapRect) => void) {
  removeHook = fn
}

/** @internal Called once by world.ts. */
export function onFreezeMap(fn: (r: MapRect, on: boolean) => void) {
  freezeHook = fn
}

/**
 * A map's freeze, shared by the actors it placed (see world.ts): one object per map in the
 * world, so setting it reaches them all at once.
 */
export interface Home {
  frozen: boolean
}

/** @internal The freeze of the actors a map of the world placed; throws for a map not in the world. */
export function homeOf(name: string): Home {
  const m = byName.get(name)
  if (!m) throw new Error(`No map named "${name}" in the world.`)
  return m.home
}

/** A tileset as maps take tiles from it: its picture, and its tiles' boxes and layers. */
interface LoadedTileset {
  sheet: CanvasImageSource
  /** By tile (`codeIndex`): its boxes, if it has some. */
  solids: (TileBox[] | undefined)[]
  /** By tile (`codeIndex`): its layer, when not the default one. */
  layers: number[]
  animations: TileAnimation[]
  format: AutotileFormat | null
  /** An autotile's frames' durations, when it has more than one. */
  durations: number[] | undefined
  /** How many rows of tiles it has (its height), or null when its sheet does not say. */
  rows: number | null
}

/**
 * A map as the engine keeps it: with its tiles' pictures and boxes by tileset.
 *
 * A map of the world shares its planes with its file, a map added too, until its first change
 * (`own`): then it takes its own. So the game never changes what the editor handed it, and a
 * map added is the map as drawn, whatever happened to the others of its file. Its lists by tileset are made again when a change adds a tileset or an animation
 * (`derive`), never changed in place: a map that shares them never sees it.
 */
interface LoadedMap {
  data: MapData
  /** The map of the files it is, or was added from (`dungeon` for `dungeon#3`). */
  file: string
  /** Does it own its planes, `tilesets` and `animations`? Not until its first change. */
  own: boolean
  /**
   * The cells changed while the game plays, by their place in the planes: the text of what
   * each holds (see `cellText`). A map added starts with none. What a guest online is sent of
   * the maps, besides which there are (see `editedCells`).
   */
  edited: Map<number, string>
  /** By the place of each tileset in the map's `tilesets`. */
  sheets: (CanvasImageSource | undefined)[]
  /** By tileset, then by tile (`codeIndex`): its boxes, if it has some. */
  solids: ((TileBox[] | undefined)[] | undefined)[]
  /** By tileset, then by tile (`codeIndex`): its layer, when not the default one. */
  layers: (number[] | undefined)[]
  /** By the place of each name in the map's `animations`, then by tileset: its frames (tiles
   * by `codeIndex`) and how long each shows; undefined when the tileset has no such animation. */
  animations: ({ frames: number[]; ms: number } | undefined)[][]
  /** By tileset: its autotile format, null for a plain tileset (see autotiles.ts). */
  formats: (AutotileFormat | null)[]
  /** By tileset: an autotile's frames' durations, when it has more than one. */
  durations: (number[] | undefined)[]
  /** The layers it has tiles on, as a mask (bit n: layer n): a layer it has none on is skipped. */
  onLayers: number
  /** The freeze of the actors it placed (see `MapRect.frozen`): its own, in the world. */
  home: Home
}

/**
 * Maps are found by the cell they hold through square chunks of CHUNK cells: each chunk lists
 * the few maps that overlap it. A lookup reads one chunk, however many maps there are.
 */
const CHUNK = 32

let size = 16
let tilesets = new Map<string, LoadedTileset>()
/** The maps of the files, as the editor handed them: what maps added and a guest's maps start from. */
let files = new Map<string, LoadedMap>()
let maps: LoadedMap[] = []
/** The maps of the files taken out of the world, in the order they were. */
let removedFiles: string[] = []
/** The maps added from each map of the files since the game started: the next one's number. */
let copiesMade = new Map<string, number>()
/** Where maps added go, in cells: right of every map of the files, one cell apart, along its top. */
let shelfX = 0
let shelfY = 0
/** Which maps are in the world, as text (`worldText`): null until asked again after a change. */
let worldWritten: string | null = null
/** Has a cell of any map changed since the game started? Pictures read none until then. */
let anyEdits = false
let byName = new Map<string, LoadedMap>()
let chunks = new Map<number, LoadedMap[]>()
/** The map found last: the next lookup is usually in it (an actor moves a little). */
let last: LoadedMap | null = null

/** On a guest online: the world's maps and changed cells last shown (see `setWorld`, `showCells`). */
let worldShown: string | null = null
let cellsShown = new Map<string, string>()
let cellsSeen: ReadonlyMap<string, string> | null = null

function chunkKey(cx: number, cy: number) {
  return (cx + 0x100000) * 0x200000 + (cy + 0x100000)
}

/** Called by `loadGame`, before the game's code runs. */
export function setMaps(tileSize: number, list: TilesetData[], mapList: MapData[]) {
  size = tileSize
  tilesets = new Map(
    list.map((t) => {
      const solids: (TileBox[] | undefined)[] = []
      for (const b of t.boxes ?? []) (solids[b.row * TILESET_COLUMNS + b.column] ??= []).push(b)
      const layers: number[] = []
      for (const c of t.layers ?? []) layers[c.row * TILESET_COLUMNS + c.column] = artLayer(c.layer)
      const height = (t.sheet as { height?: unknown }).height
      return [t.name, {
        sheet: t.sheet,
        solids,
        layers,
        animations: t.animations ?? [],
        format: t.format ?? null,
        durations: t.durations && t.durations.length > 1 ? t.durations : undefined,
        rows: typeof height === 'number' && height > 0 ? Math.floor(height / size) : null,
      }]
    }),
  )
  files = new Map(
    mapList.map((data) => {
      const m = derive({ data, file: data.name, own: false, edited: new Map(), sheets: [], solids: [], layers: [], animations: [], formats: [], durations: [], onLayers: 0, home: { frozen: false } })
      for (const plane of data.planes) for (const code of plane) if (code) m.onLayers |= 1 << layerOfCode(m, code)
      return [data.name, m]
    }),
  )
  copiesMade = new Map()
  shelfX = mapList.reduce((x, m) => Math.max(x, m.x + m.width + 1), 0)
  shelfY = mapList.length ? Math.min(...mapList.map((m) => m.y)) : 0
  resetMaps()
}

/**
 * The world's maps as the files have them, none removed, no copy, no cell changed: when the
 * game starts, and on a guest online, before it shows the host's.
 */
export function resetMaps() {
  maps = [...files.values()].map(inWorld)
  removedFiles = []
  byName = new Map(maps.map((m) => [m.data.name, m]))
  chunks = new Map()
  last = null
  for (const m of maps) listInChunks(m)
  worldWritten = null
  anyEdits = false
  worldShown = null
  cellsShown = new Map()
  cellsSeen = null
}

/** A map of the files, put in the world: its own, sharing the file's planes until it changes one. */
function inWorld(f: LoadedMap): LoadedMap {
  return { ...f, own: false, edited: new Map(), home: { frozen: f.data.frozen === true } }
}

/** Makes a map's lists by tileset from its `tilesets` and `animations` (new lists: another map may share the old ones). */
function derive(m: LoadedMap): LoadedMap {
  const d = m.data
  const ts = d.tilesets.map((name) => tilesets.get(name))
  m.sheets = ts.map((t) => t?.sheet)
  m.solids = ts.map((t) => t?.solids)
  m.layers = ts.map((t) => t?.layers)
  m.formats = ts.map((t) => t?.format ?? null)
  m.durations = ts.map((t) => t?.durations)
  m.animations = (d.animations ?? []).map((name) =>
    ts.map((t) => {
      const a = t?.animations.find((x) => x.name === name)
      return a && a.frames.length && a.fps > 0 ? { frames: a.frames.map((c) => c.row * TILESET_COLUMNS + c.column), ms: 1000 / a.fps } : undefined
    }),
  )
  return m
}

/** Lists a map in the chunks it overlaps (or takes it out of them). */
function listInChunks(m: LoadedMap, out = false) {
  const d = m.data
  for (let cy = Math.floor(d.y / CHUNK); cy <= Math.floor((d.y + d.height - 1) / CHUNK); cy++) {
    for (let cx = Math.floor(d.x / CHUNK); cx <= Math.floor((d.x + d.width - 1) / CHUNK); cx++) {
      const k = chunkKey(cx, cy)
      const at = chunks.get(k)
      if (out) {
        if (at?.length === 1) chunks.delete(k)
        else at?.splice(at.indexOf(m), 1)
      } else if (at) at.push(m)
      else chunks.set(k, [m])
    }
  }
}

/** Is this the name of a map added while the game plays (`dungeon#2`)? Files never have a `#` in their names. */
export function isCopyName(name: string): boolean {
  return name.includes('#')
}

/** The map of the files a map is, or was added from: `dungeon` for `dungeon#3`. */
export function fileOf(name: string): string {
  const i = name.indexOf('#')
  return i < 0 ? name : name.slice(0, i)
}

/**
 * Adds a map of the files to the world once more, as it is drawn, at the first free place on
 * the row of maps added. Returns its data, its name being `<map>#<number>`: `dungeon#3` is the
 * third added from maps/dungeon.json. Its actors run, whatever its file's Frozen says. Throws
 * if there is no such file.
 */
export function addFromFile(name: string): MapData {
  const f = files.get(name)
  if (!f) {
    if (isCopyName(name)) throw new Error(`addMap("${name}"): a map is added as it is drawn, from its file: addMap("${fileOf(name)}").`)
    throw new Error(`addMap("${name}"): there is no maps/${name}.json.`)
  }
  const d = f.data
  let x = shelfX
  // The first place along the row where it fits, one cell from the maps added on either side.
  const row = maps.filter((m) => isCopyName(m.data.name)).sort((a, b) => a.data.x - b.data.x)
  for (const m of row) {
    if (x + d.width + 1 <= m.data.x) break
    x = Math.max(x, m.data.x + m.data.width + 1)
  }
  const number = (copiesMade.get(name) ?? 0) + 1
  copiesMade.set(name, number)
  return place({ ...inWorld(f), data: { ...d, name: `${name}#${number}`, x, y: shelfY }, home: { frozen: false } })
}

/** Puts a map in the world. */
function place(m: LoadedMap): MapData {
  maps.push(m)
  byName.set(m.data.name, m)
  listInChunks(m)
  worldWritten = null
  return m.data
}

/** Takes a map out of the world, a copy or a map of the files. False if it is not there (removed already). */
export function dropMap(name: string): boolean {
  const m = byName.get(name)
  if (!m) return false
  maps.splice(maps.indexOf(m), 1)
  byName.delete(name)
  listInChunks(m, true)
  if (!isCopyName(name)) removedFiles.push(name)
  last = null
  worldWritten = null
  return true
}

/**
 * Which maps are in the world, as text: the copies (`[name, x, y]`, in cells, in the order
 * they were made) and the maps of the files removed. What a guest online needs, with the
 * changed cells it sees (`editedCells`), to paint the maps as the host has them.
 */
export function worldText(): string {
  return (worldWritten ??= JSON.stringify({ copies: maps.filter((m) => isCopyName(m.data.name)).map((m) => [m.data.name, m.data.x, m.data.y]), removed: removedFiles }))
}

/**
 * Makes the maps in the world those of `worldText`, from the files: a guest online paints the
 * host's (their changed cells come with `showCells`). A copy already there stays, with the
 * cells shown in it. False when they were.
 */
export function setWorld(text: string): boolean {
  if (text === worldShown) return false
  worldShown = text
  const { copies, removed } = JSON.parse(text) as { copies: [string, number, number][]; removed: string[] }
  const want = new Map(copies.map(([name, x, y]) => [name, [x, y]]))
  const gone = new Set(removed)
  for (const m of [...maps]) {
    const name = m.data.name
    const at = want.get(name)
    if (isCopyName(name) ? !at || at[0] !== m.data.x || at[1] !== m.data.y : gone.has(name)) forget(name)
  }
  for (const f of files.values()) if (!gone.has(f.data.name) && !byName.has(f.data.name)) place(inWorld(f))
  for (const [name, x, y] of copies) {
    const f = files.get(fileOf(name))
    if (f && !byName.has(name)) place({ ...inWorld(f), data: { ...f.data, name, x, y } })
  }
  removedFiles = removed
  worldWritten = null
  return true
}

/** On a guest: takes a map out, and forgets the cells shown in it. */
function forget(name: string) {
  dropMap(name)
  for (const k of cellsShown.keys()) if (k.slice(0, k.lastIndexOf(' ')) === name) cellsShown.delete(k)
  cellsSeen = null
}

// --- Changing cells ------------------------------------------------------------------
//
// The game changes tiles as it plays (`setTile` in tiles.ts): hoed soil, an opened door, a
// wall blown up. A changed cell is like any other: drawn from the planes, its walls read from
// them (`solidsIn`), an autotile's pieces worked out from its neighbours as it is drawn. A map
// keeps which of its cells changed (`edited`), as text: a guest online is sent those it sees.

/**
 * A tile of a cell as text and online: `[tileset, index, turn]` (its place in its tileset, row
 * by row), `[tileset, animation, turn]`, or `[tileset]` for its autotile. By name, so that it
 * means the same in every map.
 */
export type CellTile = [string, number | string, number] | [string]

/** The world cell under a point (game pixels): its map and its place in the planes, or null outside every map. */
export function cellAt(x: number, y: number): { m: LoadedMap; i: number } | null {
  const cx = Math.floor(x / size)
  const cy = Math.floor(y / size)
  const m = mapOfCell(cx, cy)
  return m ? { m, i: (cy - m.data.y) * m.data.width + (cx - m.data.x) } : null
}

/** A tileset of the game, as maps take tiles from it, or undefined. */
export function tilesetNamed(name: string): { rows: number | null; animations: readonly string[]; autotile: boolean } | undefined {
  const t = tilesets.get(name)
  return t && { rows: t.rows, animations: t.animations.map((a) => a.name), autotile: !!t.format }
}

/** The names of the game's tilesets, sorted. */
export function tilesetNames(): string[] {
  return [...tilesets.keys()].sort()
}

/** The codes a cell holds, plane by plane. */
function codesAt(m: LoadedMap, i: number): number[] {
  const out: number[] = []
  for (const plane of m.data.planes) if (plane[i]) out.push(plane[i])
  return out
}

/** A cell's tile as text (see `CellTile`). */
function cellTile(m: LoadedMap, code: number): CellTile {
  const tileset = m.data.tilesets[codeTileset(code)]
  if (codeIndex(code) === AUTO) return [tileset]
  const k = codeAnimation(code)
  return [tileset, k >= 0 ? m.data.animations![k] : codeIndex(code), codeTurn(code)]
}

/** The tiles a cell holds, by name (see `CellTile`), each with its layer. */
export function tilesIn(m: LoadedMap, i: number): { tile: CellTile; layer: number }[] {
  return codesAt(m, i).map((code) => ({ tile: cellTile(m, code), layer: layerOfCode(m, code) }))
}

/** Makes a map's planes, `tilesets` and `animations` its own (see `LoadedMap`). */
function own(m: LoadedMap) {
  if (m.own) return
  m.data = { ...m.data, planes: m.data.planes.map((p) => p.slice()), tilesets: [...m.data.tilesets], animations: [...(m.data.animations ?? [])] }
  m.own = true
}

/** A tile's code in a map, adding its tileset and its animation to the map's when they are not there yet. */
function codeIn(m: LoadedMap, tile: CellTile): number {
  let t = m.data.tilesets.indexOf(tile[0])
  if (t < 0) {
    own(m)
    t = m.data.tilesets.push(tile[0]) - 1
    derive(m)
  }
  if (tile.length === 1) return autoCode(t)
  const [, which, turn] = tile
  if (typeof which === 'number') return tileCode(t, which % TILESET_COLUMNS, Math.floor(which / TILESET_COLUMNS), turn)
  let k = (m.data.animations ?? []).indexOf(which)
  if (k < 0) {
    own(m)
    k = m.data.animations!.push(which) - 1
    derive(m)
  }
  return animationCode(t, k, turn)
}

/** Sets a cell's codes, one per plane, adding a plane when it needs one more. */
function writeCell(m: LoadedMap, i: number, codes: number[]) {
  own(m)
  const d = m.data
  for (const plane of d.planes) plane[i] = 0
  codes.forEach((code, p) => {
    if (p === d.planes.length) d.planes.push(new Uint32Array(d.width * d.height))
    d.planes[p][i] = code
    m.onLayers |= 1 << layerOfCode(m, code)
  })
}

/** The layer a tile is drawn on: its tileset's word, as in any map. */
export function layerOfTile(m: LoadedMap, tile: CellTile): number {
  return layerOfCode(m, codeIn(m, tile))
}

/**
 * Puts a tile in a cell, on its layer: it replaces what that layer had there and leaves the
 * others, as the editor's pencil does (`paintCell`). Null with `layer`: empties that layer.
 */
export function changeCell(m: LoadedMap, i: number, tile: CellTile | null, layer: number) {
  const code = tile ? codeIn(m, tile) : 0
  const kept = codesAt(m, i).filter((c) => layerOfCode(m, c) !== layer)
  writeCell(m, i, code ? [...kept, code] : kept)
  m.edited.set(i, cellText(m, i))
  anyEdits = true
}

/** What a cell holds, as text (`[]` when empty): its tiles by name (see `CellTile`). */
function cellText(m: LoadedMap, i: number): string {
  return JSON.stringify(codesAt(m, i).map((code) => cellTile(m, code)))
}

/**
 * Pushes into `out` the changed cells of the maps that a rectangle of the world (game pixels)
 * touches, and one cell around it (an autotile's piece is worked out from its neighbours):
 * `"<map> <place>"` and the text of what each holds. What a guest online is sent of a picture's
 * maps, besides which there are (`worldText`): a game that changes none sends nothing.
 */
export function editedCells(left: number, top: number, right: number, bottom: number, out: Map<string, string>) {
  if (!anyEdits) return
  const x0 = Math.floor(left / size) - 1
  const y0 = Math.floor(top / size) - 1
  const x1 = Math.floor(right / size) + 1
  const y1 = Math.floor(bottom / size) + 1
  for (const m of maps) {
    if (!m.edited.size) continue
    const d = m.data
    const l = Math.max(x0, d.x) - d.x
    const t = Math.max(y0, d.y) - d.y
    const r = Math.min(x1, d.x + d.width - 1) - d.x
    const b = Math.min(y1, d.y + d.height - 1) - d.y
    if (l > r || t > b) continue
    // Whichever is fewer: the cells seen, or the cells changed.
    if ((r - l + 1) * (b - t + 1) <= m.edited.size) {
      for (let y = t; y <= b; y++) {
        for (let x = l; x <= r; x++) {
          const text = m.edited.get(y * d.width + x)
          if (text !== undefined) out.set(`${d.name} ${y * d.width + x}`, text)
        }
      }
    } else {
      for (const [i, text] of m.edited) {
        const x = i % d.width
        const y = (i - x) / d.width
        if (x >= l && x <= r && y >= t && y <= b) out.set(`${d.name} ${i}`, text)
      }
    }
  }
}

/**
 * Makes the changed cells a guest online sees those the host sent (see `editedCells`), the
 * world's maps being the host's already (`setWorld`): a cell no longer sent is as its file has
 * it again. A changed cell the guest does not see is never sent, nor drawn.
 */
export function showCells(cells: ReadonlyMap<string, string>) {
  if (cells === cellsSeen) return
  cellsSeen = cells
  for (const k of [...cellsShown.keys()]) if (!cells.has(k)) showCell(k, null)
  for (const [k, text] of cells) if (cellsShown.get(k) !== text) showCell(k, text)
}

/** Shows one cell as the host sent it, or as its file has it (null). */
function showCell(k: string, text: string | null) {
  const cut = k.lastIndexOf(' ')
  const m = byName.get(k.slice(0, cut))
  const i = Number(k.slice(cut + 1))
  if (!m || !(i >= 0 && i < m.data.width * m.data.height)) return
  if (text === null) {
    // A map's tilesets and animations only grow: the file's codes mean the same in it.
    writeCell(m, i, codesAt(files.get(m.file)!, i))
    cellsShown.delete(k)
  } else {
    writeCell(m, i, (JSON.parse(text) as CellTile[]).filter((t) => tilesets.has(t[0])).map((t) => codeIn(m, t)))
    cellsShown.set(k, text)
  }
}

/** The actors placed on a map (a copy has its map's), in the world (game pixels), in its order. */
export function placementsIn(name: string): (Placement & { localX: number; localY: number })[] {
  const d = byName.get(name)?.data
  if (!d) return []
  return d.actors.map((t) => ({ ...t, localX: t.x, localY: t.y, x: d.x * size + t.x, y: d.y * size + t.y }))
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
      const i = (cy - d.y) * d.width + (cx - d.x)
      // A wall on any layer stops what its tag collides with: layers are only drawing.
      for (const plane of d.planes) {
        const code = plane[i]
        const boxes = code ? m.solids[codeTileset(code)]?.[wallTile(m, code, cx, cy)] : undefined
        if (!boxes) continue
        for (let b of boxes) {
          if (!(mask & (1 << b.tag))) continue
          if (codeTurn(code)) b = turnedRect(b, codeTurn(code), size)
          out.add(cx * size + b.x, cy * size + b.y, b.width, b.height)
        }
      }
    }
  }
}

/** The map under a world point (game pixels), or null between maps. Maps never overlap. */
export function mapAt(x: number, y: number): MapRect | null {
  checkWorld('mapAt()')
  const m = mapOfCell(Math.floor(x / size), Math.floor(y / size))
  return m ? rectOf(m.data) : null
}

/**
 * A map's place in the world (game pixels), by its name (its file name, without `.json`):
 * where to put the hero, or the edges to keep it in. Throws if the game has no such map.
 */
export function map(name: string): MapRect {
  checkWorld('map()')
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
 * Every actor placed on the maps of the files, in the world (game pixels): map by map, by name, then in
 * each map's order. The same order every time, so updates run in the same order too.
 */
export function placements(): (Placement & { map: string; localX: number; localY: number })[] {
  return mapsByName()
    .filter((m) => !isCopyName(m.name))
    .flatMap((m) => placementsIn(m.name).map((t) => ({ ...t, map: m.name })))
}

/** Every sprite placed on the maps, copies too, in the world (game pixels), map by map, by name. */
export function placedSprites(): (SpritePlacement & { map: string; turn: Turn })[] {
  return mapsByName().flatMap((m) => m.sprites.map((s) => ({ sprite: s.sprite, map: m.name, x: m.x * size + s.x, y: m.y * size + s.y, turn: s.turn ?? 0 })))
}

/** The maps by name (copies too): the order what they place is created in, the same every time. */
function mapsByName(): MapData[] {
  return maps.map((m) => m.data).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

function rectOf(m: MapData): MapRect {
  return new MapRect(m.name, m.x * size, m.y * size, m.width * size, m.height * size)
}

/**
 * The tile a cell shows (its place in its tileset, code not 0): its own, or for an animation
 * its frame `ms` into it (-1 when its tileset has no such animation). An animation is its first
 * frame at 0, as its layer and its walls are.
 */
function tileOfCode(m: LoadedMap, code: number, ms: number): number {
  // An autotile's tiles are all on one layer: its first one's.
  if (codeIndex(code) === AUTO) return 0
  const k = codeAnimation(code)
  if (k < 0) return codeIndex(code)
  const a = m.animations[k]?.[codeTileset(code)]
  if (!a) return -1
  return a.frames[Math.floor(ms / a.ms) % a.frames.length]
}

/** The layer a cell's tile is drawn on (code not 0): its tileset's word, else the default layer. */
function layerOfCode(m: LoadedMap, code: number): number {
  return m.layers[codeTileset(code)]?.[tileOfCode(m, code, 0)] ?? artLayer(undefined)
}

/**
 * Draws the tiles of one layer (see layers.ts) seen by a camera at (camX, camY) showing
 * `width` × `height` game pixels, the animations at `ms` on the game's clock. Only the tiles on
 * screen are drawn, from the tilesets themselves (no picture of the map is kept), so a tileset
 * or a map can change at any time.
 */
export function drawMaps(camX: number, camY: number, width: number, height: number, layer: number, ms = 0) {
  const left = Math.floor(camX / size)
  const top = Math.floor(camY / size)
  const right = Math.floor((camX + width) / size)
  const bottom = Math.floor((camY + height) / size)
  for (const m of maps) {
    // Most maps have tiles on a few layers: the others read no cell.
    if (!(m.onLayers & (1 << layer))) continue
    const d = m.data
    const x0 = Math.max(left, d.x)
    const y0 = Math.max(top, d.y)
    const x1 = Math.min(right, d.x + d.width - 1)
    const y1 = Math.min(bottom, d.y + d.height - 1)
    if (x0 > x1 || y0 > y1) continue
    // The Dual grid autotiles of the layer first, under its other tiles.
    m.formats.forEach((format, t) => {
      if (format === 'dual' && (m.layers[t]?.[0] ?? artLayer(undefined)) === layer) drawDual(m, t, x0, y0, x1, y1, ms)
    })
    for (const plane of d.planes) {
      for (let cy = y0; cy <= y1; cy++) {
        for (let cx = x0; cx <= x1; cx++) {
          const code = plane[(cy - d.y) * d.width + (cx - d.x)]
          if (!code || layerOfCode(m, code) !== layer) continue
          const t = codeTileset(code)
          const sheet = m.sheets[t]
          if (!sheet) continue
          if (codeIndex(code) === AUTO) {
            if (m.formats[t] !== 'lines') continue
            const p = linesPiece(linesMask((x, y) => holdsAuto(m, t, x, y), cx, cy))
            drawTile(sheet, frameX(m, t, ms) + p.column * size, p.row * size, size, cx * size, cy * size)
            continue
          }
          const i = tileOfCode(m, code, ms)
          if (i >= 0) drawTile(sheet, (i % TILESET_COLUMNS) * size, Math.floor(i / TILESET_COLUMNS) * size, size, cx * size, cy * size, codeTurn(code))
        }
      }
    }
  }
}

/** Where an autotile's frame shown `ms` into it starts in its sheet (its frames side by side). */
function frameX(m: LoadedMap, t: number, ms: number): number {
  const d = m.durations[t]
  if (!d) return 0
  const total = d.reduce((a, b) => a + b, 0)
  let left = total > 0 ? ms % total : 0
  for (let f = 0; f < d.length; f++) {
    left -= d[f]
    if (left < 0) return f * AUTOTILE_SIZE * size
  }
  return 0
}

/**
 * Does a cell of the world hold the autotile of tileset `t` of map `m`? A cell of another map is
 * read there (maps that touch continue each other's); a cell outside every map counts as the
 * cell of `m` next to it, so no edge shows along a map's border.
 */
function holdsAuto(m: LoadedMap, t: number, cx: number, cy: number): boolean {
  return holdsAutoIn((mapOfCell(cx, cy) ?? m).data, m.data.tilesets[t], cx, cy)
}

/**
 * Does a cell of the world hold a tileset's autotile, read in map `at`: a cell outside it
 * counts as its cell next to it. The engine and the editor's world both read autotiles so.
 */
export function holdsAutoIn(at: MapData, tileset: string, cx: number, cy: number): boolean {
  const t = at.tilesets.indexOf(tileset)
  if (t < 0) return false
  const x = Math.max(0, Math.min(at.width - 1, cx - at.x))
  const y = Math.max(0, Math.min(at.height - 1, cy - at.y))
  const code = autoCode(t)
  const i = y * at.width + x
  for (const plane of at.planes) if (plane[i] === code) return true
  return false
}

/** Draws a Dual grid autotile of a map over its cells (x0, y0) to (x1, y1) (see `eachDualPart`). */
function drawDual(m: LoadedMap, t: number, x0: number, y0: number, x1: number, y1: number, ms: number) {
  const sheet = m.sheets[t]
  if (!sheet) return
  const fx = frameX(m, t, ms)
  eachDualPart(m.data, x0, y0, x1, y1, size, (cx, cy) => holdsAuto(m, t, cx, cy), (sx, sy, w, h, x, y) => drawTilePart(sheet, fx + sx, sy, w, h, x, y))
}

/** The tile whose boxes are a cell's walls: a Lines piece by its neighbours, a Dual grid cell's full piece, else what the cell shows first. */
function wallTile(m: LoadedMap, code: number, cx: number, cy: number): number {
  if (codeIndex(code) !== AUTO) return tileOfCode(m, code, 0)
  const t = codeTileset(code)
  const format = m.formats[t]
  if (!format) return -1
  const p = format === 'lines' ? linesPiece(linesMask((x, y) => holdsAuto(m, t, x, y), cx, cy)) : fullPiece('dual')
  return p.row * TILESET_COLUMNS + p.column
}
