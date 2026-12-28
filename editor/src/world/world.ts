// The world editor's state and tools, with no knowledge of the DOM.
//
// The whole game sits in one world: every map at its place, like every sprite on the
// board. Pointer coordinates are world pixels (what the view shows); maps are stored in
// cells of the game's tile size. Maps are moved and resized like sprites on the board, and
// never overlap. Undo covers every map.
//
// The page has three modes, and in each only one kind of thing reacts, with the tools for it:
// - Maps: a press on a map selects it, a drag moves it, whatever is on it, and its corners
//   resize it. The mode is the tool: there is none to choose. An actor or a sprite is selected
//   there from the page's list of maps only.
// - Tiles: painting, with what the pencil holds (the pencil, Fill, the rectangle), the eraser and
//   the eyedropper. The actors and sprites fade, out of the way: painting under a villager never
//   grabs it, and none stays selected.
// - Objects: actors and placed sprites alike. Select takes them (a drag on the ground draws a box
//   around them), to drag, nudge, copy, paste, turn or delete them. The pencil puts one down
//   where pressed, held until let go (dragging puts it where it goes) and then selected; a press
//   on one already placed drags it instead. The eraser and the eyedropper take what is in front.
// Each mode keeps its tool. One selection holds either things or a map.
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
// runtime/world.ts) are scenery, snapped like actors. The pencil's sprite turns like the
// tiles' block (mirrored, quarter turns), and so do the sprites selected, in their place:
// place a chair (it is selected), flip it.
//
// (runtime/world.ts is the game's world of actors: a different file in a different folder.)

import { Model } from '../model'
import { rectContains, linePoints, type Point, type Rect } from '../bitmap'
import { Grid, type Listed } from '../../../runtime/grid'
import { Layout, resizeRect, type Corner, boundsOf } from '../layout'
import { History } from '../history'
import { sameValue } from '../actors'
import { isPlace, type Place } from '../../../runtime/values'
import { holdsAutoIn, type TileAnimation } from '../../../runtime/maps'
import { MIRRORED, turnMirrored, turnRight, turnedAround, type Turn } from '../../../runtime/tilecodes'
import type { AutotileFormat } from '../../../runtime/autotiles'
import { cloneMap, clonePlacement, eraseCell, holdsAnimation, holdsSprite, insideMap, newActorId, paintCells, reframe, renameActor, renameAnimation, renameSprite, renameTileset, sameCells, tilesAt, tilesetsOf, type GameMap, type Placement, type SpritePlacement, type Tile } from '../map'

/** What reacts on the maps, and what the panel beside them shows. */
export type WorldMode = 'maps' | 'tiles' | 'objects'
export type WorldTool = 'select' | 'pencil' | 'eraser' | 'fill' | 'rect' | 'picker'

/** The modes, in the order a map is made (made, painted, peopled), each with its tools. */
export const MODES: Record<WorldMode, readonly WorldTool[]> = {
  maps: [],
  tiles: ['pencil', 'eraser', 'fill', 'rect', 'picker'],
  objects: ['select', 'pencil', 'eraser', 'picker'],
}

/** What is under a point: the actor or the placed sprite in front. */
export type Thing = { actor: Placement; sprite?: undefined } | { sprite: SpritePlacement; actor?: undefined }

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

/**
 * A place or a link a placed actor declares, set: an arrow from it to where it leads. A
 * place leads to a point; a link to another placed actor, by its id (see runtime/values.ts).
 */
export interface Link {
  from: PlacedActor
  name: string
  /** A place's value; for a link, where its target stands (in its map). */
  place: Place
  /** Where it leads in the world, or null when its map (or its target) is gone. */
  to: Point | null
  /** It leads where the game cannot go: a map that is gone, outside its map, a target deleted. */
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
  /** The placed actors by id: what links lead to. */
  byId: Map<string, Placement>
}

/**
 * Tiles picked in a tileset, stamped as a block: its top left corner and size in the tileset,
 * in tiles, and how the block is turned on the map (see `Turn` in runtime/tilecodes.ts): the
 * whole block turns, each tile in it and their places.
 */
export interface Brush {
  tileset: string
  col: number
  row: number
  w: number
  h: number
  turn: Turn
  /** An animation of the tileset instead, by its name: one cell (`w`, `h` 1). */
  anim?: string
  /** The tileset's autotile instead (see runtime/autotiles.ts): one cell. */
  auto?: true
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
  /** The rectangle being dragged across a map, from the cell pressed to the one under the
   * pointer: painted as it goes, over the map as it was before. */
  | { kind: 'rect'; name: string; before: GameMap; start: Point; end: Point }
  /** The map selected, moved by a drag inside it. */
  | { kind: 'map'; name: string; start: Point; origin: Point; before: GameMap }
  | { kind: 'resize'; name: string; corner: Corner; start: Point; origin: Rect; rect: Rect; before: GameMap }
  /** The selected actors and sprites being dragged, from where each was (world pixels),
   * the one held snapping. Every map they have been in keeps its state from before the
   * drag (and from before the one held was put down, when the pencil just placed it). */
  | { kind: 'things'; start: Point; actors: Map<Placement, Point>; sprites: Map<SpritePlacement, Point>; befores: Map<string, GameMap>; held: Thing }
  /** The eraser going over the maps in the Objects mode, removing every actor and sprite it passes over. */
  | { kind: 'erase'; last: Point; befores: Map<string, GameMap> }
  /** A box drawn to select the actors and sprites it touches, added to the base ones (Shift held). */
  | { kind: 'box'; start: Point; end: Point; base: Set<Placement>; baseSprites: Set<SpritePlacement> }
  /** Where the place variable `name` of these actors leads, being dropped. */
  | { kind: 'link'; placements: Placement[]; name: string }

export class World extends Model {
  readonly maps = new Map<string, GameMap>()
  mode: WorldMode = 'tiles'
  /** The tool each mode was left with. */
  private readonly held: Record<'tiles' | 'objects', WorldTool> = { tiles: 'pencil', objects: 'select' }
  brush: Brush | null = null
  /** The game's tile size, and its screen in tiles (game.json). */
  tileSize = 16
  screen = { columns: 20, rows: 11 }
  /** The map last touched: drawn on top, its corners highlighted. */
  active: string | null = null
  /** Pointer position, in world pixels. */
  hover: Point | null = null
  /** The actor the pencil places in the Objects mode (by name). */
  placing: string | null = null
  /** The actors selected. The very objects in the maps' lists. */
  selection = new Set<Placement>()
  /** The placed sprites selected, with the actors. */
  spriteSelection = new Set<SpritePlacement>()
  /** The map selected, instead of actors and sprites: its corners show, to resize it. */
  selectedMap: string | null = null
  /** Actors and sprites copied (⌘C), from the top left of all of them, in world pixels. */
  private clipboard: { actors: Placement[]; sprites: SpritePlacement[] } = { actors: [], sprites: [] }
  /** Where they were copied from, and how many times pasted there (each paste steps aside). */
  private copiedAt: Point = { x: 0, y: 0 }
  private pastes = 0
  /**
   * An actor's picture around its feet, in game pixels (what the view draws and what a
   * click hits), or null when it has none: the world has no knowledge of the game's code.
   */
  actorBounds: (actor: string) => Rect | null = () => null
  /** The game's layers, from the bottom up, and the default one's place (see runtime/layers.ts). */
  layers: string[] = ['main']
  defaultLayer = 0
  /** The layer of a tileset's tile, by its place from the bottom, as the tileset on the board
   * says now (the page knows the board): painting puts it there, the view draws it there. */
  tileLayer: (tileset: string, col: number, row: number) => number = () => this.defaultLayer
  /** An animation of a tileset, as the tileset on the board says now (the page knows the board), or null when it has none of that name. */
  animationOf: (tileset: string, name: string) => TileAnimation | null = () => null
  /** A tileset's autotile format, or null for a plain one (the page knows the board; see runtime/autotiles.ts). */
  tilesetFormat: (tileset: string) => AutotileFormat | null = () => null
  /** How many frames a tileset has: an autotile may have more than one, played in step. */
  tilesetFrames: (tileset: string) => number = () => 1
  /** The layer an actor is drawn on, as its code's header says (the page runs the code). */
  actorLayer: (actor: string) => number = () => this.defaultLayer
  /** The layer a placed sprite is drawn on, as its art says (the page knows the board). */
  spriteLayer: (sprite: string) => number = () => this.defaultLayer
  /** What the eraser takes away in the Tiles mode: the tiles of one layer (its place from the
   * bottom), chosen in its bar, or of all (null). Nothing else ever chooses a layer. */
  eraseLayer: number | null = null
  /** The frame of an actor's sprite around its feet, which it snaps by, or null (see `snapActor`). */
  actorFrame: (actor: string) => Rect | null = () => null
  /** Actors snap to half tiles (the default), or go anywhere by the pixel (the page's toggle). */
  snap = true
  /** The names of an actor's place variables, as its code declares them (the page knows the code). */
  placeVariables: (actor: string) => readonly string[] = () => []
  /** The links each actor declares, and for each the actors it may lead to (set by the page). */
  linkVariables: (actor: string) => readonly { name: string; targets: readonly string[] }[] = () => []
  /** The names of an actor's values that are texts it says (set by the page). */
  textVariables: (actor: string) => readonly string[] = () => []
  /** The sprite the pencil places in the Objects mode, by name, and how it is turned. */
  sprite: string | null = null
  spriteTurn: Turn = 0
  /** A sprite's frame around its origin, which it stands on, or null when the game has no
   * such sprite (the page knows the board). */
  spriteFrame: (name: string) => Rect | null = () => null
  /** Every link is drawn, not only the selected actors' (the page's toggle). */
  showLinks = false
  /** What the actors' `gizmos()` draw shows over the maps (the page's toggle). */
  showGizmos = true
  /** How far from a link's handle a press still grabs it, in world pixels: set by the view,
   * as it depends on the zoom. */
  handleReach = 4
  /** The place variable the next click sets, on every actor selected (the inspector's Pick). */
  aiming: string | null = null

  /** A map changed (to save it). */
  onEdit: (name: string) => void = () => {}
  onMessage: (text: string) => void = () => {}

  private drag: Drag | null = null
  /** The eyedropper's last pick in the Tiles mode: picking the same cell again picks the tile
   * under it. */
  private picked: { name: string; x: number; y: number; depth: number } | null = null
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
    return d?.kind === 'map' && this.layout.blocked(d.name)
  }

  get dragging() {
    return this.drag !== null
  }

  /** Painting: only the tiles react, the actors and sprites fade (the Tiles mode). */
  get painting() {
    return this.mode === 'tiles'
  }

  /** The tool in hand; none in the Maps mode, which is one by itself. */
  get tool(): WorldTool | null {
    return this.mode === 'maps' ? null : this.held[this.mode]
  }

  /** The rectangle being dragged, in cells, inside its map; null when none is. */
  get paintRect(): Rect | null {
    const d = this.drag
    if (d?.kind !== 'rect') return null
    return rectBetweenCells(d.start, d.end)
  }

  /** Something is selected on the maps: actors or sprites. */
  get hasSelection() {
    return this.selection.size > 0 || this.spriteSelection.size > 0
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
    const index: PlacedIndex = { list, sorted: true, entries: new Map(), grid: new Grid<Entry>(), byId: new Map() }
    list.forEach((placed, depth) => {
      const e: Entry = { placed, depth, cells: null, seen: 0 }
      index.entries.set(placed.placement, e)
      if (placed.placement.id) index.byId.set(placed.placement.id, placed.placement)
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
    this.setMode('objects')
    this.setTool('select')
    this.select(this.index.list.filter((p) => p.placement.actor === actor).map((p) => p.placement))
  }

  /** Selects every placed actor and sprite. */
  selectAll() {
    if (this.mode !== 'objects') return
    this.select(this.index.list.map((p) => p.placement), this.sprites.list.map((p) => p.placement))
  }

  /**
   * The actor or placed sprite in front under a world point, as the game draws them: by y,
   * the actor in front of a sprite at the same y.
   */
  thingAt(p: Point): Thing | null {
    const actor = this.actorAt(p)
    const sprite = this.spriteAt(p)
    if (actor && (!sprite || this.placed(actor)!.y >= sprite.y)) return { actor }
    return sprite ? { sprite: sprite.placement } : null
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

  /** What a sprite covers around its origin, turned: its frame, or one tile standing on it
   * when the game has no such sprite. */
  spriteBounds(name: string, turn: Turn = 0): Rect {
    const t = this.tileSize
    return turnedFrame(this.spriteFrame(name) ?? { x: -t / 2, y: -t, w: t, h: t }, turn)
  }

  /** A sprite's frame around its origin, turned, or null when the game has no such sprite. */
  private turnedFrameOf(name: string, turn: Turn): Rect | null {
    const f = this.spriteFrame(name)
    return f && turnedFrame(f, turn)
  }

  /** The rectangle a placed sprite covers, in world pixels. */
  spriteRect(p: PlacedSprite): Rect {
    const b = this.spriteBounds(p.placement.sprite, p.placement.turn)
    return { x: p.x + b.x, y: p.y + b.y, w: b.w, h: b.h }
  }

  /** One screen of the game around an actor or a sprite of a map, in world pixels: what a player sees of it. */
  screenAround(map: GameMap, thing: Thing): Rect {
    const t = this.tileSize
    const at = thing.actor ?? thing.sprite
    const b = thing.actor ? this.boundsOf(thing.actor.actor) : this.spriteBounds(thing.sprite.sprite, thing.sprite.turn)
    const w = this.screen.columns * t
    const h = this.screen.rows * t
    return { x: Math.round(map.x * t + at.x + b.x + (b.w - w) / 2), y: Math.round(map.y * t + at.y + b.y + (b.h - h) / 2), w, h }
  }

  /** The rectangle that everything selected covers, in world pixels (null: nothing is). */
  selectionRect(): Rect | null {
    return boundsOf([
      ...[...this.selection].flatMap((t) => this.placed(t) ?? []).map((p) => this.actorRect(p)),
      ...[...this.spriteSelection].flatMap((s) => this.placedSprite(s) ?? []).map((p) => this.spriteRect(p)),
    ])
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

  /** Picks the sprite the pencil places, upright unless a turn is given, in place of an
   * actor: the pencil takes it, in the Objects mode. */
  setSprite(name: string | null, turn: Turn = 0) {
    if (this.drag) return
    this.sprite = name
    this.spriteTurn = turn
    if (name) this.placing = null
    this.enter('objects')
    this.setTool('pencil')
  }

  /** Changes mode: only what it is about reacts from there on. */
  setMode(mode: WorldMode) {
    if (this.drag || this.mode === mode) return
    this.enter(mode)
    this.emit()
  }

  /** Nothing stays selected that the mode would not show: Delete would take it away unseen. */
  private enter(mode: WorldMode) {
    if (this.mode === mode) return
    this.mode = mode
    this.aiming = null
    if (mode !== 'maps') this.selectedMap = null
    if (mode !== 'tiles') return
    this.selection = new Set()
    this.spriteSelection = new Set()
  }

  /** Where a sprite stands with the pointer at `p`, turned as the pencil's: held by the middle
   * of its frame, as an actor is (see `placeAt`). */
  placeSpriteAt(name: string, p: Point): Point {
    return this.placeBy(this.turnedFrameOf(name, this.spriteTurn), p)
  }

  /** Turns a quarter turn clockwise the pencil's sprite and the sprites selected. */
  turnSprite() {
    this.turnSprites(turnRight)
  }

  /** Mirrors, left to right or top to bottom, the pencil's sprite and the sprites selected. */
  mirrorSprite(vertical: boolean) {
    this.turnSprites((t) => turnMirrored(t, vertical))
  }

  /**
   * Turns the pencil's sprite (holding one), and each sprite selected in its place: its
   * frame keeps its middle (snapped again), as a tile turns in its cell. One undo.
   */
  private turnSprites(change: (turn: Turn) => Turn) {
    if (this.drag) return
    if (this.tool === 'pencil' && this.mode === 'objects' && this.sprite) this.spriteTurn = change(this.spriteTurn)
    const befores = new Map<string, GameMap>()
    for (const s of this.spriteSelection) {
      const p = this.placedSprite(s)
      if (!p) continue
      const before = this.spriteRect(p)
      if (!befores.has(p.map)) befores.set(p.map, cloneMap(this.maps.get(p.map)!))
      const turn = change(s.turn ?? 0)
      if (turn) s.turn = turn
      else delete s.turn
      const after = this.spriteBounds(s.sprite, turn)
      const feet = { x: Math.round(before.x + before.w / 2 - after.x - after.w / 2), y: Math.round(before.y + before.h / 2 - after.y - after.h / 2) }
      this.spritesMoved()
      this.moveSprite(s, this.snapBy(this.turnedFrameOf(s.sprite, turn), feet), befores)
    }
    this.record(befores)
    this.emit()
  }

  /** Removes the sprite in front under a point (the eraser), keeping its map as it was before. */
  private unplaceAt(p: Point, befores: Map<string, GameMap>) {
    const hit = this.spriteAt(p)
    if (!hit) return
    const m = this.maps.get(hit.map)!
    if (!befores.has(hit.map)) befores.set(hit.map, cloneMap(m))
    m.sprites = m.sprites.filter((s) => s !== hit.placement)
    this.spriteSelection.delete(hit.placement)
    this.spritesMoved()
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
    this.spritesMoved()
  }

  /** The placed sprites came, went or moved: their index is built again when next needed
   * (the actors' stays: dragging sprites and actors together moves both every step). */
  private spritesMoved() {
    this.spriteIndex = null
  }

  /** A sprite was renamed: every map placing it follows (undo keeps working). Returns the maps changed. */
  /**
   * Renames an actor in every map that places it (its file was renamed on the Code page), in
   * the history too, as a sprite renamed. Returns the maps changed, to save.
   */
  renameActor(from: string, to: string): string[] {
    const changed: string[] = []
    for (const m of this.maps.values()) if (renameActor(m, from, to)) changed.push(m.name)
    this.history.rewrite((c) => {
      for (const m of c.maps) {
        renameActor(m.before, from, to)
        renameActor(m.after, from, to)
      }
      return c
    })
    if (this.placing === from) this.placing = to
    this.actorsChanged()
    this.emit()
    return changed
  }

  /**
   * A text took another name on the Texts page: every actor that says it follows, in the history
   * too, as a sprite renamed. Returns the maps changed, to save.
   */
  renameText(from: string, to: string): string[] {
    const rename = (m: GameMap) => {
      let changed = false
      for (const t of m.actors) {
        for (const v of this.textVariables(t.actor)) {
          if (t.values[v] !== from) continue
          t.values[v] = to
          changed = true
        }
      }
      return changed
    }
    const changed = [...this.maps.values()].filter(rename).map((m) => m.name)
    this.history.rewrite((c) => {
      for (const m of c.maps) {
        rename(m.before)
        rename(m.after)
      }
      return c
    })
    this.emit()
    return changed
  }

  /** The maps where an actor says a text (it cannot be deleted then). */
  mapsSaying(text: string): string[] {
    return [...this.maps.values()].filter((m) => m.actors.some((t) => this.textVariables(t.actor).some((v) => t.values[v] === text))).map((m) => m.name).sort()
  }

  /** How many times each actor is placed, by name. */
  placedCount(actor: string): number {
    let n = 0
    for (const m of this.maps.values()) for (const t of m.actors) if (t.actor === actor) n++
    return n
  }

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

  /** Chooses the actor to place, in place of a sprite: the pencil takes it, in the Objects
   * mode. */
  setPlacing(actor: string | null) {
    if (this.drag) return
    this.placing = actor
    if (actor) this.sprite = null
    this.enter('objects')
    if (actor) this.setTool('pencil')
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

  /** The links of a placed actor: its places that lead somewhere, and its links that are set. */
  linksOf(p: PlacedActor): Link[] {
    const out: Link[] = []
    for (const name of this.placeVariables(p.placement.actor)) {
      const v = p.placement.values[name]
      if (isPlace(v)) out.push({ from: p, name, place: v, to: this.pointOf(v), broken: this.placeProblem(v) !== null })
    }
    for (const { name } of this.linkVariables(p.placement.actor)) {
      const id = p.placement.values[name]
      if (typeof id !== 'string') continue
      const target = this.actorById(id)
      const at = target && this.placed(target)
      if (at) {
        const m = this.maps.get(at.map)!
        out.push({ from: p, name, place: { map: at.map, x: at.x - m.x * this.tileSize, y: at.y - m.y * this.tileSize }, to: { x: at.x, y: at.y }, broken: false })
      } else out.push({ from: p, name, place: { map: p.map, x: 0, y: 0 }, to: null, broken: true })
    }
    return out
  }

  /** The placed actor with that id, or null (deleted, or never placed). */
  actorById(id: string): Placement | null {
    return this.index.byId.get(id) ?? null
  }

  /** What a link leads to on the World page: the target's name, its map and its feet; null when its id is no placed actor's. */
  linkTarget(id: unknown): { actor: string; map: string; at: Place } | null {
    if (typeof id !== 'string') return null
    const t = this.actorById(id)
    const p = t && this.placed(t)
    if (!t || !p) return null
    const m = this.maps.get(p.map)!
    return { actor: t.actor, map: p.map, at: { map: p.map, x: p.x - m.x * this.tileSize, y: p.y - m.y * this.tileSize } }
  }

  /** Is `name` a link the actor declares (not a place)? Its targets, or null. */
  private linkTargets(actor: string, name: string): readonly string[] | null {
    return this.linkVariables(actor).find((l) => l.name === name)?.targets ?? null
  }

  /** The links to draw: the selected actors', or with `showLinks`, every one (but while
   * painting, where they would be in the way). */
  links(): Link[] {
    const from = this.showLinks && !this.painting ? this.index.list : [...this.selection].flatMap((t) => this.placed(t) ?? [])
    return from.flatMap((p) => this.linksOf(p))
  }

  /** The handles of the selected actors' links, with the Select tool. */
  linkHandles(): LinkHandle[] {
    if (this.tool !== 'select') return []
    const out: LinkHandle[] = []
    for (const t of this.selection) {
      const p = this.placed(t)
      if (!p) continue
      const names = [...this.placeVariables(t.actor), ...this.linkVariables(t.actor).map((l) => l.name)]
      names.forEach((name, i) => {
        const v = t.values[name]
        const target = typeof v === 'string' ? this.actorById(v) : null
        const to = isPlace(v) ? this.pointOf(v) : target ? this.placed(target) : null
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
    const targets = placements.length ? this.linkTargets(placements[0].actor, name) : null
    if (targets) {
      // A link: onto an actor of its class, by its id.
      const hit = this.actorAt(p)
      if (!hit || placements.includes(hit) || !targets.includes(hit.actor)) {
        return this.onMessage(`Click ${targets.length ? `a ${targets.join(', a ')}` : 'an actor it can lead to'} on the maps`)
      }
      if (!hit.id) return this.onMessage('That actor has no id yet: save the map first')
      return this.setValues(placements.map((a) => [a, name, hit.id]))
    }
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

  /** Removes the selected actors and sprites. */
  deleteSelection() {
    if (this.drag || !this.hasSelection) return
    const befores = new Map<string, GameMap>()
    for (const [name, m] of this.maps) {
      const actors = m.actors.some((t) => this.selection.has(t))
      const sprites = m.sprites.some((s) => this.spriteSelection.has(s))
      if (!actors && !sprites) continue
      befores.set(name, cloneMap(m))
      m.actors = m.actors.filter((t) => !this.selection.has(t))
      m.sprites = m.sprites.filter((s) => !this.spriteSelection.has(s))
      this.actorsChanged()
    }
    this.selection = new Set()
    this.spriteSelection = new Set()
    this.record(befores)
    this.emit()
  }

  /** Moves the selected actors and sprites by (dx, dy) world pixels, with arrow keys. */
  nudge(dx: number, dy: number) {
    if (this.drag || !this.hasSelection) return
    const befores = new Map<string, GameMap>()
    if (this.moveThings(this.selectedFrom(), this.selectedSpritesFrom(), { x: dx, y: dy }, befores)) this.record(befores)
    this.emit()
  }

  /** Copies the selected actors and sprites. */
  copy() {
    const actors = [...this.selection].map((t) => this.placed(t)).filter((p): p is PlacedActor => p !== null)
    const sprites = [...this.spriteSelection].map((s) => this.placedSprite(s)).filter((p): p is PlacedSprite => p !== null)
    if (!actors.length && !sprites.length) return
    // A loop, not Math.min(...list): a spread passes each item as an argument, and browsers
    // allow 65,536 to a few hundred thousand of them (⌘C of every actor of a large game threw).
    let left = Infinity
    let top = Infinity
    for (const p of [actors, sprites].flat()) {
      if (p.x < left) left = p.x
      if (p.y < top) top = p.y
    }
    this.clipboard = {
      actors: actors.sort((a, b) => a.y - b.y).map((p) => ({ ...clonePlacement(p.placement), x: p.x - left, y: p.y - top })),
      sprites: sprites.sort((a, b) => a.y - b.y).map((p) => ({ ...p.placement, x: p.x - left, y: p.y - top })),
    }
    this.copiedAt = { x: left, y: top }
    this.pastes = 0
  }

  get canPaste() {
    return this.clipboard.actors.length + this.clipboard.sprites.length > 0
  }

  /**
   * Pastes the actors and sprites copied: at the pointer when it is on a map (it holds the
   * top one, as when placing it), else next to where they were copied (one step further at
   * each paste). The ones that would fall outside every map are left out. What is pasted
   * becomes the selection.
   */
  paste() {
    if (this.drag || this.painting || !this.canPaste) return
    const step = this.actorStep
    let at: Point | null = null
    const hv = this.hover
    if (hv) {
      const a = this.clipboard.actors[0]
      const s = this.clipboard.sprites[0]
      // The top one: the actor, or the sprite above it.
      const feet = a && (!s || a.y <= s.y) ? this.placeAt(a.actor, hv) : this.placeBy(this.turnedFrameOf(s.sprite, s.turn ?? 0), hv)
      const top = a && (!s || a.y <= s.y) ? a : s
      const inside = top === a ? this.mapForActor(feet) : this.mapForSprite(feet)
      if (inside) at = { x: feet.x - top.x, y: feet.y - top.y }
    }
    if (!at) {
      this.pastes++
      at = { x: this.copiedAt.x + this.pastes * step, y: this.copiedAt.y + this.pastes * step }
    }
    const to = at
    // A copy is another actor: a new id. One cut and pasted is the same actor, moved: its id
    // stays, as long as no actor has it (the first paste of a cut).
    const used = new Set<string>()
    const taken = (id: string) => used.has(id) || this.actorById(id) !== null
    const pasted = this.clipboard.actors.map((c) => {
      const id = c.id && !taken(c.id) ? c.id : newActorId(taken)
      used.add(id)
      return { ...clonePlacement(c), id, x: to.x + c.x, y: to.y + c.y }
    })
    this.add(
      pasted,
      this.clipboard.sprites.map((c) => ({ ...c, x: to.x + c.x, y: to.y + c.y })),
    )
  }

  /** Copies the selected actors and sprites and pastes them one step aside. */
  duplicate() {
    if (this.drag || !this.hasSelection) return
    const hover = this.hover
    this.copy()
    this.hover = null
    this.paste()
    this.hover = hover
  }

  /** Adds actors and sprites at world positions, in the maps they stand in, and selects them. */
  private add(actors: Placement[], sprites: SpritePlacement[] = []) {
    const befores = new Map<string, GameMap>()
    const added = new Set<Placement>()
    const addedSprites = new Set<SpritePlacement>()
    const t = this.tileSize
    for (const c of actors) {
      const name = this.mapForActor(c)
      if (!name) continue
      const m = this.maps.get(name)!
      if (!befores.has(name)) befores.set(name, cloneMap(m))
      const a = { ...c, x: c.x - m.x * t, y: c.y - m.y * t }
      m.actors.push(a)
      added.add(a)
    }
    for (const c of sprites) {
      const name = this.mapForSprite(c)
      if (!name) continue
      const m = this.maps.get(name)!
      if (!befores.has(name)) befores.set(name, cloneMap(m))
      const s = { ...c, x: c.x - m.x * t, y: c.y - m.y * t }
      m.sprites.push(s)
      addedSprites.add(s)
    }
    if (!added.size && !addedSprites.size) {
      this.onMessage('Actors and sprites go inside a map')
      return
    }
    this.actorsChanged()
    this.selectedMap = null
    this.selection = added
    this.spriteSelection = addedSprites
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

  /** Where each selected sprite is, in world pixels. */
  private selectedSpritesFrom(): Map<SpritePlacement, Point> {
    const from = new Map<SpritePlacement, Point>()
    for (const s of this.spriteSelection) {
      const p = this.placedSprite(s)
      if (p) from.set(s, { x: p.x, y: p.y })
    }
    return from
  }

  /**
   * Puts actors and sprites at their place in `actors` and `sprites` moved by `delta`, each
   * in the map it then stands in. All or nothing: when one would leave every map, none
   * moves, and it returns false.
   */
  private moveThings(actors: Map<Placement, Point>, sprites: Map<SpritePlacement, Point>, delta: Point, befores: Map<string, GameMap>): boolean {
    for (const [s, p] of sprites) {
      if (!this.mapForSprite({ x: p.x + delta.x, y: p.y + delta.y }, this.placedSprite(s)?.map)) return false
    }
    if (!this.moveActors(actors, delta, befores)) return false
    for (const [s, p] of sprites) this.moveSprite(s, { x: p.x + delta.x, y: p.y + delta.y }, befores)
    return true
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
    // Its actors are copies: new ids. A link to an actor of the map itself leads to its copy.
    const ids = new Map<string, string>()
    const taken = (id: string) => this.actorById(id) !== null || [...ids.values()].includes(id)
    for (const t of copy.actors) if (t.id) ids.set(t.id, newActorId(taken))
    // Places are kept from their map's top left: a new name is all they need.
    for (const t of copy.actors) {
      if (t.id) t.id = ids.get(t.id)!
      for (const v of this.placeVariables(t.actor)) {
        const p = t.values[v]
        if (isPlace(p) && p.map === from) t.values[v] = { ...p, map: to }
      }
      for (const { name } of this.linkVariables(t.actor)) {
        const id = t.values[name]
        if (typeof id === 'string' && ids.has(id)) t.values[name] = ids.get(id)!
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
    const selectedSprites = current.sprites.flatMap((s, i) => (this.spriteSelection.delete(s) ? [i] : []))
    this.maps.set(map.name, map)
    this.actorsChanged()
    for (const i of selected) if (map.actors[i]) this.selection.add(map.actors[i])
    for (const i of selectedSprites) if (map.sprites[i]) this.spriteSelection.add(map.sprites[i])
    this.emit()
  }

  removeMap(name: string) {
    if (this.drag) this.drag = null
    this.selection = new Set([...this.selection].filter((t) => !this.maps.get(name)?.actors.includes(t)))
    this.spriteSelection = new Set([...this.spriteSelection].filter((s) => !this.maps.get(name)?.sprites.includes(s)))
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
  /** Sets a map's Frozen switch: the actors it places start frozen in the game. One undo. */
  setFrozen(name: string, on: boolean) {
    const map = this.maps.get(name)
    if (!map || !!map.frozen === on) return
    const before = cloneMap(map)
    if (on) map.frozen = true
    else delete map.frozen
    this.record(new Map([[name, before]]))
    this.emit()
  }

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

  /** An animation of a tileset was renamed: every map follows (undo keeps working). Returns the maps changed. */
  renameAnimation(tileset: string, from: string, to: string): string[] {
    const changed: string[] = []
    for (const m of this.maps.values()) if (renameAnimation(m, tileset, from, to)) changed.push(m.name)
    this.history.rewrite((c) => {
      for (const m of c.maps) {
        renameAnimation(m.before, tileset, from, to)
        renameAnimation(m.after, tileset, from, to)
      }
      return c
    })
    this.emit()
    return changed
  }

  /** The maps that hold an animation of a tileset (it cannot be deleted then). */
  mapsHolding(tileset: string, name: string): string[] {
    return [...this.maps.values()].filter((m) => holdsAnimation(m, tileset, name)).map((m) => m.name).sort()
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

  /** Takes a tool, if the mode has it. */
  setTool(tool: WorldTool) {
    if (this.drag || this.mode === 'maps' || !MODES[this.mode].includes(tool)) return
    this.aiming = null
    this.held[this.mode] = tool
    this.emit()
  }

  /**
   * Selects a map, in place of the actors and sprites selected, in the Maps mode: its
   * corners show, and a drag inside it moves it. Null selects nothing.
   */
  selectMap(name: string | null) {
    if (this.drag || (name !== null && !this.maps.has(name))) return
    this.aiming = null
    this.selection = new Set()
    this.spriteSelection = new Set()
    this.selectedMap = name
    if (name) {
      this.active = name
      this.enter('maps')
    }
    this.emit()
  }

  /** Selects actors and sprites, in place of the map or things selected. */
  select(actors: Iterable<Placement>, sprites: Iterable<SpritePlacement> = []) {
    this.aiming = null
    this.selection = new Set(actors)
    this.spriteSelection = new Set(sprites)
    this.selectedMap = null
    this.emit()
  }

  /** Selects nothing. */
  deselect() {
    this.aiming = null
    this.selection = new Set()
    this.spriteSelection = new Set()
    this.selectedMap = null
    this.emit()
  }

  /** Picks tiles in a tileset to stamp: the pencil takes them, in the Tiles mode. */
  setBrush(brush: Brush | null) {
    if (this.drag) return
    this.brush = brush
    this.enter('tiles')
    if (brush) this.setTool('pencil')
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
        const tile: Tile = b.auto ? { tileset: b.tileset, col: 0, row: 0, auto: true } : b.anim !== undefined ? { tileset: b.tileset, col: 0, row: 0, anim: b.anim } : { tileset: b.tileset, col: b.col + x, row: b.row + y }
        // An autotile never turns: its pieces say which way it goes.
        if (b.turn && !b.auto) tile.turn = b.turn
        out.push([{ x: c.x + at.x, y: c.y + at.y }, tile])
      }
    }
    return out
  }

  // -------------------------------------------------------------------------
  // Pointer (world pixels)

  down(p: Point) {
    if (this.drag) return
    // Pick (the inspector), or a link's handle with Select: where it leads is set where it
    // is let go.
    const handle = this.linking ? null : this.tool === 'select' ? this.linkHandleAt(p) : null
    const link = this.linking ?? (handle && { placements: [handle.placement], name: handle.name })
    if (link) {
      this.aiming = null
      this.drag = { kind: 'link', placements: [...link.placements], name: link.name }
    } else if (this.mode === 'maps') this.downMap(p)
    else if (this.tool === 'select') this.downSelect(p)
    else if (this.tool === 'picker') this.pick(p)
    else if (this.mode === 'objects') {
      if (this.tool === 'eraser') {
        this.drag = { kind: 'erase', last: { x: p.x, y: p.y }, befores: new Map() }
        this.eraseAt(p, this.drag.befores)
      } else this.downPencilObject(p)
    } else {
      const name = this.hitTest(p)
      if (!name) return
      if ((this.tool === 'pencil' || this.tool === 'fill' || this.tool === 'rect') && !this.brush) {
        this.onMessage('Pick a tile in a tileset first')
        return
      }
      this.active = name
      const map = this.maps.get(name)!
      const c = this.cellOf(p)
      if (this.tool === 'fill') {
        const before = cloneMap(map)
        this.fill(map, c)
        this.record(new Map([[name, before]]))
        return this.emit()
      }
      if (this.tool === 'rect') {
        this.drag = { kind: 'rect', name, before: cloneMap(map), start: c, end: c }
        this.paintRectangle(map, this.drag)
        return this.emit()
      }
      this.drag = { kind: 'paint', name, before: cloneMap(map), start: c, last: c }
      this.paint(map, c, c)
    }
    this.emit()
  }

  /**
   * The eyedropper. Painting, it picks the tile under it; otherwise the actor or the sprite in
   * front (with its turn). The palette shows what it picked, and the pencil takes it.
   */
  private pick(p: Point) {
    if (!this.painting) {
      const thing = this.thingAt(p)
      if (thing?.actor) this.setPlacing(thing.actor.actor)
      else if (thing?.sprite) this.setSprite(thing.sprite.sprite, thing.sprite.turn ?? 0)
      return
    }
    const name = this.hitTest(p)
    const c = this.cellOf(p)
    // The top tile first; the same cell again, the one under it, round and round.
    const tiles = (name ? tilesAt(this.maps.get(name)!, c.x, c.y) : null) ?? []
    tiles.sort((a, b) => this.layerOf(b) - this.layerOf(a))
    const again = this.picked && this.picked.name === name && this.picked.x === c.x && this.picked.y === c.y
    const depth = again && tiles.length ? (this.picked!.depth + 1) % tiles.length : 0
    this.picked = name ? { name, x: c.x, y: c.y, depth } : null
    const t = tiles[depth]
    if (t) this.setBrush({ tileset: t.tileset, col: t.col, row: t.row, w: 1, h: 1, turn: t.turn ?? 0, ...(t.anim !== undefined && { anim: t.anim }), ...(t.auto && { auto: true as const }) })
  }

  /**
   * The cell the pencil would put an autotile in, under the pointer: the view draws the maps as
   * if it were there, its neighbours joining it, so what a click does shows before it.
   */
  get autoPreview(): { map: string; x: number; y: number; tileset: string } | null {
    const b = this.brush
    if (!b?.auto || this.tool !== 'pencil' || !this.painting || !this.hover || this.drag) return null
    const name = this.hitTest(this.hover)
    if (!name) return null
    const c = this.cellOf(this.hover)
    return { map: name, x: c.x, y: c.y, tileset: b.tileset }
  }

  /**
   * Does a world cell hold a tileset's autotile, seen from map `from` (see runtime/autotiles.ts)?
   * A cell of another map is read there (maps that touch continue each other's); a cell outside
   * every map counts as the cell of `from` next to it. The pencil's preview counts.
   */
  holdsAuto(from: GameMap, tileset: string, cx: number, cy: number, preview = this.autoPreview): boolean {
    if (preview && preview.tileset === tileset && preview.x === cx && preview.y === cy) return true
    const inside = cx >= from.x && cy >= from.y && cx < from.x + from.width && cy < from.y + from.height
    const other = inside ? null : this.layout.hitTest({ x: cx, y: cy }, null)
    return holdsAutoIn((other && this.maps.get(other)) || from, tileset, cx, cy)
  }

  /** The layer a tile is drawn on: its place from the bottom (see `tileLayer`). An animation is
   * on its first frame's. */
  layerOf = (tile: Tile) => {
    if (tile.anim === undefined) return this.tileLayer(tile.tileset, tile.col, tile.row)
    const first = this.animationOf(tile.tileset, tile.anim)?.frames[0]
    return first ? this.tileLayer(tile.tileset, first.column, first.row) : this.defaultLayer
  }

  /** Chooses what the eraser takes away in the Tiles mode: a layer's place from the bottom, or every layer (null). */
  setEraseLayer(layer: number | null) {
    this.eraseLayer = layer === null || (layer >= 0 && layer < this.layers.length) ? layer : null
    this.emit()
  }

  /**
   * The Maps mode: a press on a map selects it and dragging moves it (its corners resize
   * it); on nothing, selects nothing. What is on the maps never reacts: a map is moved by
   * grabbing it anywhere, without first finding it in the list.
   */
  private downMap(p: Point) {
    const name = this.hitTest(p)
    this.selection = new Set()
    this.spriteSelection = new Set()
    this.selectedMap = name
    if (!name) return
    this.active = name
    const map = this.maps.get(name)!
    this.drag = { kind: 'map', name, start: { x: p.x, y: p.y }, origin: { x: map.x, y: map.y }, before: cloneMap(map) }
  }

  /**
   * Select. A click on an actor or a sprite selects it (Shift: adds or removes it) and
   * dragging moves the whole selection; dragging on the ground draws a box that selects
   * what it touches.
   */
  private downSelect(p: Point) {
    const hit = this.thingAt(p)
    if (!hit) {
      this.selectedMap = null
      const base = this.shift ? new Set(this.selection) : new Set<Placement>()
      const baseSprites = this.shift ? new Set(this.spriteSelection) : new Set<SpritePlacement>()
      this.selection = new Set(base)
      this.spriteSelection = new Set(baseSprites)
      this.drag = { kind: 'box', start: { x: p.x, y: p.y }, end: { x: p.x, y: p.y }, base, baseSprites }
      return
    }
    this.selectedMap = null
    const selected = hit.actor ? this.selection.has(hit.actor) : this.spriteSelection.has(hit.sprite!)
    if (this.shift) {
      if (hit.actor) selected ? this.selection.delete(hit.actor) : this.selection.add(hit.actor)
      else selected ? this.spriteSelection.delete(hit.sprite!) : this.spriteSelection.add(hit.sprite!)
      return
    }
    if (!selected) {
      this.selection = new Set(hit.actor ? [hit.actor] : [])
      this.spriteSelection = new Set(hit.sprite ? [hit.sprite] : [])
    }
    this.hold(hit, p, new Map())
  }

  /** Starts dragging the things selected, `held` snapping (see `snapActor`). */
  private hold(held: Thing, p: Point, befores: Map<string, GameMap>) {
    this.active = held.actor ? this.placed(held.actor)!.map : this.placedSprite(held.sprite!)!.map
    this.drag = { kind: 'things', start: { x: p.x, y: p.y }, actors: this.selectedFrom(), sprites: this.selectedSpritesFrom(), befores, held }
  }

  /**
   * The pencil in the Objects mode: a press on an actor or a sprite drags it (selected);
   * elsewhere, the actor or the sprite picked is put down (a sprite turned as the pencil's),
   * held until let go, and selected.
   */
  private downPencilObject(p: Point) {
    const hit = this.thingAt(p)
    if (hit) {
      this.select(hit.actor ? [hit.actor] : [], hit.sprite ? [hit.sprite] : [])
      return this.hold(hit, p, new Map())
    }
    if (this.placing) {
      const at = this.placeAt(this.placing, p)
      const name = this.mapForActor(at)
      if (!name) return this.onMessage('Actors go inside a map')
      const m = this.maps.get(name)!
      const befores = new Map([[name, cloneMap(m)]])
      const actor: Placement = { actor: this.placing, id: newActorId((id) => this.actorById(id) !== null), x: at.x - m.x * this.tileSize, y: at.y - m.y * this.tileSize, values: {} }
      m.actors.push(actor)
      this.actorsChanged()
      this.select([actor])
      return this.hold({ actor }, p, befores)
    }
    if (!this.sprite) return this.onMessage('Pick an actor or a sprite first')
    const at = this.placeSpriteAt(this.sprite, p)
    const name = this.mapForSprite(at)
    if (!name) return this.onMessage('Sprites go inside a map')
    const m = this.maps.get(name)!
    const befores = new Map([[name, cloneMap(m)]])
    const sprite: SpritePlacement = { sprite: this.sprite, x: at.x - m.x * this.tileSize, y: at.y - m.y * this.tileSize }
    if (this.spriteTurn) sprite.turn = this.spriteTurn
    m.sprites.push(sprite)
    this.spritesMoved()
    this.select([], [sprite])
    this.hold({ sprite }, p, befores)
  }

  /** Takes away what is in front under a point (the eraser in the Objects mode): an actor or a
   * sprite, keeping its map as it was before. */
  private eraseAt(p: Point, befores: Map<string, GameMap>) {
    const hit = this.thingAt(p)
    if (hit?.actor) this.removeAt(p, befores)
    else if (hit?.sprite) this.unplaceAt(p, befores)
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

  /** The box being drawn to select actors and sprites, in world pixels. */
  get selectBox(): Rect | null {
    const d = this.drag
    if (d?.kind !== 'box') return null
    return { x: Math.min(d.start.x, d.end.x), y: Math.min(d.start.y, d.end.y), w: Math.abs(d.end.x - d.start.x), h: Math.abs(d.end.y - d.start.y) }
  }

  /** The maps whose corners can be grabbed to resize them: the one selected. */
  resizable(): string[] {
    return this.selectedMap ? [this.selectedMap] : []
  }

  /** Starts resizing a map by one of its corners: the opposite corner stays, and the tiles
   * stay where they are in the world. */
  startResize(name: string, corner: Corner, p: Point) {
    if (this.drag || !this.maps.has(name)) return
    this.active = name
    this.selection = new Set()
    this.spriteSelection = new Set()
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
    if (d.kind === 'things') {
      // The one held snaps (see `snapActor`); the others keep their places relative to it.
      const h = d.held
      const from = h.actor ? d.actors.get(h.actor)! : d.sprites.get(h.sprite!)!
      const moved = { x: from.x + p.x - d.start.x, y: from.y + p.y - d.start.y }
      const to = h.actor ? this.snapActor(h.actor.actor, moved) : this.snapBy(this.turnedFrameOf(h.sprite!.sprite, h.sprite!.turn ?? 0), moved)
      const delta = { x: to.x - from.x, y: to.y - from.y }
      // Outside every map: they wait at their last place inside.
      this.moveThings(d.actors, d.sprites, delta, d.befores)
      return this.emit()
    }
    if (d.kind === 'erase') {
      // Every pixel on the way: a quick stroke misses nothing it crosses.
      for (const q of linePoints(Math.round(d.last.x), Math.round(d.last.y), Math.round(p.x), Math.round(p.y))) this.eraseAt(q, d.befores)
      d.last = { x: p.x, y: p.y }
      return this.emit()
    }
    if (d.kind === 'box') {
      d.end = { x: p.x, y: p.y }
      const box = this.selectBox!
      this.selection = new Set(d.base)
      this.spriteSelection = new Set(d.baseSprites)
      for (const t of this.actorsIn(box)) this.selection.add(t.placement)
      for (const s of this.spritesIn(box)) this.spriteSelection.add(s.placement)
      return this.emit()
    }
    const map = this.maps.get(d.name)
    if (!map) return this.emit()
    const t = this.tileSize
    if (d.kind === 'map') {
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
    } else if (d.kind === 'rect') {
      if (!this.updateRectangle(map, d, p)) return
    } else {
      const c = this.cellOf(p)
      for (const q of linePoints(d.last.x, d.last.y, c.x, c.y)) this.paint(map, q, d.start)
      d.last = c
    }
    this.emit()
  }

  up(p: Point & { alt?: boolean; cancelled?: boolean }) {
    const d = this.drag
    this.drag = null
    if (!d) return
    if (d.kind === 'link') {
      this.dropLink(d.placements, d.name, p, !!p.alt)
      return this.emit()
    }
    if (d.kind === 'things' || d.kind === 'erase') {
      // A whole stroke of the eraser is one change: one undo brings it all back.
      this.actorsChanged()
      this.record(d.befores)
      return this.emit()
    }
    if (d.kind === 'box') return this.emit()
    const map = this.maps.get(d.name)
    if (!map) return this.emit()
    // A cancelled pointer has no release cell. It ends the drag at its last preview.
    if (d.kind === 'rect' && !p.cancelled) this.updateRectangle(map, d, p)
    // Maps never overlap (they may touch): closest free place.
    if (d.kind === 'map') Object.assign(map, this.layout.settle(d.name))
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
      eraseCell(map, c.x, c.y, this.eraseLayer, this.layerOf)
      return
    }
    if (!this.brush) return
    const b = this.brushSize
    const at = {
      x: start.x + Math.floor((c.x - start.x) / b.w) * b.w,
      y: start.y + Math.floor((c.y - start.y) / b.h) * b.h,
    }
    paintCells(map, this.stampAt(at), this.layerOf)
  }

  private updateRectangle(map: GameMap, drag: Extract<Drag, { kind: 'rect' }>, p: Point): boolean {
    const cell = this.cellOf(p)
    const x = Math.max(map.x, Math.min(map.x + map.width - 1, cell.x))
    const y = Math.max(map.y, Math.min(map.y + map.height - 1, cell.y))
    if (x === drag.end.x && y === drag.end.y) return false
    drag.end = { x, y }
    this.paintRectangle(map, drag)
    return true
  }

  /**
   * Paints what the pencil holds over a rectangle of cells, from `start` to `end` (either
   * corner first), inside the map, over its cells as they were in `before`: dragging it
   * smaller gives back what it had covered. A block of tiles repeats on a grid of its own
   * size from the cell pressed, as a stroke stamps it. Each tile paints on its own layer.
   */
  private paintRectangle(map: GameMap, { before, start, end }: Extract<Drag, { kind: 'rect' }>) {
    // Only the cells: the actors and sprites stay the very objects selected.
    map.tilesets = [...before.tilesets]
    if (before.animations) map.animations = [...before.animations]
    else delete map.animations
    map.planes = before.planes.map((p) => p.slice())
    paintCells(map, this.repeatBrush(cellsIn(rectBetweenCells(start, end)), start, this.stampAt(start)), this.layerOf)
  }

  /** Repeats a turned stamp on the grid that starts at `start`, including above and to its left. */
  private *repeatBrush(cells: Iterable<Point>, start: Point, stamp: [Point, Tile][]): Iterable<[Point, Tile]> {
    if (!stamp.length) return
    const { w, h } = this.brushSize
    const tiles: Tile[] = []
    for (const [cell, tile] of stamp) tiles[(cell.y - start.y) * w + cell.x - start.x] = tile
    for (const cell of cells) {
      const x = (cell.x - start.x) % w
      const y = (cell.y - start.y) % h
      yield [cell, tiles[(y < 0 ? y + h : y) * w + (x < 0 ? x + w : x)]]
    }
  }

  /**
   * Fills from a cell what the pencil holds: every cell joined to it (up, down, left, right, in
   * its map) that holds the same as it on the layer the pencil paints, nothing included. A
   * block of tiles repeats on a grid of its own size from there, as a stroke stamps it. The
   * other layers stay: grass filled under flowers keeps them.
   */
  private fill(map: GameMap, start: Point) {
    const b = this.brush
    if (!b) return
    const stamp = this.stampAt(start)
    if (!stamp.length) return
    const layer = this.layerOf(stamp[0][1])
    const here = (cx: number, cy: number) => {
      const on = (tilesAt(map, cx, cy) ?? []).filter((t) => this.layerOf(t) === layer)
      return JSON.stringify(on)
    }
    const target = here(start.x, start.y)
    const seen = new Set<number>()
    const queue: Point[] = [start]
    const cells: Point[] = []
    while (queue.length) {
      const c = queue.pop()!
      if (c.x < map.x || c.y < map.y || c.x >= map.x + map.width || c.y >= map.y + map.height) continue
      const k = (c.y - map.y) * map.width + (c.x - map.x)
      if (seen.has(k) || here(c.x, c.y) !== target) continue
      seen.add(k)
      cells.push(c)
      queue.push({ x: c.x + 1, y: c.y }, { x: c.x - 1, y: c.y }, { x: c.x, y: c.y + 1 }, { x: c.x, y: c.y - 1 })
    }
    paintCells(map, this.repeatBrush(cells, start, stamp), this.layerOf)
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
    // The maps become copies: the actors and sprites selected are found again by their place
    // in them, so that undoing a value keeps the actors it was set on selected.
    const selected = [...this.maps].flatMap(([name, m]) => m.actors.flatMap((t, i) => (this.selection.has(t) ? [[name, i] as const] : [])))
    const selectedSprites = [...this.maps].flatMap(([name, m]) => m.sprites.flatMap((s, i) => (this.spriteSelection.has(s) ? [[name, i] as const] : [])))
    for (const [name, map] of states) {
      if (!this.maps.has(name)) continue
      this.maps.set(name, cloneMap(map))
      this.actorsChanged()
      this.active = name
      this.onEdit(name)
    }
    this.selection = new Set(selected.map(([name, i]) => this.maps.get(name)!.actors[i]).filter((t) => t !== undefined))
    this.spriteSelection = new Set(selectedSprites.map(([name, i]) => this.maps.get(name)!.sprites[i]).filter((s) => s !== undefined))
    this.emit()
  }
}

/**
 * What a change takes in memory, for History: each copy of a map is 4 bytes a cell on each of
 * its planes, about 150 for each actor and its values, and 60 for each placed sprite.
 */
function changeBytes(c: Change): number {
  const bytes = (m: GameMap) => 100 + m.planes.length * m.width * m.height * 4 + m.actors.length * 150 + m.sprites.length * 60
  return c.maps.reduce((sum, m) => sum + bytes(m.before) + bytes(m.after), 0)
}

/** A frame around an origin, turned around it (see `turnedAround` in runtime/tilecodes.ts). */
function turnedFrame(f: Rect, turn: Turn): Rect {
  if (!turn) return f
  const r = turnedAround({ x: f.x, y: f.y, width: f.w, height: f.h }, turn)
  return { x: r.x, y: r.y, w: r.width, h: r.height }
}

/** The rectangle including both corner cells. */
function rectBetweenCells(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 }
}

function* cellsIn(r: Rect): Iterable<Point> {
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) yield { x, y }
  }
}

function sameMap(a: GameMap, b: GameMap) {
  if (a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height || !!a.frozen !== !!b.frozen) return false
  if (a.actors.length !== b.actors.length) return false
  if (a.actors.some((t, i) => t.actor !== b.actors[i].actor || t.x !== b.actors[i].x || t.y !== b.actors[i].y || !sameValue(t.values, b.actors[i].values))) return false
  if (a.sprites.length !== b.sprites.length) return false
  if (a.sprites.some((s, i) => s.sprite !== b.sprites[i].sprite || s.x !== b.sprites[i].x || s.y !== b.sprites[i].y || (s.turn ?? 0) !== (b.sprites[i].turn ?? 0))) return false
  return sameCells(a, b)
}
