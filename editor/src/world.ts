// The world editor's state and tools, with no knowledge of the DOM.
//
// The whole game sits in one world: every map at its place, like every sprite on the
// board. Pointer coordinates are world pixels (what the view shows); maps are stored in
// cells of the game's tile size. Maps are moved and resized like sprites on the board, and
// never overlap. Undo covers every map.
//
// The page works in one of two modes, each with its own tools: Tiles (paint the maps, and
// furnish them with sprites) and Maps (arrange the world: the game's actors on the maps,
// and the maps themselves). Only what the mode is about reacts to the pointer: painting
// under a villager never grabs it.
// In Maps, each tool does one thing: Select takes actors (a drag on the ground draws a box
// around them), Place drops them, the Eraser removes them, and Move map moves and resizes
// the maps; a map cannot be dragged by accident while selecting actors. One selection holds
// either actors or a map, whatever the tool: the page's list selects both.
//
// Actors (instances of the game's actors, actors/<name>.ts) are kept by the map they
// start in, in pixels from its top left, so they move with it, with the values set for
// each one alone. They snap to half tiles by their
// sprite's frame, or go anywhere by the pixel (see `snapActor`), are selected one by one or with a box, and can be
// dragged, nudged, copied and pasted from one map to another.
//
// A place variable (`to = place()`, see runtime/values.ts) is a link: an arrow from the
// placed actor to where it leads, anywhere in the world. A selected actor shows its arrows;
// dragging the end of one (or the handle beside an actor that leads nowhere yet) sets where
// it leads, dropped on a spot or on another actor's feet, and with ⌥ on another door, links
// both ways. A place is kept from its map's top left, like an actor's feet: moving a map
// keeps every arrow into it, renaming one follows, and resizing it from a corner too.
//
// Sprites placed on the maps (a table, a tree: art with no code, see "Placed sprites" in
// runtime/world.ts) are scenery, made in the Tiles mode with its own tools: the panel shows
// either a tileset or the sprites, and the tools work on what it shows. The pencil places
// the sprite picked, snapped like an actor, and drags one already placed; the eraser takes
// them away; the eyedropper picks the sprite under it, before the tile.
//
// (runtime/world.ts is the game's world of actors: a different file in a different folder.)

import { Model } from './model'
import { rectContains, linePoints, type Point, type Rect } from './bitmap'
import { Grid, type Listed } from '../../runtime/grid'
import { Layout, resizeRect, type Corner } from './layout'
import { History } from './history'
import { sameValue } from './actors'
import { isPlace, type Place } from '../../runtime/values'
import { MIRRORED, turnMirrored, turnRight, type Turn } from '../../runtime/maps'
import { cellAt, cloneMap, clonePlacement, holdsSprite, insideMap, reframe, renameSprite, renameTileset, sameCells, setCell, tilesetsOf, type GameMap, type Placement, type SpritePlacement, type Tile } from './map'

export type WorldMode = 'tiles' | 'maps'
export type WorldTool = 'tile' | 'eraser' | 'picker' | 'select' | 'place' | 'remove' | 'move'

/** The tools of each mode, in the order the toolbar shows them; the first is its default. */
export const MODE_TOOLS: Record<WorldMode, WorldTool[]> = {
  tiles: ['tile', 'eraser', 'picker'],
  maps: ['select', 'place', 'remove', 'move'],
}

export function modeOf(tool: WorldTool): WorldMode {
  return (Object.keys(MODE_TOOLS) as WorldMode[]).find((m) => MODE_TOOLS[m].includes(tool))!
}

/** A placed actor, where it is in the world (game pixels), and the map that keeps it. */
export interface PlacedActor {
  placement: Placement
  map: string
  x: number
  y: number
}

/** A sprite placed on a map, where its origin is in the world (game pixels), and its map. */
export interface PlacedSprite {
  placement: SpritePlacement
  map: string
  x: number
  y: number
}

/** The sprites placed on the maps, from the back to the front, and each by its placement. */
interface SpriteIndex {
  list: PlacedSprite[]
  by: Map<SpritePlacement, PlacedSprite>
}

/** A place variable of a placed actor, set: an arrow from it to where it leads. */
export interface Link {
  from: PlacedActor
  name: string
  place: Place
  /** Where it leads in the world, or null when its map is gone. */
  to: Point | null
  /** It leads where the game cannot go: a map that is gone, or outside its map. */
  broken: boolean
}

/** Where a selected actor's link is grabbed: the end of its arrow, or, leading nowhere yet,
 * a handle beside the actor. */
export interface LinkHandle {
  placement: Placement
  name: string
  at: Point
  /** It leads somewhere: the handle is the end of its arrow. */
  set: boolean
}

/** A placed actor in the index: where it is, its rectangle on the grid, its place in depth. */
interface Entry extends Listed {
  placed: PlacedActor
  /** Its place in `PlacedIndex.list`: the higher, the more in front. */
  depth: number
}

/**
 * Every placed actor, indexed: in depth order, by placement, and on a grid of the world, so
 * that what is under the pointer, in a box or on screen is found without going through every
 * actor of every map. Built when first needed after a change; actors moved by a drag or the
 * arrows are moved in it (see `moveActors`).
 */
interface PlacedIndex {
  /** From the back to the front, as the game draws them. */
  list: PlacedActor[]
  /** `list` is in depth order (moving actors can unsort it: sorted again when read). */
  sorted: boolean
  entries: Map<Placement, Entry>
  grid: Grid<Entry>
}

/**
 * Tiles picked in a tileset, stamped as a block: its top left corner and size in the tileset,
 * in tiles, and how the block is turned on the map (see `Turn` in runtime/maps.ts): the
 * whole block turns, each tile in it and their places.
 */
export interface Brush {
  tileset: string
  col: number
  row: number
  w: number
  h: number
  turn: Turn
}

/** The largest map, in cells on each side. */
export const MAX_MAP_CELLS = 1024

/** A map as it was and as it became. */
interface MapChange {
  name: string
  before: GameMap
  after: GameMap
}

/** One undoable change: of one map, or two (an actor dragged from one to the other). */
interface Change {
  maps: MapChange[]
}

type Drag =
  | { kind: 'paint'; name: string; before: GameMap; start: Point; last: Point }
  | { kind: 'place'; name: string; start: Point; origin: Point; before: GameMap }
  | { kind: 'resize'; name: string; corner: Corner; start: Point; origin: Rect; rect: Rect; before: GameMap }
  /** The selected actors being dragged, from where each was (world pixels). Every map
   * they have been in keeps its state from before the drag. */
  | { kind: 'actors'; start: Point; from: Map<Placement, Point>; befores: Map<string, GameMap>; held: Placement }
  /** The Eraser of actors going over the maps, removing every actor it passes over. */
  | { kind: 'remove'; last: Point; befores: Map<string, GameMap> }
  /** A placed sprite held by the pencil (one just placed, or one grabbed), from where it was. */
  | { kind: 'sprite'; held: SpritePlacement; start: Point; from: Point; befores: Map<string, GameMap> }
  /** The eraser going over the maps, on the sprites: removes every sprite it passes over. */
  | { kind: 'unplace'; last: Point; befores: Map<string, GameMap> }
  /** A box drawn to select the actors it touches, added to `base` (Shift held). */
  | { kind: 'box'; start: Point; end: Point; base: Set<Placement> }
  /** Where the place variable `name` of these actors leads, being dropped. */
  | { kind: 'link'; placements: Placement[]; name: string }

export class World extends Model {
  readonly maps = new Map<string, GameMap>()
  tool: WorldTool = 'tile'
  brush: Brush | null = null
  /** The game's tile size, and its screen in tiles (game.json). */
  tileSize = 16
  screen = { columns: 20, rows: 11 }
  /** The map last touched: drawn on top, its corners highlighted. */
  active: string | null = null
  /** Pointer position, in world pixels. */
  hover: Point | null = null
  mode: WorldMode = 'tiles'
  /** The tool last used in each mode: coming back to a mode picks it again. */
  private lastTool: Record<WorldMode, WorldTool> = { tiles: 'tile', maps: 'select' }
  /** The actor the Place tool places (by name). */
  placing: string | null = null
  /** The actors selected (Maps mode). The very objects in the maps' lists. */
  selection = new Set<Placement>()
  /** The map selected (Maps mode), instead of actors: its name and size are shown. */
  selectedMap: string | null = null
  /** Actors copied (⌘C), from the top left of their feet, in world pixels. */
  private clipboard: Placement[] = []
  /** Where they were copied from, and how many times pasted there (each paste steps aside). */
  private copiedAt: Point = { x: 0, y: 0 }
  private pastes = 0
  /**
   * An actor's picture around its feet, in game pixels (what the view draws and what a
   * click hits), or null when it has none: the world has no knowledge of the game's code.
   */
  actorBounds: (actor: string) => Rect | null = () => null
  /** A tileset's tiles drawn above the actors, by place (`row * TILESET_COLUMNS + column`),
   * as the tileset on the board says now: the view draws them over the actors. */
  aboveTiles: (tileset: string) => ReadonlySet<number> | null = () => null
  /** The frame of an actor's sprite around its feet, which it snaps by, or null (see `snapActor`). */
  actorFrame: (actor: string) => Rect | null = () => null
  /** Actors snap to half tiles (the default), or go anywhere by the pixel (the page's toggle). */
  snap = true
  /** The names of an actor's place variables, as its code declares them (the page knows the code). */
  placeVariables: (actor: string) => readonly string[] = () => []
  /** The Tiles mode works on the sprites placed on the maps, not on the tiles: the panel
   * shows the sprites instead of a tileset. */
  onSprites = false
  /** The sprite the pencil places (Tiles mode, on sprites), by name. */
  sprite: string | null = null
  /** A sprite's frame around its origin, which it stands on, or null when the game has no
   * such sprite (the page knows the board). */
  spriteFrame: (name: string) => Rect | null = () => null
  /** Every link is drawn, not only the selected actors' (the page's toggle). */
  showLinks = false
  /** How far from a link's handle a press still grabs it, in world pixels: set by the view,
   * as it depends on the zoom. */
  handleReach = 4
  /** The place variable the next click sets, on every actor selected (the inspector's Pick). */
  aiming: string | null = null

  /** A map changed (to save it). */
  onEdit: (name: string) => void = () => {}
  onMessage: (text: string) => void = () => {}

  private drag: Drag | null = null
  private history = new History<Change>(changeBytes)
  private placedIndex: PlacedIndex | null = null
  private spriteIndex: SpriteIndex | null = null
  /** Where the maps are in the world, in cells. */
  readonly layout = new Layout(() => this.maps.keys(), (name) => this.cellRect(name))

  // -------------------------------------------------------------------------
  // Geometry

  /** The smallest map: exactly one screen, in cells. Smaller, the maps around would show. */
  get minCells() {
    return { w: this.screen.columns, h: this.screen.rows }
  }

  /** A map's place and size, in cells. */
  cellRect(name: string): Rect | null {
    const m = this.maps.get(name)
    return m ? { x: m.x, y: m.y, w: m.width, h: m.height } : null
  }

  /** A map's place and size, in world pixels. */
  rectOf(name: string): Rect | null {
    const r = this.cellRect(name)
    const t = this.tileSize
    return r && { x: r.x * t, y: r.y * t, w: r.w * t, h: r.h * t }
  }

  /** Everything, in world pixels. */
  bounds(): Rect | null {
    const b = this.layout.bounds()
    const t = this.tileSize
    return b && { x: b.x * t, y: b.y * t, w: b.w * t, h: b.h * t }
  }

  /** Names in drawing order: alphabetical, the active map last. */
  drawOrder(): string[] {
    return this.layout.drawOrder(this.active)
  }

  /** The map under a world point. */
  hitTest(p: Point): string | null {
    return this.layout.hitTest(this.cellOf(p), this.active)
  }

  /** The cell under a world point. */
  cellOf(p: Point): Point {
    return { x: Math.floor(p.x / this.tileSize), y: Math.floor(p.y / this.tileSize) }
  }

  /** Corner being dragged to resize a map, if any. */
  get resizeCorner(): Corner | null {
    return this.drag?.kind === 'resize' ? this.drag.corner : null
  }

  /** True while a map being moved sits on another one (it will be pushed aside). */
  get placeBlocked(): boolean {
    const d = this.drag
    return d?.kind === 'place' && this.layout.blocked(d.name)
  }

  get dragging() {
    return this.drag !== null
  }

  /** The maps that use a tileset (it cannot be deleted then). */
  mapsUsing(tileset: string): string[] {
    return [...this.maps.values()].filter((m) => tilesetsOf(m).includes(tileset)).map((m) => m.name).sort()
  }

  /** A free place for a new map of w × h cells, near a world point. */
  freeSpot(w: number, h: number, near: Point): Point {
    const c = this.cellOf(near)
    return this.layout.freeSpot(w, h, { x: c.x - Math.floor(w / 2), y: c.y - Math.floor(h / 2) })
  }

  // -------------------------------------------------------------------------
  // Actors

  /** What an actor covers around its feet: its picture, or one tile standing on them. */
  boundsOf(actor: string): Rect {
    const t = this.tileSize
    return this.actorBounds(actor) ?? { x: -t / 2, y: -t, w: t, h: t }
  }

  /** The index of the placed actors, built again if they changed since. */
  private get index(): PlacedIndex {
    const index = (this.placedIndex ??= this.buildIndex())
    if (!index.sorted) {
      index.list.sort((a, b) => a.y - b.y)
      index.list.forEach((p, i) => (index.entries.get(p.placement)!.depth = i))
      index.sorted = true
    }
    return index
  }

  private buildIndex(): PlacedIndex {
    const list: PlacedActor[] = []
    for (const name of [...this.maps.keys()].sort()) {
      const m = this.maps.get(name)!
      for (const t of m.actors) list.push({ placement: t, map: name, x: m.x * this.tileSize + t.x, y: m.y * this.tileSize + t.y })
    }
    // Stable: actors at the same height keep their maps' order, as the game creates them.
    list.sort((a, b) => a.y - b.y)
    const index: PlacedIndex = { list, sorted: true, entries: new Map(), grid: new Grid<Entry>() }
    list.forEach((placed, depth) => {
      const e: Entry = { placed, depth, cells: null, seen: 0 }
      index.entries.set(placed.placement, e)
      this.list(index, e)
    })
    return index
  }

  /** Lists an actor on the index's grid, over its rectangle. */
  private list(index: PlacedIndex, e: Entry) {
    const r = this.actorRect(e.placed)
    index.grid.set(e, r.x, r.y, r.x + r.w, r.y + r.h)
  }

  /**
   * The actors or sprites placed changed (came, went, or moved with their map), or what they
   * cover (their pictures were read, a sprite was drawn): the indexes are built again when
   * next needed.
   */
  actorsChanged() {
    this.placedIndex = null
    this.spriteIndex = null
  }

  /** Every placed actor, from the back to the front (by y, as the game draws them). Read only. */
  actorsInDepthOrder(): readonly PlacedActor[] {
    return this.index.list
  }

  /** The placed actors whose rectangle overlaps a rectangle of the world, from the back to the front. */
  actorsIn(r: Rect): PlacedActor[] {
    const index = this.index
    const found = index.grid.near(r.x, r.y, r.x + r.w, r.y + r.h).filter((e) => {
      const a = this.actorRect(e.placed)
      return a.x < r.x + r.w && r.x < a.x + a.w && a.y < r.y + r.h && r.y < a.y + a.h
    })
    return found.sort((a, b) => a.depth - b.depth).map((e) => e.placed)
  }

  /** A placed actor, found in the maps (null if it is no longer in any). */
  placed(t: Placement): PlacedActor | null {
    return this.index.entries.get(t)?.placed ?? null
  }

  /** The rectangle a placed actor covers, in world pixels. */
  actorRect(p: PlacedActor): Rect {
    const b = this.boundsOf(p.placement.actor)
    return { x: p.x + b.x, y: p.y + b.y, w: b.w, h: b.h }
  }

  /** The actor in front under a world point. */
  actorAt(p: Point): Placement | null {
    let front: Entry | null = null
    for (const e of this.index.grid.near(p.x, p.y, p.x, p.y)) {
      if (rectContains(this.actorRect(e.placed), p) && (!front || e.depth > front.depth)) front = e
    }
    return front?.placed.placement ?? null
  }

  /** How many of each actor are placed, in every map. */
  counts(): Map<string, number> {
    const out = new Map<string, number>()
    for (const m of this.maps.values()) for (const t of m.actors) out.set(t.actor, (out.get(t.actor) ?? 0) + 1)
    return out
  }

  /** Selects every placed one of an actor (to find them, or move them all). */
  selectAllOf(actor: string) {
    this.setTool('select')
    this.select(this.index.list.filter((p) => p.placement.actor === actor).map((p) => p.placement))
  }

  /** Selects every placed actor. */
  selectAll() {
    this.select(this.index.list.map((p) => p.placement))
  }

  // -------------------------------------------------------------------------
  // Placed sprites

  /** The sprites placed, indexed: built again when next needed after a change. Placed
   * sprites are fewer than actors, so a list does: no grid. */
  private get sprites(): SpriteIndex {
    if (this.spriteIndex) return this.spriteIndex
    const list: PlacedSprite[] = []
    for (const name of [...this.maps.keys()].sort()) {
      const m = this.maps.get(name)!
      for (const s of m.sprites) list.push({ placement: s, map: name, x: m.x * this.tileSize + s.x, y: m.y * this.tileSize + s.y })
    }
    // Stable: at the same height, in the maps' order, as the game draws them.
    list.sort((a, b) => a.y - b.y)
    return (this.spriteIndex = { list, by: new Map(list.map((p) => [p.placement, p])) })
  }

  /** Every placed sprite, from the back to the front. Read only. */
  spritesInDepthOrder(): readonly PlacedSprite[] {
    return this.sprites.list
  }

  /** What a sprite covers around its origin: its frame, or one tile standing on it when the
   * game has no such sprite. */
  spriteBounds(name: string): Rect {
    const t = this.tileSize
    return this.spriteFrame(name) ?? { x: -t / 2, y: -t, w: t, h: t }
  }

  /** The rectangle a placed sprite covers, in world pixels. */
  spriteRect(p: PlacedSprite): Rect {
    const b = this.spriteBounds(p.placement.sprite)
    return { x: p.x + b.x, y: p.y + b.y, w: b.w, h: b.h }
  }

  /** The placed sprites overlapping a rectangle of the world, from the back to the front. */
  spritesIn(r: Rect): PlacedSprite[] {
    return this.sprites.list.filter((p) => {
      const a = this.spriteRect(p)
      return a.x < r.x + r.w && r.x < a.x + a.w && a.y < r.y + r.h && r.y < a.y + a.h
    })
  }

  /** The placed sprite in front under a world point. */
  spriteAt(p: Point): PlacedSprite | null {
    const list = this.sprites.list
    for (let i = list.length - 1; i >= 0; i--) if (rectContains(this.spriteRect(list[i]), p)) return list[i]
    return null
  }

  /** A placed sprite, found in the maps (null if it is no longer in any). */
  placedSprite(s: SpritePlacement): PlacedSprite | null {
    return this.sprites.by.get(s) ?? null
  }

  /** The maps that place a sprite (it cannot be deleted then). */
  mapsPlacing(sprite: string): string[] {
    return [...this.maps.values()].filter((m) => m.sprites.some((s) => s.sprite === sprite)).map((m) => m.name).sort()
  }

  /** Picks the sprite the pencil places: the Tiles mode works on sprites. */
  setSprite(name: string | null) {
    this.sprite = name
    this.onSprites = true
    if (this.tool !== 'tile') this.setTool('tile')
    else this.emit()
  }

  /** The panel shows the sprites (true) or a tileset: the Tiles mode's tools work on that. */
  showSprites(on: boolean) {
    if (this.drag || this.onSprites === on) return
    this.onSprites = on
    this.emit()
  }

  /** Where a sprite stands with the pointer at `p`: held by the middle of its frame, as an
   * actor is (see `placeAt`). */
  placeSpriteAt(name: string, p: Point): Point {
    return this.placeBy(this.spriteFrame(name), p)
  }

  /**
   * The Tiles mode, on sprites (or the eyedropper on one). Returns whether it was about
   * sprites: false lets the eyedropper pick the tile under the pointer instead.
   */
  private downSprites(p: Point): boolean {
    const hit = this.spriteAt(p)
    if (this.tool === 'picker') {
      if (!hit) return false
      this.setSprite(hit.placement.sprite)
      return true
    }
    if (this.tool === 'eraser') {
      this.drag = { kind: 'unplace', last: { x: p.x, y: p.y }, befores: new Map() }
      this.unplaceAt(p, this.drag.befores)
      return true
    }
    if (hit) {
      this.active = hit.map
      this.drag = { kind: 'sprite', held: hit.placement, start: { x: p.x, y: p.y }, from: { x: hit.x, y: hit.y }, befores: new Map() }
      return true
    }
    if (!this.sprite) {
      this.onMessage('Pick a sprite in the Sprites panel first')
      return true
    }
    const at = this.placeSpriteAt(this.sprite, p)
    const name = this.mapForSprite(at)
    if (!name) {
      this.onMessage('Sprites go inside a map')
      return true
    }
    const m = this.maps.get(name)!
    const befores = new Map([[name, cloneMap(m)]])
    const placement: SpritePlacement = { sprite: this.sprite, x: at.x - m.x * this.tileSize, y: at.y - m.y * this.tileSize }
    m.sprites.push(placement)
    this.actorsChanged()
    this.active = name
    // Held as it lands: dragging puts it where it goes, one undo for both.
    this.drag = { kind: 'sprite', held: placement, start: { x: p.x, y: p.y }, from: at, befores }
    return true
  }

  /** Removes the sprite in front under a point (the eraser), keeping its map as it was before. */
  private unplaceAt(p: Point, befores: Map<string, GameMap>) {
    const hit = this.spriteAt(p)
    if (!hit) return
    const m = this.maps.get(hit.map)!
    if (!befores.has(hit.map)) befores.set(hit.map, cloneMap(m))
    m.sprites = m.sprites.filter((s) => s !== hit.placement)
    this.actorsChanged()
  }

  /** Puts a placed sprite at a world point, in the map it then stands in; it stays where it
   * is when that is outside every map. */
  private moveSprite(s: SpritePlacement, to: Point, befores: Map<string, GameMap>) {
    const was = this.placedSprite(s)
    if (!was) return
    const name = this.mapForSprite(to, was.map)
    if (!name) return
    for (const n of [was.map, name]) if (!befores.has(n)) befores.set(n, cloneMap(this.maps.get(n)!))
    const m = this.maps.get(name)!
    s.x = to.x - m.x * this.tileSize
    s.y = to.y - m.y * this.tileSize
    if (name !== was.map) {
      const old = this.maps.get(was.map)!
      old.sprites = old.sprites.filter((x) => x !== s)
      m.sprites.push(s)
    }
    this.actorsChanged()
  }

  /** A sprite was renamed: every map placing it follows (undo keeps working). Returns the maps changed. */
  renameSprite(from: string, to: string): string[] {
    const changed: string[] = []
    for (const m of this.maps.values()) if (renameSprite(m, from, to)) changed.push(m.name)
    this.history.rewrite((c) => {
      for (const m of c.maps) {
        renameSprite(m.before, from, to)
        renameSprite(m.after, from, to)
      }
      return c
    })
    if (this.sprite === from) this.sprite = to
    this.actorsChanged()
    this.emit()
    return changed
  }

  /** The step actors snap to: half a tile (a whole one when the tile size is odd). */
  get actorStep() {
    return this.tileSize % 2 ? this.tileSize : this.tileSize / 2
  }

  /**
   * Where an actor of a class stands, snapped, its feet near `feet`. Neither its feet nor
   * its box say where it sits in a cell: its sprite's frame does. A sprite is drawn in a
   * frame of the tile size (or of whole tiles), where the character stands as it should
   * in its cell, so the frame's top left goes on a half tile and the feet follow, wherever
   * they are in it: a 16 × 16 sprite fills a cell, or stands between two. An actor that
   * draws no sprite has its feet on half tiles. With snapping off, the feet go on the
   * nearest pixel.
   */
  snapActor(actor: string, feet: Point): Point {
    return this.snapBy(this.actorFrame(actor), feet)
  }

  /** Snaps feet by a frame around them (see `snapActor`): an actor's, or a placed sprite's. */
  snapBy(frame: Rect | null, feet: Point): Point {
    if (!this.snap) return { x: Math.round(feet.x), y: Math.round(feet.y) }
    const f = frame ?? { x: 0, y: 0 }
    const step = this.actorStep
    return { x: Math.round((feet.x + f.x) / step) * step - f.x, y: Math.round((feet.y + f.y) / step) * step - f.y }
  }

  /**
   * Where a new actor stands with the pointer at `p`: the pointer holds its frame by the
   * middle, so a one-tile sprite fills the cell under the pointer. With no frame, the
   * pointer holds its feet, and it stands on the half tile under the pointer.
   */
  placeAt(actor: string, p: Point): Point {
    return this.placeBy(this.actorFrame(actor), p)
  }

  /** Where feet go with the pointer at `p`, by a frame around them (see `placeAt`). */
  private placeBy(f: Rect | null, p: Point): Point {
    if (f) return this.snapBy(f, { x: p.x - f.x - f.w / 2, y: p.y - f.y - f.h / 2 })
    if (!this.snap) return { x: Math.round(p.x), y: Math.round(p.y) }
    const step = this.actorStep
    return { x: Math.round(p.x / step) * step, y: Math.ceil(p.y / step) * step }
  }

  /**
   * The map an actor standing at a world point is in (see `insideMap`). `near` is a map to
   * look in first: the one it was in (an actor moved a little is still in it, and a large
   * game has hundreds of maps to look through).
   */
  mapForActor(p: Point, near?: string): string | null {
    return this.mapHolding(p, near, insideMap)
  }

  /** The map a sprite placed at a world point is in (see `holdsSprite`, and `mapForActor`). */
  mapForSprite(p: Point, near?: string): string | null {
    return this.mapHolding(p, near, holdsSprite)
  }

  private mapHolding(p: Point, near: string | undefined, holds: (m: GameMap, x: number, y: number, tileSize: number) => boolean): string | null {
    const first = near === undefined ? undefined : this.maps.get(near)
    if (first && holds(first, p.x - first.x * this.tileSize, p.y - first.y * this.tileSize, this.tileSize)) return near!
    for (const [name, m] of this.maps) {
      if (holds(m, p.x - m.x * this.tileSize, p.y - m.y * this.tileSize, this.tileSize)) return name
    }
    return null
  }

  /** Chooses the actor to place: the Place tool takes over. */
  setPlacing(actor: string | null) {
    this.placing = actor
    if (actor) this.setTool('place')
    else this.emit()
  }

  /**
   * Sets a value on every selected actor, for each of them alone, or clears it (undefined):
   * they take their code's default again. One undo brings them all back.
   */
  setValue(name: string, value: unknown) {
    if (this.drag || !this.selection.size) return
    this.setValues([...this.selection].map((t) => [t, name, value]))
  }

  /** Sets values on placed actors, each for itself alone (undefined clears it): one undo. */
  private setValues(sets: readonly (readonly [Placement, string, unknown])[]) {
    const befores = new Map<string, GameMap>()
    for (const [t, name, value] of sets) {
      const where = this.placed(t)
      if (!where) continue
      const before = t.values[name]
      if (before === undefined ? value === undefined : value !== undefined && sameValue(before, value)) continue
      if (!befores.has(where.map)) befores.set(where.map, cloneMap(this.maps.get(where.map)!))
      if (value === undefined) delete t.values[name]
      else t.values[name] = structuredClone(value)
    }
    if (!befores.size) return
    this.record(befores)
    this.emit()
  }

  // -------------------------------------------------------------------------
  // Links (place variables)

  /** Where a place is in the world, or null when its map is gone. */
  pointOf(place: Place): Point | null {
    const m = this.maps.get(place.map)
    const t = this.tileSize
    return m ? { x: m.x * t + place.x, y: m.y * t + place.y } : null
  }

  /** What is wrong with a place, or null: a map that is gone, or a point outside its map. */
  placeProblem(place: Place): string | null {
    const m = this.maps.get(place.map)
    if (!m) return `It leads to “${place.map}”, a map that is gone: set it again.`
    if (!insideMap(m, place.x, place.y, this.tileSize)) return `It leads outside “${place.map}”: set it again.`
    return null
  }

  /** The links of a placed actor: its place variables that lead somewhere. */
  linksOf(p: PlacedActor): Link[] {
    const out: Link[] = []
    for (const name of this.placeVariables(p.placement.actor)) {
      const v = p.placement.values[name]
      if (isPlace(v)) out.push({ from: p, name, place: v, to: this.pointOf(v), broken: this.placeProblem(v) !== null })
    }
    return out
  }

  /** The links to draw: the selected actors', or with `showLinks`, every one. */
  links(): Link[] {
    const from = this.showLinks ? this.index.list : [...this.selection].flatMap((t) => this.placed(t) ?? [])
    return from.flatMap((p) => this.linksOf(p))
  }

  /** The handles of the selected actors' links, with the Select tool. */
  linkHandles(): LinkHandle[] {
    if (this.mode !== 'maps' || this.tool !== 'select') return []
    const out: LinkHandle[] = []
    for (const t of this.selection) {
      const p = this.placed(t)
      if (!p) continue
      this.placeVariables(t.actor).forEach((name, i) => {
        const v = t.values[name]
        const to = isPlace(v) ? this.pointOf(v) : null
        if (to) return out.push({ placement: t, name, at: to, set: true })
        // Beside the actor, at its right, one under the other.
        const r = this.actorRect(p)
        const gap = this.handleReach * 2
        out.push({ placement: t, name, at: { x: r.x + r.w + gap, y: r.y + r.h / 2 + i * gap }, set: false })
      })
    }
    return out
  }

  /** The handle of a link under a point, if any: the nearest. */
  linkHandleAt(p: Point): LinkHandle | null {
    let best: LinkHandle | null = null
    let bestD = this.handleReach
    for (const h of this.linkHandles()) {
      const d = Math.hypot(h.at.x - p.x, h.at.y - p.y)
      if (d <= bestD) {
        best = h
        bestD = d
      }
    }
    return best
  }

  /** The links being set (a handle dragged, or Pick), from these actors. */
  get linking(): { placements: readonly Placement[]; name: string } | null {
    if (this.drag?.kind === 'link') return this.drag
    if (this.aiming && this.selection.size) return { placements: [...this.selection], name: this.aiming }
    return null
  }

  /**
   * Where a link dropped at `p` leads: onto the feet of the actor under it (other than the
   * ones it starts from), or the point, snapped like an actor's feet. Null outside the maps.
   */
  linkDrop(p: Point, from: readonly Placement[]): { at: Point; map: string; onto: Placement | null } | null {
    const hit = this.actorAt(p)
    const onto = hit && !from.includes(hit) ? hit : null
    const step = this.snap ? this.actorStep : 1
    const at = onto ? this.placed(onto)! : { x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step }
    const map = onto ? this.placed(onto)!.map : this.mapForActor(at)
    return map ? { at: { x: at.x, y: at.y }, map, onto } : null
  }

  /** Picks where the selected actors' place variable leads: the next click sets it. */
  aim(name: string | null) {
    this.aiming = name && this.selection.size ? name : null
    this.emit()
  }

  /**
   * Sets where a link leads, dropped at `p`. With `both`, dropped on another actor with the
   * same place variable (a door on a door), that one leads back here: one undo for the two.
   */
  private dropLink(placements: readonly Placement[], name: string, p: Point, both: boolean) {
    const drop = this.linkDrop(p, placements)
    if (!drop) return this.onMessage('A place is on a map: drop it on one')
    const m = this.maps.get(drop.map)!
    const t = this.tileSize
    const value: Place = { map: drop.map, x: drop.at.x - m.x * t, y: drop.at.y - m.y * t }
    const sets: [Placement, string, Place][] = placements.map((a) => [a, name, value])
    const back = both && drop.onto && placements.length === 1 && this.placeVariables(drop.onto.actor).includes(name)
    if (back) {
      const from = placements[0]
      sets.push([drop.onto!, name, { map: this.placed(from)!.map, x: from.x, y: from.y }])
    }
    this.setValues(sets)
    if (back) this.onMessage('Linked both ways')
  }

  /** Every place leading into a map, in every map, changed by `change`. Returns the maps changed. */
  private changePlacesInto(map: string, change: (p: Place) => Place, befores?: Map<string, GameMap>): string[] {
    const changed: string[] = []
    for (const [name, m] of this.maps) {
      let before: GameMap | null = null
      for (const t of m.actors) {
        for (const v of this.placeVariables(t.actor)) {
          const p = t.values[v]
          if (!isPlace(p) || p.map !== map) continue
          before ??= cloneMap(m)
          t.values[v] = change(p)
        }
      }
      if (!before) continue
      changed.push(name)
      if (befores && !befores.has(name)) befores.set(name, before)
    }
    return changed
  }

  /** Removes the selected actors. */
  deleteSelection() {
    if (this.drag || !this.selection.size) return
    const befores = new Map<string, GameMap>()
    for (const [name, m] of this.maps) {
      if (!m.actors.some((t) => this.selection.has(t))) continue
      befores.set(name, cloneMap(m))
      m.actors = m.actors.filter((t) => !this.selection.has(t))
      this.actorsChanged()
    }
    this.selection = new Set()
    this.record(befores)
    this.emit()
  }

  /** Moves the selected actors by (dx, dy) world pixels, with arrow keys. */
  nudge(dx: number, dy: number) {
    if (this.drag || !this.selection.size) return
    const from = this.selectedFrom()
    const befores = new Map<string, GameMap>()
    if (this.moveActors(from, { x: dx, y: dy }, befores)) this.record(befores)
    this.emit()
  }

  /** Copies the selected actors. */
  copy() {
    const placed = [...this.selection].map((t) => this.placed(t)).filter((p): p is PlacedActor => p !== null)
    if (!placed.length) return
    // A loop, not Math.min(...list): a spread passes each item as an argument, and browsers
    // allow 65,536 to a few hundred thousand of them (⌘C of every actor of a large game threw).
    let left = Infinity
    let top = Infinity
    for (const p of placed) {
      if (p.x < left) left = p.x
      if (p.y < top) top = p.y
    }
    this.clipboard = placed.sort((a, b) => a.y - b.y).map((p) => ({ ...clonePlacement(p.placement), x: p.x - left, y: p.y - top }))
    this.copiedAt = { x: left, y: top }
    this.pastes = 0
  }

  get canPaste() {
    return this.clipboard.length > 0
  }

  /**
   * Pastes the actors copied: at the pointer when it is on a map (it holds the top one, as
   * when placing it), else next to where they were copied (one step further at each
   * paste). The ones that would fall outside every map are left out. The actors pasted
   * become the selection.
   */
  paste() {
    if (this.drag || !this.clipboard.length) return
    const step = this.actorStep
    let at: Point | null = null
    const hv = this.hover
    if (hv) {
      const top = this.clipboard[0]
      const feet = this.placeAt(top.actor, hv)
      if (this.mapForActor(feet)) at = { x: feet.x - top.x, y: feet.y - top.y }
    }
    if (!at) {
      this.pastes++
      at = { x: this.copiedAt.x + this.pastes * step, y: this.copiedAt.y + this.pastes * step }
    }
    this.add(this.clipboard.map((c) => ({ ...clonePlacement(c), x: at.x + c.x, y: at.y + c.y })))
  }

  /** Copies the selected actors and pastes them one step aside. */
  duplicate() {
    if (this.drag || !this.selection.size) return
    const hover = this.hover
    this.copy()
    this.hover = null
    this.paste()
    this.hover = hover
  }

  /** Adds actors at world positions, in the maps they stand in, and selects them. */
  private add(list: Placement[]) {
    const befores = new Map<string, GameMap>()
    const added = new Set<Placement>()
    for (const c of list) {
      const name = this.mapForActor(c)
      if (!name) continue
      const m = this.maps.get(name)!
      if (!befores.has(name)) befores.set(name, cloneMap(m))
      const t = { ...c, x: c.x - m.x * this.tileSize, y: c.y - m.y * this.tileSize }
      m.actors.push(t)
      added.add(t)
      this.actorsChanged()
    }
    if (!added.size) {
      this.onMessage('Actors go inside a map')
      return
    }
    this.setTool(this.mode === 'maps' && this.tool !== 'move' ? this.tool : 'select')
    this.selectedMap = null
    this.selection = added
    this.record(befores)
    this.emit()
  }

  /** Where each selected actor is, in world pixels. */
  private selectedFrom(): Map<Placement, Point> {
    const from = new Map<Placement, Point>()
    for (const t of this.selection) {
      const p = this.placed(t)
      if (p) from.set(t, { x: p.x, y: p.y })
    }
    return from
  }

  /**
   * Puts actors at their place in `from` moved by `delta`, each in the map it then stands
   * in (keeping the maps' state in `befores` first). All or nothing: when one would leave
   * every map, none moves, and it returns false.
   */
  private moveActors(from: Map<Placement, Point>, delta: Point, befores: Map<string, GameMap>): boolean {
    const targets: [Placement, string, Point][] = []
    const index = this.index
    for (const [actor, p] of from) {
      const to = { x: p.x + delta.x, y: p.y + delta.y }
      const name = this.mapForActor(to, index.entries.get(actor)!.placed.map)
      if (!name) return false
      targets.push([actor, name, to])
    }
    for (const [actor, name, to] of targets) {
      const e = index.entries.get(actor)!
      const owner = e.placed.map
      const m = this.maps.get(name)!
      for (const n of [owner, name]) if (!befores.has(n)) befores.set(n, cloneMap(this.maps.get(n)!))
      actor.x = to.x - m.x * this.tileSize
      actor.y = to.y - m.y * this.tileSize
      if (owner !== name) {
        const old = this.maps.get(owner)!
        old.actors.splice(old.actors.indexOf(actor), 1)
        m.actors.push(actor)
      }
      // Moved in the index too, rather than building it again for every step of a drag.
      Object.assign(e.placed, { map: name, x: to.x, y: to.y })
      this.list(index, e)
      index.sorted = false
    }
    return true
  }

  // -------------------------------------------------------------------------
  // Maps (creating, renaming and deleting are not undoable, like sprites)

  addMap(map: GameMap) {
    this.maps.set(map.name, map)
    this.actorsChanged()
    this.active = map.name
    this.emit()
  }

  /**
   * A copy of a map, named `to`, in the free space closest to its right, one cell apart:
   * two maps that touch are open to each other, and a copy joined to its original by
   * chance would let the game walk into it. Its places leading into the map itself lead
   * into the copy (a door to another room of it), the others where they led. Not added
   * yet: it is saved first, then added (`addMap`). Null when there is no such map.
   */
  mapCopy(from: string, to: string): GameMap | null {
    const m = this.maps.get(from)
    if (!m) return null
    const copy = cloneMap(m)
    copy.name = to
    const spot = this.layout.freeSpot(m.width, m.height, { x: m.x + m.width + 1, y: m.y }, 1)
    copy.x = spot.x
    copy.y = spot.y
    // Places are kept from their map's top left: a new name is all they need.
    for (const t of copy.actors) {
      for (const v of this.placeVariables(t.actor)) {
        const p = t.values[v]
        if (isPlace(p) && p.map === from) t.values[v] = { ...p, map: to }
      }
    }
    return copy
  }

  /** A map changed on disk becomes the version read, as one step of undo (undoing brings
   * the editor's version back, and saves it). Its actors selected stay selected. */
  reloadMap(map: GameMap) {
    const current = this.maps.get(map.name)
    if (!current || sameMap(current, map)) return
    this.history.push({ maps: [{ name: map.name, before: cloneMap(current), after: cloneMap(map) }] })
    const selected = current.actors.flatMap((t, i) => (this.selection.delete(t) ? [i] : []))
    this.maps.set(map.name, map)
    this.actorsChanged()
    for (const i of selected) if (map.actors[i]) this.selection.add(map.actors[i])
    this.emit()
  }

  removeMap(name: string) {
    if (this.drag) this.drag = null
    this.selection = new Set([...this.selection].filter((t) => !this.maps.get(name)?.actors.includes(t)))
    this.maps.delete(name)
    this.actorsChanged()
    if (this.active === name) this.active = null
    if (this.selectedMap === name) this.selectedMap = null
    this.history.rewrite((c) => {
      const maps = c.maps.filter((m) => m.name !== name)
      return maps.length ? { maps } : null
    })
    this.emit()
  }

  /** Renames a map; the places leading into it follow. Returns the maps changed by that, to save. */
  renameMap(from: string, to: string): string[] {
    const m = this.maps.get(from)
    if (!m) return []
    this.maps.delete(from)
    m.name = to
    this.maps.set(to, m)
    this.actorsChanged()
    if (this.active === from) this.active = to
    if (this.selectedMap === from) this.selectedMap = to
    // Places are kept by map name: those leading into it lead into it still, in the history too.
    const follow = (p: Place) => ({ ...p, map: to })
    const changed = this.changePlacesInto(from, follow)
    const retarget = (g: GameMap) => {
      for (const t of g.actors) {
        for (const v of this.placeVariables(t.actor)) {
          const p = t.values[v]
          if (isPlace(p) && p.map === from) t.values[v] = follow(p)
        }
      }
      return g
    }
    const rename = (g: GameMap) => ({ ...g, name: to })
    this.history.rewrite((c) => ({
      maps: c.maps.map((m) => {
        const r = m.name === from ? { name: to, before: rename(m.before), after: rename(m.after) } : m
        return { name: r.name, before: retarget(cloneMap(r.before)), after: retarget(cloneMap(r.after)) }
      }),
    }))
    this.emit()
    return changed
  }

  /** A tileset was renamed: every map follows (undo keeps working). Returns the maps changed. */
  renameTileset(from: string, to: string): string[] {
    const changed: string[] = []
    for (const m of this.maps.values()) if (renameTileset(m, from, to)) changed.push(m.name)
    this.history.rewrite((c) => {
      for (const m of c.maps) {
        renameTileset(m.before, from, to)
        renameTileset(m.after, from, to)
      }
      return c
    })
    this.emit()
    return changed
  }

  // -------------------------------------------------------------------------
  // Tools

  setTool(tool: WorldTool) {
    if (this.drag) return
    this.aiming = null
    this.tool = tool
    this.mode = modeOf(tool)
    this.lastTool[this.mode] = tool
    if (this.mode !== 'maps') {
      this.selection = new Set()
      this.selectedMap = null
    }
    this.emit()
  }

  /** Selects a map (Maps mode): the actors selected are left. */
  selectMap(name: string | null) {
    if (name !== null && !this.maps.has(name)) return
    if (this.mode !== 'maps') this.setMode('maps')
    this.selection = new Set()
    this.selectedMap = name
    if (name) this.active = name
    this.emit()
  }

  /** Selects actors (Maps mode), in place of the map or actors selected. */
  select(actors: Iterable<Placement>) {
    if (this.mode !== 'maps') this.setMode('maps')
    this.aiming = null
    this.selection = new Set(actors)
    this.selectedMap = null
    this.emit()
  }

  /** Selects nothing. */
  deselect() {
    this.aiming = null
    this.selection = new Set()
    this.selectedMap = null
    this.emit()
  }

  /** Switches to a mode, with the tool last used in it. */
  setMode(mode: WorldMode) {
    this.setTool(this.lastTool[mode])
  }

  /** Picks tiles in a tileset to stamp (the Tile tool): the Tiles mode works on tiles. */
  setBrush(brush: Brush | null) {
    this.brush = brush
    if (brush) this.onSprites = false
    if (brush && this.tool !== 'tile') this.setTool('tile')
    else this.emit()
  }

  /** Turns the block of tiles to stamp a quarter turn clockwise (the stamp bar). */
  turnBrush() {
    if (this.brush) this.setBrush({ ...this.brush, turn: turnRight(this.brush.turn) })
  }

  /** Mirrors the block of tiles to stamp, left to right or top to bottom (the stamp bar). */
  mirrorBrush(vertical: boolean) {
    if (this.brush) this.setBrush({ ...this.brush, turn: turnMirrored(this.brush.turn, vertical) })
  }

  /** The size of the block the brush stamps on the map, in cells: turned a quarter, its
   * width and height swap. */
  get brushSize(): { w: number; h: number } {
    const b = this.brush
    if (!b) return { w: 1, h: 1 }
    return b.turn & 1 ? { w: b.h, h: b.w } : { w: b.w, h: b.h }
  }

  /** The tiles the brush would stamp with its top left at a cell, as [cell, tile] pairs. */
  stampAt(c: Point): [Point, Tile][] {
    const b = this.brush
    if (!b) return []
    const out: [Point, Tile][] = []
    for (let y = 0; y < b.h; y++) {
      for (let x = 0; x < b.w; x++) {
        // Where this tile of the block goes: mirrored first, then turned, like each tile.
        let at = { x: b.turn & MIRRORED ? b.w - 1 - x : x, y }
        let [w, h] = [b.w, b.h]
        for (let i = 0; i < (b.turn & 3); i++) {
          at = { x: h - 1 - at.y, y: at.x }
          ;[w, h] = [h, w]
        }
        const tile: Tile = { tileset: b.tileset, col: b.col + x, row: b.row + y }
        if (b.turn) tile.turn = b.turn
        out.push([{ x: c.x + at.x, y: c.y + at.y }, tile])
      }
    }
    return out
  }

  // -------------------------------------------------------------------------
  // Pointer (world pixels)

  down(p: Point) {
    if (this.drag) return
    if (this.mode === 'maps' && this.tool !== 'move') {
      this.downActors(p)
      this.emit()
      return
    }
    if (this.mode === 'tiles' && (this.onSprites || this.tool === 'picker') && this.downSprites(p)) {
      this.emit()
      return
    }
    const name = this.hitTest(p)
    if (!name) return
    this.active = name
    const map = this.maps.get(name)!
    const c = this.cellOf(p)
    switch (this.tool) {
      case 'move':
        // The map moved is the one selected.
        this.selection = new Set()
        this.selectedMap = name
        this.drag = { kind: 'place', name, start: { x: p.x, y: p.y }, origin: { x: map.x, y: map.y }, before: cloneMap(map) }
        break
      case 'tile':
      case 'eraser':
        if (this.tool === 'tile' && !this.brush) {
          this.onMessage('Pick a tile in a tileset first')
          break
        }
        this.drag = { kind: 'paint', name, before: cloneMap(map), start: c, last: c }
        this.paint(map, c, c)
        break
      case 'picker': {
        const t = cellAt(map, c.x, c.y)
        if (t) this.setBrush({ tileset: t.tileset, col: t.col, row: t.row, w: 1, h: 1, turn: t.turn ?? 0 })
        break
      }
    }
    this.emit()
  }

  /**
   * Maps mode, but Move map. Place: a click drops the class picked, in the cell under the pointer (see
   * `placeAt`). Select: a click on an actor selects it (Shift: adds or removes it) and
   * dragging moves the whole selection; dragging on the ground draws a box that selects
   * what it touches.
   */
  private downActors(p: Point) {
    // Pick (the inspector), or a link's handle: where it leads is set where it is let go.
    const handle = this.linking ? null : this.tool === 'select' ? this.linkHandleAt(p) : null
    const link = this.linking ?? (handle && { placements: [handle.placement], name: handle.name })
    if (link) {
      this.aiming = null
      this.drag = { kind: 'link', placements: [...link.placements], name: link.name }
      return
    }
    if (this.tool === 'place') {
      if (!this.placing) return this.onMessage('Pick an actor in the Actors panel first')
      const at = this.placeAt(this.placing, p)
      this.add([{ actor: this.placing, ...at, values: {} }])
      return
    }
    if (this.tool === 'remove') {
      this.drag = { kind: 'remove', last: { x: p.x, y: p.y }, befores: new Map() }
      this.removeAt(p, this.drag.befores)
      return
    }
    const hit = this.actorAt(p)
    this.selectedMap = null
    if (!hit) {
      const base = this.shift ? new Set(this.selection) : new Set<Placement>()
      this.selection = new Set(base)
      this.drag = { kind: 'box', start: { x: p.x, y: p.y }, end: { x: p.x, y: p.y }, base }
      return
    }
    if (this.shift) {
      if (this.selection.has(hit)) this.selection.delete(hit)
      else this.selection.add(hit)
      return
    }
    if (!this.selection.has(hit)) this.selection = new Set([hit])
    this.active = this.placed(hit)!.map
    this.drag = { kind: 'actors', start: { x: p.x, y: p.y }, from: this.selectedFrom(), befores: new Map(), held: hit }
  }

  /** Removes the actor in front under a point (Eraser), keeping its map as it was before. */
  private removeAt(p: Point, befores: Map<string, GameMap>) {
    const hit = this.actorAt(p)
    if (!hit) return
    const name = this.placed(hit)!.map
    const m = this.maps.get(name)!
    if (!befores.has(name)) befores.set(name, cloneMap(m))
    m.actors = m.actors.filter((t) => t !== hit)
    this.actorsChanged()
    this.selection.delete(hit)
  }

  /** Shift held (set by the page): adds to the selection instead of replacing it. */
  shift = false

  /** The box being drawn to select actors, in world pixels. */
  get selectBox(): Rect | null {
    const d = this.drag
    if (d?.kind !== 'box') return null
    return { x: Math.min(d.start.x, d.end.x), y: Math.min(d.start.y, d.end.y), w: Math.abs(d.end.x - d.start.x), h: Math.abs(d.end.y - d.start.y) }
  }

  /** Starts resizing a map by one of its corners (Move tool): the opposite corner stays,
   * and the tiles stay where they are in the world. */
  startResize(name: string, corner: Corner, p: Point) {
    if (this.drag || !this.maps.has(name)) return
    this.active = name
    this.selection = new Set()
    this.selectedMap = name
    const origin = this.cellRect(name)!
    this.drag = { kind: 'resize', name, corner, start: { x: p.x, y: p.y }, origin, rect: origin, before: cloneMap(this.maps.get(name)!) }
    this.emit()
  }

  move(p: Point) {
    this.hover = { x: p.x, y: p.y }
    const d = this.drag
    // Picking where a link leads: the arrow follows the pointer.
    if (!d) return this.aiming ? this.emit() : this.emitPointer()
    if (d.kind === 'link') return this.emit()
    if (d.kind === 'actors') {
      // The actor held snaps (see `snapActor`); the others keep their places relative to it.
      const from = d.from.get(d.held)!
      const to = this.snapActor(d.held.actor, { x: from.x + p.x - d.start.x, y: from.y + p.y - d.start.y })
      const delta = { x: to.x - from.x, y: to.y - from.y }
      // Outside every map: they wait at their last place inside.
      this.moveActors(d.from, delta, d.befores)
      return this.emit()
    }
    if (d.kind === 'remove' || d.kind === 'unplace') {
      // Every pixel on the way: a quick stroke misses nothing it crosses.
      for (const q of linePoints(Math.round(d.last.x), Math.round(d.last.y), Math.round(p.x), Math.round(p.y))) {
        if (d.kind === 'remove') this.removeAt(q, d.befores)
        else this.unplaceAt(q, d.befores)
      }
      d.last = { x: p.x, y: p.y }
      return this.emit()
    }
    if (d.kind === 'sprite') {
      // Snapped by its frame, as an actor dragged.
      const to = this.snapBy(this.spriteFrame(d.held.sprite), { x: d.from.x + p.x - d.start.x, y: d.from.y + p.y - d.start.y })
      this.moveSprite(d.held, to, d.befores)
      return this.emit()
    }
    if (d.kind === 'box') {
      d.end = { x: p.x, y: p.y }
      const box = this.selectBox!
      this.selection = new Set(d.base)
      for (const t of this.actorsIn(box)) this.selection.add(t.placement)
      return this.emit()
    }
    const map = this.maps.get(d.name)
    if (!map) return this.emit()
    const t = this.tileSize
    if (d.kind === 'place') {
      map.x = d.origin.x + Math.round((p.x - d.start.x) / t)
      map.y = d.origin.y + Math.round((p.y - d.start.y) / t)
      this.actorsChanged()
    } else if (d.kind === 'resize') {
      const min = this.minCells
      const r = resizeRect(d.origin, d.corner, Math.round((p.x - d.start.x) / t), Math.round((p.y - d.start.y) / t), this.layout.others(d.name), {
        min,
        max: { w: MAX_MAP_CELLS, h: MAX_MAP_CELLS },
      })
      // Squeezed by a neighbor below one screen: it stays as it was.
      if (r.w >= min.w && r.h >= min.h && (r.x !== d.rect.x || r.y !== d.rect.y || r.w !== d.rect.w || r.h !== d.rect.h)) {
        d.rect = r
        this.maps.set(d.name, reframe(d.before, r.x, r.y, r.w, r.h, this.tileSize))
        this.actorsChanged()
      }
    } else {
      const c = this.cellOf(p)
      for (const q of linePoints(d.last.x, d.last.y, c.x, c.y)) this.paint(map, q, d.start)
      d.last = c
    }
    this.emit()
  }

  up(p: Point & { alt?: boolean }) {
    const d = this.drag
    this.drag = null
    if (!d) return
    if (d.kind === 'link') {
      this.dropLink(d.placements, d.name, p, !!p.alt)
      return this.emit()
    }
    if (d.kind === 'actors' || d.kind === 'remove' || d.kind === 'sprite' || d.kind === 'unplace') {
      // A whole stroke of the Eraser is one change: one undo brings it all back.
      this.record(d.befores)
      return this.emit()
    }
    if (d.kind === 'box') return this.emit()
    const map = this.maps.get(d.name)
    if (!map) return this.emit()
    // Maps never overlap (they may touch): closest free place.
    if (d.kind === 'place') Object.assign(map, this.layout.settle(d.name))
    const befores = new Map([[d.name, d.before]])
    // Resized from a corner above or left: the places leading into it stay where they were
    // in the world, as its actors do (see `reframe`).
    if (d.kind === 'resize') {
      const t = this.tileSize
      const dx = (d.before.x - map.x) * t
      const dy = (d.before.y - map.y) * t
      if (dx || dy) this.changePlacesInto(d.name, (q) => ({ ...q, x: q.x + dx, y: q.y + dy }), befores)
    }
    this.actorsChanged()
    this.record(befores)
    this.emit()
  }

  leave() {
    this.hover = null
    this.emitPointer()
  }

  /** Paints at a cell, in a stroke started at `start`: a block of tiles is stamped on a
   * grid of its own size from there, so dragging repeats it whole instead of smearing it. */
  private paint(map: GameMap, c: Point, start: Point) {
    if (this.tool === 'eraser') {
      setCell(map, c.x, c.y, null)
      return
    }
    if (!this.brush) return
    const b = this.brushSize
    const at = {
      x: start.x + Math.floor((c.x - start.x) / b.w) * b.w,
      y: start.y + Math.floor((c.y - start.y) / b.h) * b.h,
    }
    for (const [cell, tile] of this.stampAt(at)) setCell(map, cell.x, cell.y, tile)
  }

  // -------------------------------------------------------------------------
  // History

  /** Keeps a change of the maps that changed (from their state before), and has them saved. */
  private record(befores: Map<string, GameMap>) {
    const maps: MapChange[] = []
    for (const [name, before] of befores) {
      const after = this.maps.get(name)
      if (after && !sameMap(before, after)) maps.push({ name, before, after: cloneMap(after) })
    }
    if (!maps.length) return
    this.history.push({ maps })
    for (const m of maps) this.onEdit(m.name)
  }

  get canUndo() {
    return this.history.canUndo
  }

  get canRedo() {
    return this.history.canRedo
  }

  undo() {
    if (this.drag) return
    const c = this.history.undo()
    if (c) this.restore(c.maps.map((m) => [m.name, m.before]))
  }

  redo() {
    if (this.drag) return
    const c = this.history.redo()
    if (c) this.restore(c.maps.map((m) => [m.name, m.after]))
  }

  private restore(states: [string, GameMap][]) {
    // The maps become copies: the actors selected are found again by their place in them,
    // so that undoing a value keeps the actors it was set on selected.
    const selected = [...this.maps].flatMap(([name, m]) => m.actors.flatMap((t, i) => (this.selection.has(t) ? [[name, i] as const] : [])))
    for (const [name, map] of states) {
      if (!this.maps.has(name)) continue
      this.maps.set(name, cloneMap(map))
      this.actorsChanged()
      this.active = name
      this.onEdit(name)
    }
    this.selection = new Set(selected.map(([name, i]) => this.maps.get(name)!.actors[i]).filter((t) => t !== undefined))
    this.emit()
  }
}

/**
 * What a change takes in memory, for History: each copy of a map is 4 bytes a cell, about
 * 150 for each actor and its values, and 60 for each placed sprite.
 */
function changeBytes(c: Change): number {
  const bytes = (m: GameMap) => 100 + m.cells.length * 4 + m.actors.length * 150 + m.sprites.length * 60
  return c.maps.reduce((sum, m) => sum + bytes(m.before) + bytes(m.after), 0)
}

function sameMap(a: GameMap, b: GameMap) {
  if (a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height) return false
  if (a.actors.length !== b.actors.length) return false
  if (a.actors.some((t, i) => t.actor !== b.actors[i].actor || t.x !== b.actors[i].x || t.y !== b.actors[i].y || !sameValue(t.values, b.actors[i].values))) return false
  if (a.sprites.length !== b.sprites.length) return false
  if (a.sprites.some((s, i) => s.sprite !== b.sprites[i].sprite || s.x !== b.sprites[i].x || s.y !== b.sprites[i].y)) return false
  return sameCells(a, b)
}
