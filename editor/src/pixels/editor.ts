// Editor state and tool behavior, with no knowledge of the DOM.
//
// Every sprite of the game sits on one board. Pointer coordinates are board
// coordinates, in sprite pixels; a press acts on the sprite under it, which
// becomes the active one. Undo covers the whole board.

import { Model } from '../model'
import {
  BRUSH_SIZES,
  Bitmap,
  blit,
  brushOffsets,
  clearRect,
  clipRect,
  constrainLine,
  drawEllipse,
  drawRect,
  extract,
  flipH,
  flipV,
  floodFill,
  rotateCW,
  linePoints,
  rectContains,
  rectFromCorners,
  replaceColors,
  resized,
  type Point,
  type Rect,
} from '../bitmap'
import type { BoardFile, Placements } from '../board'
import { Layout, boundsOf, overlaps, resizeRect, type Corner } from '../layout'
import { groupKey, groupOfKey } from '../grouping'
import { adopt, drop, dropGroup, groupAt, groupUnder, newSpot, obstacles, putIn, repack, setFrame, tidy, walls, type Arrangement } from './groups'
import { TRANSPARENT, colorToHex, hexToColor, type Color } from '../color'
import { History } from '../history'
import { MAX_ART_SIZE, originOf, storeOrigin, boxTags, isFont, isPointName, isStill, isTileset, pointNames, sortBoxes, sortTileBoxes, shownName, tilesetName, isStillImage, type FramePoints, type Sprite, type SpriteBox, type SpriteMeta, type TileAnimation, type TileBox, type TileLayer, ANIMATION_FPS, isAnimationName } from '../sprite'
import { FONT_COLUMNS, fontCharacters, fontRows } from '../../../runtime/fonts'
import { AUTOTILE_SIZE } from '../../../runtime/autotiles'
import { DEFAULT_LAYER, MAX_LAYERS, isLayerName, type LayerSettings } from '../../../runtime/layers'
import { DEFAULT_TAG, TAG_SLOTS, isTagName } from '../../../runtime/tags'
import { fontCell, missingCharacters, relayoutFont } from '../font'
import { findCopies, whyNotLinkable } from './copies'
import { oklab } from '../../../runtime/palette'

export const MIN_FPS = 2
export const MAX_FPS = 24

export type ToolId = 'pencil' | 'eraser' | 'fill' | 'picker' | 'line' | 'rect' | 'ellipse' | 'select' | 'move' | 'origin' | 'box' | 'layer' | 'animation' | 'point'

/** The tools that draw with a brush: a size each, and symmetry. */
export type BrushTool = 'pencil' | 'eraser'

/** What the pencil puts down: the color, or each pixel's color shaded, darker (its shadow) or
 * lighter (the color it is the shadow of). */
export type Shading = 'darker' | 'lighter' | null

/** The tools that draw in an image: in linked copies, they draw in a copy. */
const DRAWING_TOOLS: readonly ToolId[] = ['pencil', 'eraser', 'fill', 'line', 'rect', 'ellipse']

export type { Corner }

export interface PointerInput extends Point {
  shift: boolean
  alt: boolean
  cancelled?: boolean
}

/** A sprite and its position on the board. */
export interface Placed {
  sprite: Sprite
  x: number
  y: number
  /** Animation frame being edited. */
  frame: number
  /** The group it is in, "" for none: the frame it was dropped in (see groups.ts). */
  group: string
  /** The group its files are in. Another than `group`: it was moved here, and is not saved yet. */
  folder: string
}

/** One place the linked pixels are: frame `f` of a sprite (tileset, font), at (x, y) in it. */
export interface Copy {
  name: string
  f: number
  x: number
  y: number
  /** Drawn with the others; a click with Select leaves it out, another brings it back. */
  on: boolean
}

/** Copies linked: what is drawn in one is drawn in every other that is on. Each is a w × h
 * rectangle, and only inside them can anything be drawn while they are linked. */
export interface Link {
  w: number
  h: number
  copies: Copy[]
}

/** A drawing in linked copies: the copy it is drawn in, and every image the copies are in,
 * as it was before (for undo, and for what changed). */
interface LinkedStroke {
  source: Copy
  before: Map<string, { name: string; f: number; bmp: Bitmap }>
}

/** Frame list of a sprite, for undoing changes to its structure. */
interface FrameState {
  frames: Bitmap[]
  durations: number[]
  /** Each frame's points, if the sprite has some. */
  points: (FramePoints | undefined)[]
  /** Each frame's boxes, if the sprite has some. */
  boxes: (SpriteBox[] | undefined)[]
  frame: number
}

interface Floating {
  bmp: Bitmap
  x: number
  y: number
  /** Image before the selection was lifted, for undo. */
  before: Bitmap
}

/** A whole sprite, for undoing its change on disk. */
interface SpriteState {
  frames: Bitmap[]
  meta: SpriteMeta
}

/**
 * The palette as undo keeps it: its colors, each one's shadow, and the rows it is laid out in
 * (board.json's `paletteRows`, null: as many as its colors take).
 */
export interface PaletteState {
  colors: string[]
  shadows: Record<string, string>
  rows: number | null
}

/** One undoable change. Pixel changes are for frame f of a sprite. */
type Change =
  | { kind: 'palette'; before: PaletteState; after: PaletteState }
  | { kind: 'pixels'; name: string; f: number; before: Bitmap; after: Bitmap }
  | { kind: 'place'; name: string; from: Point; to: Point }
  /** A group's frame: made (no `before`), taken away (no `after`), moved or resized. */
  | { kind: 'frame'; group: string; before: Rect | null; after: Rect | null }
  | { kind: 'frames'; name: string; before: FrameState; after: FrameState }
  | { kind: 'origin'; name: string; before: Point | null; after: Point | null }
  | { kind: 'points'; name: string; before: (FramePoints | undefined)[]; after: (FramePoints | undefined)[] }
  | { kind: 'tileBoxes'; name: string; before: TileBox[]; after: TileBox[] }
  | { kind: 'tileLayers'; name: string; before: TileLayer[]; after: TileLayer[] }
  | { kind: 'spriteLayer'; name: string; before: string | undefined; after: string | undefined }
  | { kind: 'tileAnimations'; name: string; before: TileAnimation[]; after: TileAnimation[] }
  | { kind: 'spriteBoxes'; name: string; before: (SpriteBox[] | undefined)[]; after: (SpriteBox[] | undefined)[] }
  | { kind: 'placeable'; name: string; after: boolean }
  | { kind: 'characters'; name: string; before: string; after: string }
  | { kind: 'sprite'; name: string; before: SpriteState; after: SpriteState }
  | { kind: 'group'; items: Change[] }

// Drag points are local to the active sprite, except 'place' (board).
type Drag =
  /**
   * Pencil and eraser. `path`: the last two pixels the stroke went through, for the
   * pencil's corners (see `stroke`). `covered`: how many of the stroke's dabs cover each
   * pixel (by index), so a corner taken back restores only what nothing else drew, and
   * shading changes a pixel once a stroke, from its color before it. `shading`: the
   * pencil's, for this stroke (⌥ turned it the other way).
   */
  | { kind: 'paint'; before: Bitmap; last: Point; path: Point[]; covered: Map<number, number>; shading: Shading }
  /** Line, rectangle, ellipse: `rect`, the box of the rectangle or ellipse so far. */
  | { kind: 'shape'; start: Point; rect: Rect | null }
  | { kind: 'select'; start: Point; moved: boolean }
  | { kind: 'float'; start: Point; origin: Point }
  | { kind: 'pick' }
  | { kind: 'origin'; before: Point | null }
  /** The Point tool: moves `point` on the frame shown, or on every frame when it is new. */
  | { kind: 'point'; before: (FramePoints | undefined)[]; point: string; every: boolean }
  | { kind: 'box'; before: TileBox[]; column: number; row: number; tag: number; start: Point; moved: boolean }
  /** The Layer tool: every tile it goes over goes on the layer chosen in the card. */
  | { kind: 'layer'; before: TileLayer[] }
  /** The Box tool on a sprite: the box of `tag` on the frame shown, or on every frame when the sprite has none of that tag. */
  | { kind: 'spriteBox'; before: (SpriteBox[] | undefined)[]; tag: number; every: boolean; start: Point; moved: boolean }
  | { kind: 'place'; name: string; start: Point; origin: Point }
  /** A group moved with all it holds, from the board as it was. */
  | { kind: 'group'; group: string; start: Point; origin: Rect; items: [name: string, at: Point][] }
  | { kind: 'groupResize'; group: string; corner: Corner; start: Point; origin: Rect }
  /** A new group's frame, drawn on the empty board. */
  | { kind: 'draw'; start: Point }
  | { kind: 'resize'; name: string; corner: Corner; start: Point; origin: Rect; frames: Bitmap[]; rect: Rect }

/** The smallest frame of a group, in sprite pixels: a click on the board draws none. */
const SMALLEST_GROUP = 8

export class Editor extends Model {
  readonly sprites = new Map<string, Placed>()
  /** Each group's frame on the board, by its name. */
  readonly groups = new Map<string, Rect>()
  /** Counts the changes of the groups and of who is in them, for the list to follow. */
  groupRevision = 0
  /** The frame being drawn for a new group, until it has its name. */
  draft: Rect | null = null
  active: string | null = null
  tool: ToolId = 'pencil'
  color: Color
  /** Each brush tool's size, its own: the pencil stays thin while the eraser is wide. */
  brush: Record<BrushTool, number> = { pencil: 1, eraser: 1 }
  /** The pencil and the eraser draw mirrored too, across the middle of the piece drawn in:
   * a sprite's frame, a tileset's tile, a font's character. Left and right only: what is
   * symmetric in a game seen from the side or from above is its left and its right. */
  symmetry = false
  /** Rectangles and ellipses are filled, or only their outline. */
  filled = false
  /** The pencil shades instead of putting the color down: each color it goes over takes its
   * shadow (darker) or the color it is the shadow of (lighter), at the pencil's size and
   * mirrored with symmetry, so a broad shadow is one stroke. ⌥ while pressing shades the
   * other way. A mode of the pencil, not a tool: it draws as the pencil does. */
  shading: Shading = null
  /** Preview of a line or rectangle in progress (active sprite). */
  overlay: Bitmap | null = null
  selection: Rect | null = null
  floating: Floating | null = null
  clipboard: Bitmap | null = null
  /** Linked copies (F, with a selection): drawing in one draws in all. */
  link: Link | null = null
  /** Pointer position on the board. */
  hover: Point | null = null
  /** Board color for this game, "#rrggbb", or null for the default. */
  background: string | null = null
  /** Rows the palette is laid out in (saved in board.json), null: default. */
  paletteRows: number | null = null
  /** Where board.json places sprites the board does not show: they could not be read, or
   * their files have not come yet (git brings both). They stay in board.json as they were:
   * a failed read never moves or drops a sprite. */
  unread: Placements = new Map()
  /** The game's tile size: tilesets are whole tiles of it. */
  tileSize = 16
  /**
   * The point the Point tool places, chosen in the sprite's card. A new one is in no frame
   * yet: its first click places it on every frame, then a click moves it on the frame shown.
   */
  point: string | null = null
  /** The game's tags, by slot ('' unused: see runtime/tags.ts), as game.json names them. */
  tags: string[] = [DEFAULT_TAG]
  /**
   * The box the Box tool draws, chosen in the image's card: its tag's slot. A sprite has one
   * box per tag on each frame, a tileset one per tag on each tile. A new one is on no frame
   * yet: its first drawing goes on every frame, as a new point does.
   */
  tag: number | null = null
  /** The game's layers, from the bottom up, and the default one (see runtime/layers.ts), as game.json names them. */
  layers: string[] = [DEFAULT_LAYER]
  defaultLayer = DEFAULT_LAYER
  /** The layer the Layer tool puts tiles on, chosen in a tileset's card. */
  layer: string | null = null
  /** The animation the Animation tool adds frames to, chosen in a tileset's card, and its
   * frame chosen in the frames panel. */
  animation: string | null = null
  animationFrame = 0
  /** The maps that hold an animation of a tileset (it cannot be deleted then; the page knows the maps). */
  animationUsers: (tileset: string, name: string) => string[] = () => []
  /** An animation of a tileset was renamed: the maps follow. */
  onAnimationRenamed: (tileset: string, from: string, to: string) => void = () => {}
  /** The active sprite is playing its animation on the board. */
  playing = false
  playIndex = 0

  /** A sprite's pixels changed (to save it). */
  onEdit: (name: string) => void = () => {}
  /** The game's tags were named (to save game.json). */
  onTags: (tags: string[]) => void = () => {}
  /** The game's layers changed: named, renamed, deleted, moved, or another made the default (to save game.json). */
  onLayers: (layers: LayerSettings) => void = () => {}
  /** A sprite moved, the board color or the palette's rows changed (to save board.json). */
  onMoved: () => void = () => {}
  /** A frame was drawn on the board (`draft`): it is asked its name. */
  onDraft: (frame: Rect) => void = () => {}
  /** The palette changed, by `changePalette` or by undoing or redoing it (to save it and show it). */
  onPalette: (palette: PaletteState) => void = () => {}
  /** Undo touched a sprite that may be off screen. */
  onReveal: (name: string) => void = () => {}
  onMessage: (text: string) => void = () => {}

  private drag: Drag | null = null
  /** The drawing going on in linked copies, from the press to the release. */
  private linked: LinkedStroke | null = null
  /** The copies of the selection, found at a revision of the editor. */
  private found: { revision: number; copies: Copy[]; why: string | null } | null = null
  private playTimer: ReturnType<typeof setTimeout> | undefined
  private history = new History<Change>(changeBytes)
  /** Where the sprites sit on the board, in sprite pixels. */
  readonly layout = new Layout(() => this.sprites.keys(), (name) => this.rectOf(name))

  constructor(public palette: string[]) {
    super()
    this.color = hexToColor(palette[0] ?? '#000000')
  }

  // -------------------------------------------------------------------------
  // Board

  get placed(): Placed | null {
    return (this.active && this.sprites.get(this.active)) || null
  }

  get sprite(): Sprite | null {
    return this.placed?.sprite ?? null
  }

  /** Image being edited: the current frame of the active sprite. */
  get bmp(): Bitmap | null {
    const pl = this.placed
    return pl?.sprite.frames[pl.frame] ?? null
  }

  /** Index of the frame being edited. */
  get frame(): number {
    return this.placed?.frame ?? 0
  }

  /** Image to show for a sprite: the playing frame, else the one being edited. */
  shownFrame(name: string): Bitmap {
    const pl = this.sprites.get(name)!
    return pl.sprite.frames[this.shownIndex(name)] ?? pl.sprite.frames[0]
  }

  /** Index of the frame shown for a sprite (see `shownFrame`). */
  shownIndex(name: string): number {
    const pl = this.sprites.get(name)!
    return this.playing && name === this.active ? this.playIndex : pl.frame
  }

  /** Something changed: linked copies that are no longer where they were (their sprite
   * gone or renamed, their frame deleted, the image smaller) end the link. */
  override emit() {
    const link = this.link
    if (link && !link.copies.every((c) => {
      const b = this.sprites.get(c.name)?.sprite.frames[c.f]
      return b && c.x + link.w <= b.width && c.y + link.h <= b.height
    })) this.link = null
    super.emit()
  }

  get dragging() {
    return this.drag !== null
  }

  get canUndo() {
    return this.history.canUndo || this.floating !== null
  }

  get canRedo() {
    return this.history.canRedo
  }

  /** Where a sprite, a tileset, a font or a group (by its key, see groups.ts) is on the board. */
  rectOf(name: string): Rect | null {
    const group = groupOfKey(name)
    if (group !== null) return this.groups.get(group) ?? null
    const pl = this.sprites.get(name)
    if (!pl) return null
    const b = pl.sprite.frames[0]
    return { x: pl.x, y: pl.y, w: b.width, h: b.height }
  }

  bounds(): Rect | null {
    return boundsOf([this.layout.bounds(), ...this.groups.values()].filter((r) => r !== null))
  }

  /** Names in drawing order: alphabetical, active sprite last (on top). */
  drawOrder(): string[] {
    return this.layout.drawOrder(this.active)
  }

  /** Sprite under a board point (the topmost one). */
  hitTest(p: Point): string | null {
    return this.layout.hitTest(p, this.active)
  }

  /** Corner being dragged to resize a sprite or a group, if any. */
  get resizeCorner(): Corner | null {
    return this.drag?.kind === 'resize' || this.drag?.kind === 'groupResize' ? this.drag.corner : null
  }

  /** True while a sprite or a group being moved sits on another one (it will be pushed aside). */
  get placeBlocked(): boolean {
    const d = this.drag
    if (d?.kind === 'group') {
      const r = this.groups.get(d.group)!
      return obstacles(this.arrangement(), groupKey(d.group)).some((o) => overlaps(r, o))
    }
    return d?.kind === 'place' && this.layout.blocked(d.name)
  }

  /** The key of the group being moved, or resized by a corner, if any. */
  get draggedGroup(): string | null {
    const d = this.drag
    return d?.kind === 'group' || d?.kind === 'groupResize' ? groupKey(d.group) : null
  }

  /** The group being moved or resized, or the one what is being moved would join. */
  get heldGroup(): string | null {
    const d = this.drag
    if (d?.kind === 'group' || d?.kind === 'groupResize') return d.group
    return d?.kind === 'place' ? groupUnder(this.groups, this.rectOf(d.name)!) || null : null
  }

  /** What has corners to drag, with the Move tool: the groups, then the sprites over them. */
  resizable(): string[] {
    return this.tool === 'move' ? [...[...this.groups.keys()].map(groupKey), ...this.drawOrder()] : []
  }

  // --- Groups (groups.ts)

  /** A copy of where everything is, for groups.ts to change. */
  private arrangement(): Arrangement {
    return { items: [...this.sprites].map(([name, pl]) => ({ name, rect: this.rectOf(name)!, group: pl.group })), frames: new Map(this.groups) }
  }

  /** Shows a board changed by groups.ts; what changed, for undo. */
  private arrange(b: Arrangement): Change[] {
    const changes: Change[] = []
    for (const { name, rect, group } of b.items) {
      const pl = this.sprites.get(name)!
      if (pl.group !== group) this.groupRevision++
      pl.group = group
      if (pl.x === rect.x && pl.y === rect.y) continue
      changes.push({ kind: 'place', name, from: { x: pl.x, y: pl.y }, to: { x: rect.x, y: rect.y } })
      pl.x = rect.x
      pl.y = rect.y
    }
    for (const group of new Set([...this.groups.keys(), ...b.frames.keys()])) {
      const before = this.groups.get(group) ?? null
      const after = b.frames.get(group) ?? null
      if (before && after && before.x === after.x && before.y === after.y && before.w === after.w && before.h === after.h) continue
      changes.push({ kind: 'frame', group, before, after })
      this.setGroup(group, after)
    }
    return changes
  }

  private setGroup(group: string, frame: Rect | null) {
    this.groupRevision++
    if (frame) this.groups.set(group, frame)
    else this.groups.delete(group)
  }

  /** Keeps what a change of the board did as one step of undo, and saves it. */
  private moved(items: Change[]) {
    if (items.length) {
      this.history.push(items.length === 1 ? items[0] : { kind: 'group', items })
      this.onMoved()
    }
    this.emit()
  }

  /** Who is in which group, by where everything is: after an undo. */
  private regroup() {
    this.groupRevision++
    for (const [name, pl] of this.sprites) pl.group = groupUnder(this.groups, this.rectOf(name)!)
  }

  /** The group whose frame is under a board point, or null. */
  groupAt(p: Point): string | null {
    return groupAt(this.groups, p) || null
  }

  /** What was moved to a group here, or out of one, and its group: the files to move. */
  toFile(): Map<string, string> {
    return new Map([...this.sprites].filter(([, pl]) => pl.group !== pl.folder).map(([name, pl]) => [name, pl.group]))
  }

  /** The files of these are in these groups now. */
  filed(groups: ReadonlyMap<string, string>) {
    for (const [name, group] of groups) {
      const pl = this.sprites.get(name)
      if (pl) pl.folder = group
    }
  }

  /** A free spot on the board for something new (see `newSpot`). */
  newSpot(w: number, h: number, near: Point, group?: string): Point {
    return newSpot(this.arrangement(), w, h, near, group)
  }

  /** Puts everything in the group its folder says (see `adopt`). Not undoable. Returns true if anything moved. */
  adoptGroups(groupOf: (name: string) => string): boolean {
    const b = this.arrangement()
    adopt(b, groupOf)
    for (const [name, pl] of this.sprites) pl.folder = groupOf(name)
    const changed = this.arrange(b).length > 0
    if (changed) this.emit()
    return changed
  }

  /**
   * The files of one are in this group on disk: another app moved them, or made them there
   * (`isNew`). The board follows, unless it was moved here too: its save then moves the files.
   * Only this one: the others may be on their way, here or on disk. Returns true if anything moved.
   */
  adoptGroup(name: string, group: string, isNew = false): boolean {
    const pl = this.sprites.get(name)!
    const movedHere = !isNew && pl.group !== pl.folder
    pl.folder = group
    if (movedHere || pl.group === group) return false
    const b = this.arrangement()
    adopt(b, (n) => (n === name ? group : this.sprites.get(n)!.group))
    this.arrange(b)
    this.emit()
    return true
  }

  /** Makes a group of a frame of the board, with what is in it (see `setFrame`). */
  addGroup(group: string, frame: Rect) {
    const b = this.arrangement()
    setFrame(b, group, frame)
    this.moved(this.arrange(b))
  }

  /** Moves things to a group, or out of theirs (""), as one step of undo (see `putIn`). */
  moveToGroup(names: readonly string[], group: string) {
    const b = this.arrangement()
    putIn(b, names.filter((n) => this.sprites.has(n)), group)
    this.moved(this.arrange(b))
  }

  /** Packs what a group holds in a small square, as one step of undo (see `repack`). */
  repackGroup(group: string) {
    if (!this.groups.has(group)) return
    const b = this.arrangement()
    repack(b, group)
    this.moved(this.arrange(b))
  }

  /** Takes a group's frame away: what it held stays where it is, in no group. */
  ungroup(group: string) {
    const before = this.groups.get(group)
    if (!before) return
    this.setGroup(group, null)
    for (const pl of this.sprites.values()) if (pl.group === group) pl.group = ''
    this.moved([{ kind: 'frame', group, before, after: null }])
  }

  /** Not a step of undo, as a sprite renamed is not: the history follows it. */
  renameGroup(from: string, to: string) {
    const frame = this.groups.get(from)
    if (!frame) return
    this.setGroup(from, null)
    this.setGroup(to, frame)
    for (const pl of this.sprites.values()) if (pl.group === from) pl.group = to
    this.history.rewrite((c) => eachChange(c, (c) => (c.kind === 'frame' && c.group === from ? { ...c, group: to } : c)))
    this.onMoved()
    this.emit()
  }

  /** Starts moving a group with all it holds (Move tool, by its frame or its name). */
  grabGroup(group: string, p: Point) {
    const origin = this.groups.get(group)
    if (this.drag || !origin) return
    const items = [...this.sprites].filter(([, pl]) => pl.group === group).map(([name, pl]) => [name, { x: pl.x, y: pl.y }] as [string, Point])
    this.drag = { kind: 'group', group, start: { x: p.x, y: p.y }, origin, items }
    this.emit()
  }

  /** Shows the group being dragged, moved by (dx, dy). */
  private shiftGroup(d: Extract<Drag, { kind: 'group' }>, dx: number, dy: number) {
    this.groups.set(d.group, { ...d.origin, x: d.origin.x + dx, y: d.origin.y + dy })
    for (const [name, at] of d.items) {
      const pl = this.sprites.get(name)
      if (pl) Object.assign(pl, { x: at.x + dx, y: at.y + dy })
    }
  }

  /** A group's frame while a corner of it is dragged: it keeps what it holds, and stops against the other groups. */
  private resizedGroup(d: Extract<Drag, { kind: 'groupResize' }>, p: Point): Rect {
    const o = d.origin
    const held = boundsOf([...this.sprites].filter(([, pl]) => pl.group === d.group).map(([name]) => this.rectOf(name)!))
    const min = { w: SMALLEST_GROUP, h: SMALLEST_GROUP }
    if (held) {
      min.w = d.corner[1] === 'w' ? o.x + o.w - held.x : held.x + held.w - o.x
      min.h = d.corner[0] === 'n' ? o.y + o.h - held.y : held.y + held.h - o.y
    }
    const others = [...this.groups].filter(([name]) => name !== d.group).map(([, r]) => r)
    return resizeRect(o, d.corner, p.x - d.start.x, p.y - d.start.y, others, { min })
  }

  /** The frame drawn from `start` to `p`, stopped by the groups there are. */
  private drawnFrame(start: Point, p: Point): Rect {
    const corner = `${p.y < start.y ? 'n' : 's'}${p.x < start.x ? 'w' : 'e'}` as Corner
    return resizeRect({ x: start.x, y: start.y, w: 1, h: 1 }, corner, p.x - start.x, p.y - start.y, [...this.groups.values()])
  }

  /** Separates sprites that overlap (board.json edited by hand, older boards).
   * Not undoable. Returns true if anything moved. */
  untangle(): boolean {
    const b = this.arrangement()
    tidy(b, null)
    const moved = this.arrange(b).length > 0
    if (moved) this.emit()
    return moved
  }

  /** Puts the sprites where board.json says, now that it changed on disk (not undoable,
   * like `untangle`). The places of sprites the board does not show are kept. */
  placeAll(placements: Placements, groups: ReadonlyMap<string, Rect> = this.groups) {
    const frames = [...groups]
    this.groupRevision++
    this.groups.clear()
    for (const [name, r] of frames) this.groups.set(name, r)
    for (const [name, p] of placements) {
      const pl = this.sprites.get(name)
      if (pl) {
        pl.x = p.x
        pl.y = p.y
      } else this.unread.set(name, p)
    }
    this.emit()
  }

  /** Changes the board color (not undoable: it is a display setting). */
  setBackground(hex: string | null) {
    if (hex === this.background) return
    this.background = hex
    this.onMoved()
    this.emit()
  }

  /** What board.json should contain. */
  boardFile(): BoardFile {
    const placements = this.placements()
    for (const [name, p] of this.unread) if (!placements.has(name)) placements.set(name, p)
    return { placements, groups: new Map(this.groups), background: this.background, paletteRows: this.paletteRows }
  }

  placements(): Placements {
    return new Map([...this.sprites].map(([name, pl]) => [name, { x: pl.x, y: pl.y }]))
  }

  addSprite(sprite: Sprite, x: number, y: number) {
    this.sprites.set(sprite.name, { sprite, x, y, frame: 0, group: '', folder: '' })
    this.sprites.get(sprite.name)!.group = groupUnder(this.groups, this.rectOf(sprite.name)!)
    this.emit()
  }

  /**
   * Puts something new in a group, or in none (""), near a point (its top left): a full group's
   * frame grows to hold it. Not undoable, as making it is not.
   */
  addTo(sprite: Sprite, group: string, near: Point) {
    const { width, height } = sprite.frames[0]
    const spot = this.newSpot(width, height, near, group)
    this.addSprite(sprite, spot.x, spot.y)
    if (this.sprites.get(sprite.name)!.group === group) return
    const b = this.arrangement()
    putIn(b, [sprite.name], group)
    this.arrange(b)
    this.emit()
  }

  removeSprite(name: string) {
    if (this.active === name) {
      this.stop()
      this.drag = null
      this.overlay = null
      this.selection = null
      this.floating = null
      this.active = null
    }
    this.sprites.delete(name)
    this.history.rewrite((c) => renameChange(c, (n) => (n === name ? null : n)))
    this.emit()
  }

  renameSprite(from: string, to: string) {
    const pl = this.sprites.get(from)
    if (!pl) return
    this.sprites.delete(from)
    pl.sprite.name = to
    // Its files are new ones, in no group until the board is saved.
    pl.folder = ''
    this.sprites.set(to, pl)
    if (this.active === from) this.active = to
    for (const c of this.link?.copies ?? []) if (c.name === from) c.name = to
    this.history.rewrite((c) => renameChange(c, (n) => (n === from ? to : n)))
    this.emit()
  }

  /** A gesture is going on, or a selection floats over the sprite: it must not change
   * under them. */
  editing(name: string): boolean {
    return this.drag !== null || (name === this.active && this.floating !== null)
  }

  /** A sprite changed on disk becomes the version read, as one step of undo (undoing brings
   * the editor's version back, and saves it). It stays where it is on the board. */
  reloadSprite(sprite: Sprite) {
    const pl = this.sprites.get(sprite.name)
    if (!pl) return
    const before = spriteState(pl.sprite)
    const after = spriteState(sprite)
    if (sameState(before, after)) return
    this.unlinkIfIn(sprite.name)
    this.history.push({ kind: 'sprite', name: sprite.name, before, after })
    this.setState(pl, after)
    this.emit()
  }

  /** The sprite becomes a copy of `s`. */
  private setState(pl: Placed, s: SpriteState) {
    const copy = spriteState(s)
    pl.sprite.frames = copy.frames
    pl.sprite.meta = copy.meta
    pl.frame = Math.min(pl.frame, copy.frames.length - 1)
    if (pl.sprite.name === this.active) {
      this.overlay = null
      this.selection = null
    }
  }

  /** Makes a sprite the one being edited (drops any floating selection first). */
  activate(name: string | null) {
    if (name === this.active) return
    this.stop()
    this.commitFloating()
    this.drag = null
    this.overlay = null
    this.selection = null
    this.active = name && this.sprites.has(name) ? name : null
    // A point stays chosen on a sprite that has it too (a hand on each of the hero's sprites).
    if (this.point && !(this.sprite && pointNames(this.sprite.meta).includes(this.point))) this.point = null
    // A box stays chosen on an image that has one of its tag too.
    if (this.tag !== null && !this.imageBoxTags.includes(this.tag)) this.tag = null
    // The image's own tools are in its card: another kind of image has none of them, so the
    // pencil takes over.
    if (!this.toolApplies(this.tool)) this.tool = 'pencil'
    this.emit()
  }

  /** Copy of a sprite as it should be saved (floating selection included). */
  snapshot(name = this.active): Sprite | null {
    const sprite = name ? this.sprites.get(name)?.sprite : null
    if (!sprite) return null
    const frames = sprite.frames.map((b) => b.clone())
    if (name === this.active && this.floating) blit(frames[sprite === this.placed?.sprite ? this.placed.frame : 0], this.floating.bmp, this.floating.x, this.floating.y)
    return { name: sprite.name, meta: structuredClone(sprite.meta), frames }
  }

  private setFrame(pl: Placed, f: number, bmp: Bitmap) {
    pl.sprite.frames[f] = bmp
    if (f === 0) {
      pl.sprite.meta.frameWidth = bmp.width
      pl.sprite.meta.frameHeight = bmp.height
    }
  }

  private toLocal(p: PointerInput): PointerInput {
    const pl = this.placed!
    return { ...p, x: p.x - pl.x, y: p.y - pl.y }
  }

  // -------------------------------------------------------------------------
  // Tools and color

  /**
   * Can this tool work on the image being edited? The origin is a sprite's (not a
   * tileset's or a font's), walls are a tileset's: on the other kind (or with nothing to edit), the tool stays where it is,
   * greyed out, and a click says why instead of doing nothing.
   */
  toolApplies(tool: ToolId, name = this.active): boolean {
    if (tool === 'origin') return name !== null && !isStill(name)
    if (tool === 'point') return name !== null && !isStill(name) && this.point !== null
    if (tool === 'box') return name !== null && !isFont(name) && this.tag !== null
    // An autotile's tiles are on one layer together, chosen in its card, never tile by tile.
    if (tool === 'layer') return name !== null && isTileset(name) && !this.sprites.get(name)?.sprite.meta.format && this.layer !== null
    if (tool === 'animation') return name !== null && isTileset(name) && this.animation !== null
    return true
  }

  /** Why a tool cannot work on the image being edited (see `toolApplies`). */
  whyNot(tool: ToolId): string {
    if (tool === 'origin') return 'The origin is for sprites: a tileset or a font has none'
    if (tool === 'point') return this.point ? 'Points are for sprites: a tileset or a font has none' : "Pick a point in the sprite's card, or add one"
    if (tool === 'animation') return this.active !== null && isTileset(this.active) ? "Pick an animation in the tileset's card, or add one" : "Animations are a tileset's: its tiles, played in turn. Pick a tileset"
    if (tool === 'layer') {
      if (this.sprite?.meta.format) return "An autotile is on one layer, all of its tiles: pick it in its card's Layer"
      return this.active !== null && isTileset(this.active) ? "Pick a layer in the tileset's card" : "The Layer tool puts a tileset's tiles on a layer. Pick a tileset"
    }
    return this.tag !== null ? "Boxes are a sprite's or a tileset's: a font has none" : "Pick a box in the image's card, or add one"
  }

  setTool(tool: ToolId) {
    // Linked copies stay linked: they are drawn in with the other tools.
    if (tool !== 'select') {
      this.commitFloating()
      this.selection = null
    }
    this.tool = tool
    this.emit()
  }

  setColor(color: Color) {
    this.color = color
    if (this.tool === 'eraser' || this.tool === 'picker' || this.tool === 'select' || this.tool === 'move') {
      this.tool = 'pencil'
    }
    // A color picked is to be put down: the pencil stops shading.
    this.shading = null
    this.emit()
  }

  /** The brush tool in hand, or null. */
  get brushTool(): BrushTool | null {
    return this.tool === 'pencil' || this.tool === 'eraser' ? this.tool : null
  }

  /** The size the tool in hand draws at: its brush's, 1 for the others. */
  get brushSize(): number {
    const t = this.brushTool
    return t ? this.brush[t] : 1
  }

  /** Sets the size of the brush in hand (one of BRUSH_SIZES). */
  setBrushSize(size: number) {
    const t = this.brushTool
    if (!t || !(BRUSH_SIZES as readonly number[]).includes(size) || this.brush[t] === size) return
    this.brush = { ...this.brush, [t]: size }
    this.emit()
  }

  /** The next size up or down for the brush in hand ([ and ]). */
  stepBrushSize(dir: 1 | -1) {
    const i = BRUSH_SIZES.indexOf(this.brushSize as (typeof BRUSH_SIZES)[number])
    const next = BRUSH_SIZES[Math.max(0, Math.min(BRUSH_SIZES.length - 1, i + dir))]
    this.setBrushSize(next)
  }

  setSymmetry(on: boolean) {
    if (on === this.symmetry) return
    this.symmetry = on
    this.emit()
  }

  setFilled(on: boolean) {
    if (on === this.filled) return
    this.filled = on
    this.emit()
  }

  /** Sets what the pencil puts down, and takes the pencil. */
  setShading(shading: Shading) {
    this.shading = shading
    if (this.tool !== 'pencil') this.setTool('pencil')
    else this.emit()
  }

  /** Is what the tool in hand draws mirrored now? */
  get mirrored(): boolean {
    return this.symmetry && this.brushTool !== null
  }

  /** The width of the pieces the active image is mirrored in (see `symmetry`). */
  pieceWidth(): number {
    const bmp = this.bmp
    const name = this.active
    if (!bmp || !name) return 1
    if (isTileset(name)) return this.tileSize
    if (isFont(name)) return fontCell(bmp).width
    return bmp.width
  }

  /** A pixel's column mirrored across the middle of its piece. */
  private mirrorX(x: number, piece: number): number {
    const x0 = Math.floor(x / piece) * piece
    return x0 + piece - 1 - (x - x0)
  }

  /**
   * The pixels of the active image a dab of the tool in hand at `q` covers: its brush, and
   * mirrored when symmetry is on; each once, inside the image (and inside the copy drawn in,
   * with linked copies).
   */
  private dabPixels(q: Point): Point[] {
    const bmp = this.bmp
    if (!bmp) return []
    const area = this.linked ? this.copyRect(this.linked.source) : null
    const piece = this.mirrored ? this.pieceWidth() : 0
    const seen = new Set<number>()
    const out: Point[] = []
    const add = (x: number, y: number) => {
      if (!bmp.inBounds(x, y) || (area && !rectContains(area, { x, y }))) return
      const i = y * bmp.width + x
      if (seen.has(i)) return
      seen.add(i)
      out.push({ x, y })
    }
    for (const o of brushOffsets(this.brushSize)) {
      const x = q.x + o.x
      const y = q.y + o.y
      if (!bmp.inBounds(x, y)) continue
      add(x, y)
      if (piece) add(this.mirrorX(x, piece), y)
    }
    return out
  }

  /** The color shading turns a pixel into: its shadow, or the color it is the shadow of
   * (the closest one, when several share it), see-through colors as the others. Empty pixels
   * stay empty, and a color with nothing darker (or lighter) in the palette stays as it is. */
  shadedColor(c: Color, lighter: boolean): Color {
    if (c === TRANSPARENT) return c
    const hex = colorToHex(c).toLowerCase()
    if (!lighter) {
      const s = this.shadows[hex]
      return s ? hexToColor(s) : c
    }
    let best: string | null = null
    let bestDistance = Infinity
    const lab = oklab(parseInt(hex.slice(1, 7), 16))
    for (const p of this.palette) {
      const ph = p.toLowerCase()
      if (ph === hex || this.shadows[ph] !== hex) continue
      const l = oklab(parseInt(ph.slice(1, 7), 16))
      const d = (l[0] - lab[0]) ** 2 + (l[1] - lab[1]) ** 2 + (l[2] - lab[2]) ** 2
      if (d < bestDistance) {
        bestDistance = d
        best = ph
      }
    }
    return best ? hexToColor(best) : c
  }

  /**
   * What the tool in hand would draw under the pointer, in the active image's pixels: the
   * pencil's color (or each pixel shaded), the eraser's empty pixels, over every pixel its brush
   * covers. Empty while drawing (the stroke shows itself) or off the active image.
   */
  brushPreview(): { x: number; y: number; color: Color }[] {
    const hv = this.hover
    const pl = this.placed
    const bmp = this.bmp
    const tool = this.tool
    if (!hv || !pl || !bmp || this.drag || (tool !== 'pencil' && tool !== 'eraser')) return []
    if (this.hitTest(hv) !== this.active) return []
    let area: Rect | null = null
    if (this.link) {
      const c = this.copyAt(hv)
      if (!c?.on) return []
      area = this.copyRect(c)
    }
    const q = { x: hv.x - pl.x, y: hv.y - pl.y }
    const piece = this.mirrored ? this.pieceWidth() : 0
    const seen = new Set<number>()
    const out: { x: number; y: number; color: Color }[] = []
    const add = (x: number, y: number) => {
      const i = y * bmp.width + x
      if (seen.has(i)) return
      seen.add(i)
      const color = tool === 'eraser' ? TRANSPARENT : this.shading ? this.shadedColor(bmp.get(x, y), this.shading === 'lighter') : this.color
      out.push({ x, y, color })
    }
    for (const o of brushOffsets(this.brushSize)) {
      const x = q.x + o.x
      const y = q.y + o.y
      if (!bmp.inBounds(x, y) || (area && !rectContains(area, { x, y }))) continue
      add(x, y)
      // A mirrored pixel in linked copies is drawn only inside the copy, as the stroke is.
      if (piece) {
        const mx = this.mirrorX(x, piece)
        if (!area || rectContains(area, { x: mx, y })) add(mx, y)
      }
    }
    return out
  }

  /** The size of the rectangle or ellipse being dragged, shown beside it. */
  get shapeSize(): { w: number; h: number } | null {
    const d = this.drag
    return d?.kind === 'shape' && d.rect ? { w: d.rect.w, h: d.rect.h } : null
  }

  /** Each color of the palette's shadow (see runtime/palette.ts): what Darker and Lighter follow. */
  shadows: Record<string, string> = {}

  setPalette(palette: string[], shadows: Record<string, string>) {
    this.palette = palette
    this.shadows = shadows
    this.emit()
  }

  /** Colors that can be drawn with: the palette's. */
  private inPalette(c: Color) {
    const hex = colorToHex(c)
    return this.palette.some((p) => p === hex)
  }

  // -------------------------------------------------------------------------
  // Pointer (board coordinates)

  down(p: PointerInput) {
    if (this.drag) return
    if (this.tool === 'move') {
      const name = this.hitTest(p)
      const group = name ? null : this.groupAt(p)
      if (name) this.grab(name, p)
      else if (group) this.grabGroup(group, p)
      else this.drag = { kind: 'draw', start: { x: p.x, y: p.y } }
      return
    }
    this.stop()
    if (this.link && this.linkedDown(p)) return this.emit()
    // The first press on another sprite only focuses it; it does not draw.
    const hit = this.hitTest(p)
    if (hit && hit !== this.active && !this.insideSelection(p)) {
      this.activate(hit)
      return
    }
    if (!this.target(p)) {
      if (this.tool === 'select') this.deselect()
      return
    }
    const q = this.toLocal(p)
    const bmp = this.bmp!
    switch (this.tool) {
      case 'pencil':
      case 'eraser': {
        const shading = this.tool === 'pencil' && this.shading ? ((this.shading === 'lighter') !== p.alt ? 'lighter' : 'darker') : null
        this.drag = { kind: 'paint', before: bmp.clone(), last: q, path: [], covered: new Map(), shading }
        this.plot(q)
        break
      }
      case 'fill': {
        const before = bmp.clone()
        if (this.linked ? this.fillInCopy(this.linked.source, q) : floodFill(bmp, q.x, q.y, this.color)) this.commit(before)
        break
      }
      case 'origin': {
        if (!this.toolApplies('origin')) {
          this.onMessage(this.whyNot('origin'))
          break
        }
        // A sprite always has its origin: a click or a drag moves it, never clears it.
        this.drag = { kind: 'origin', before: this.origin }
        this.setOriginRaw(q)
        break
      }
      case 'point': {
        if (!this.toolApplies('point')) {
          this.onMessage(this.whyNot('point'))
          break
        }
        const point = this.point!
        this.drag = { kind: 'point', before: this.pointsOf(this.sprite!), point, every: !pointNames(this.sprite!.meta).includes(point) }
        this.placePointRaw(this.drag, q)
        break
      }
      case 'box': {
        if (!this.toolApplies('box')) {
          this.onMessage(this.whyNot('box'))
          break
        }
        // On a sprite, one box per tag on each frame (`sprite(name).box(tag)`); a tag the
        // sprite has nowhere yet goes on every frame, as a new point does.
        const tag = this.tag!
        if (!isTileset(this.active!)) {
          const sprite = this.sprite!
          this.drag = { kind: 'spriteBox', before: this.boxesOf(sprite), tag, every: !boxTags(sprite.meta).includes(tag), start: q, moved: false }
          break
        }
        const ts = this.tileSize
        const column = Math.floor(q.x / ts)
        const row = Math.floor(q.y / ts)
        this.drag = { kind: 'box', before: this.tileBoxes.map((b) => ({ ...b })), column, row, tag, start: q, moved: false }
        break
      }
      case 'animation': {
        if (!this.toolApplies('animation')) {
          this.onMessage(this.whyNot('animation'))
          break
        }
        // A click on a tile adds it as the animation's next frame.
        const bmp = this.bmp
        if (!bmp || q.x < 0 || q.y < 0 || q.x >= bmp.width || q.y >= bmp.height) break
        const ts = this.tileSize
        const a = this.chosenAnimation
        if (a) this.changeAnimation({ ...a, frames: [...a.frames, { column: Math.floor(q.x / ts), row: Math.floor(q.y / ts) }] }, a.frames.length)
        break
      }
      case 'layer': {
        if (!this.toolApplies('layer')) {
          this.onMessage(this.whyNot('layer'))
          break
        }
        // A click puts the tile on the layer chosen; a drag, every tile it goes over (a roof
        // is a few tiles).
        this.drag = { kind: 'layer', before: this.tileLayers }
        this.setTileLayer(q, this.layer!)
        break
      }
      case 'picker':
        this.drag = { kind: 'pick' }
        this.pick(q)
        break
      case 'line':
      case 'rect':
      case 'ellipse':
        this.drag = { kind: 'shape', start: q, rect: null }
        this.updateShape(q)
        break
      case 'select':
        this.selectDown(q)
        break
    }
    // A drawing done at once (fill) is over; the others end on release.
    if (!this.drag) this.linked = null
    this.emit()
  }

  /** Starts moving a sprite on the board (Move tool, or dragging its name). */
  grab(name: string, p: Point) {
    if (this.drag || !this.sprites.has(name)) return
    this.activate(name)
    const pl = this.sprites.get(name)!
    this.drag = { kind: 'place', name, start: { x: p.x, y: p.y }, origin: { x: pl.x, y: pl.y } }
    this.emit()
  }

  /** Starts resizing a sprite by one of its corners (Move tool). The
   * opposite corner stays in place; drawn pixels stay where they are. */
  startResize(name: string, corner: Corner, p: Point) {
    const group = groupOfKey(name)
    if (group !== null) {
      const origin = this.groups.get(group)
      if (!this.drag && origin) this.drag = { kind: 'groupResize', group, corner, start: { x: p.x, y: p.y }, origin }
      return this.emit()
    }
    if (this.drag || !this.sprites.has(name)) return
    this.activate(name)
    const pl = this.sprites.get(name)!
    // An autotile is the size of its template, always.
    if (pl.sprite.meta.format) {
      this.onMessage('An autotile tileset is 4 × 4 tiles, as its template: it is not resized')
      return
    }
    // A tileset grows and shrinks at its bottom: the maps point to its tiles by row, so a
    // row added or cut on top would move every tile under them.
    if (isTileset(name) && corner[0] === 'n') {
      this.onMessage('A tileset adds or removes rows at its bottom: drag a bottom corner')
      return
    }
    const origin = this.rectOf(name)!
    this.drag = {
      kind: 'resize',
      name,
      corner,
      start: { x: p.x, y: p.y },
      origin,
      frames: pl.sprite.frames.slice(),
      rect: origin,
    }
    this.emit()
  }

  /** What stops a sprite growing: the others and, in a group, its frame. */
  private around(name: string): Rect[] {
    const { group } = this.sprites.get(name)!
    const b = this.arrangement()
    if (!group) return obstacles(b, name)
    return [...b.items.filter((i) => i.group === group && i.name !== name).map((i) => i.rect), ...walls(this.groups.get(group)!, MAX_ART_SIZE)]
  }

  /** New footprint while dragging a corner: at least 1×1 (a tile, for a tileset; a cell,
   * for a font), at most MAX_ART_SIZE, and stopped by the other sprites (they may touch). A
   * tileset keeps its width (TILESET_COLUMNS tiles): only its rows change. A font keeps its
   * grid of characters: its cells change, a pixel at a time. */
  private resizeRect(d: Extract<Drag, { kind: 'resize' }>, p: Point): Rect {
    if (isFont(d.name)) {
      const rows = fontRows(this.charactersOf(d.name))
      const step = { w: FONT_COLUMNS, h: rows }
      const max = { w: Math.floor(MAX_ART_SIZE / FONT_COLUMNS) * FONT_COLUMNS, h: Math.floor(MAX_ART_SIZE / rows) * rows }
      return resizeRect(d.origin, d.corner, p.x - d.start.x, p.y - d.start.y, this.around(d.name), { step, min: step, max })
    }
    // A tileset is whole tiles: its edges move a tile at a time.
    const tileset = isTileset(d.name)
    const step = tileset ? this.tileSize : 1
    const most = Math.floor(MAX_ART_SIZE / step) * step
    return resizeRect(d.origin, d.corner, p.x - d.start.x, p.y - d.start.y, this.around(d.name), {
      step,
      min: { w: tileset ? d.origin.w : step, h: step },
      max: { w: tileset ? d.origin.w : most, h: most },
    })
  }

  /** Shows a sprite at a new footprint (preview while dragging a corner). */
  private previewResize(d: Extract<Drag, { kind: 'resize' }>, r: Rect) {
    const pl = this.sprites.get(d.name)
    if (!pl) return
    d.rect = r
    const ox = d.origin.x - r.x
    const oy = d.origin.y - r.y
    d.frames.forEach((b, f) => this.setFrame(pl, f, r.w === b.width && r.h === b.height && !ox && !oy ? b : this.resizedImage(d.name, b, r.w, r.h, ox, oy)))
    pl.x = r.x
    pl.y = r.y
  }

  private insideSelection(p: PointerInput): boolean {
    if (this.tool !== 'select' || !this.placed) return false
    const q = this.toLocal(p)
    const f = this.floating
    if (f) return rectContains({ x: f.x, y: f.y, w: f.bmp.width, h: f.bmp.height }, q)
    return !!this.selection && rectContains(this.selection, q)
  }

  /** Chooses the sprite a press acts on and activates it. */
  private target(p: PointerInput): boolean {
    if (this.tool === 'select' && this.placed) {
      // Moving the current selection may start outside the sprite.
      const q = this.toLocal(p)
      const f = this.floating
      if (f && rectContains({ x: f.x, y: f.y, w: f.bmp.width, h: f.bmp.height }, q)) return true
      if (!f && this.selection && rectContains(this.selection, q)) return true
    }
    const name = this.hitTest(p)
    if (!name) return false
    this.activate(name)
    return true
  }

  move(p: PointerInput) {
    this.hover = { x: p.x, y: p.y }
    const d = this.drag
    if (!d) return this.emitPointer()
    if (d.kind === 'place') {
      const pl = this.sprites.get(d.name)
      if (pl) {
        pl.x = d.origin.x + p.x - d.start.x
        pl.y = d.origin.y + p.y - d.start.y
      }
      return this.emit()
    }
    if (d.kind === 'group') {
      this.shiftGroup(d, p.x - d.start.x, p.y - d.start.y)
      return this.emit()
    }
    if (d.kind === 'groupResize') {
      this.groups.set(d.group, this.resizedGroup(d, p))
      return this.emit()
    }
    if (d.kind === 'draw') {
      this.draft = this.drawnFrame(d.start, p)
      return this.emit()
    }
    if (d.kind === 'resize') {
      const r = this.resizeRect(d, p)
      if (r.x !== d.rect.x || r.y !== d.rect.y || r.w !== d.rect.w || r.h !== d.rect.h) this.previewResize(d, r)
      return this.emit()
    }
    const q = this.toLocal(p)
    switch (d.kind) {
      case 'paint':
        this.plot(q, d.last)
        d.last = q
        break
      case 'pick':
        this.pick(q)
        break
      case 'origin':
        this.setOriginRaw(q)
        break
      case 'point':
        this.placePointRaw(d, q)
        break
      case 'box':
        if (q.x !== d.start.x || q.y !== d.start.y) d.moved = true
        if (d.moved) this.dragBox(d, q)
        break
      case 'layer':
        this.setTileLayer(q, this.layer!)
        break
      case 'spriteBox':
        if (q.x !== d.start.x || q.y !== d.start.y) d.moved = true
        if (d.moved) this.dragSpriteBox(d, q)
        break
      case 'shape':
        this.updateShape(q)
        break
      case 'select':
        if (q.x !== d.start.x || q.y !== d.start.y) d.moved = true
        this.selection = this.clipToImage(rectFromCorners(d.start, q))
        break
      case 'float':
        if (this.floating) {
          this.floating.x = d.origin.x + q.x - d.start.x
          this.floating.y = d.origin.y + q.y - d.start.y
          this.selection = { x: this.floating.x, y: this.floating.y, w: this.floating.bmp.width, h: this.floating.bmp.height }
        }
        break
    }
    this.emit()
  }

  up(p: PointerInput) {
    const d = this.drag
    this.drag = null
    if (!d) return
    if (d.kind === 'place') {
      const pl = this.sprites.get(d.name)
      if (!pl) return this.emit()
      // Sprites never overlap (they may touch): closest free spot, in the group it is dropped in.
      const group = groupUnder(this.groups, this.rectOf(d.name)!)
      const b = this.arrangement()
      if (!drop(b, d.name)) this.onMessage(`No room left in “${group}”: drag a corner of its frame to make it larger`)
      Object.assign(pl, d.origin)
      return this.moved(this.arrange(b))
    }
    if (d.kind === 'group') {
      const b = this.arrangement()
      dropGroup(b, d.group)
      this.shiftGroup(d, 0, 0)
      return this.moved(this.arrange(b))
    }
    if (d.kind === 'groupResize') {
      const frame = this.groups.get(d.group)!
      this.groups.set(d.group, d.origin)
      if (frame.x === d.origin.x && frame.y === d.origin.y && frame.w === d.origin.w && frame.h === d.origin.h) return this.emit()
      return this.addGroup(d.group, frame)
    }
    if (d.kind === 'draw') {
      const frame = this.draft
      const large = frame && !p.cancelled && frame.w >= SMALLEST_GROUP && frame.h >= SMALLEST_GROUP
      if (!large) this.draft = null
      this.emit()
      if (large) this.onDraft(frame)
      return
    }
    if (d.kind === 'resize') {
      // Back to the original, then resize for real (one undo step).
      const r = d.rect
      this.previewResize(d, d.origin)
      if (r.w !== d.origin.w || r.h !== d.origin.h) this.resize(r.w, r.h, d.origin.x - r.x, d.origin.y - r.y)
      return this.emit()
    }
    const bmp = this.bmp
    if (!bmp) return
    const q = this.toLocal(p)
    switch (d.kind) {
      case 'paint':
        this.commit(d.before)
        break
      case 'shape':
        this.updateShape(q)
        if (this.overlay) {
          const before = bmp.clone()
          blit(bmp, this.overlay, 0, 0)
          this.overlay = null
          this.commit(before)
        }
        break
      case 'origin': {
        const after = this.origin!
        if (!d.before || d.before.x !== after.x || d.before.y !== after.y) this.setOrigin(after, d.before)
        break
      }
      case 'point':
        this.pushPoints(d.before)
        break
      case 'box': {
        if (d.moved) this.dragBox(d, q)
        else {
          // A click: a tile without a box of the tag gets one on its whole area (walls take
          // one click; the drag is for half tiles); a click in a tile's box takes it off.
          const ts = this.tileSize
          const had = d.before.find((b) => b.column === d.column && b.row === d.row && b.tag === d.tag)
          if (!had) this.setTileBox(d.column, d.row, d.tag, { x: 0, y: 0, width: ts, height: ts })
          else if (inBox(had, q.x - d.column * ts, q.y - d.row * ts)) this.setTileBox(d.column, d.row, d.tag, null)
        }
        const after = this.tileBoxes
        if (JSON.stringify(after) !== JSON.stringify(d.before)) {
          this.history.push({ kind: 'tileBoxes', name: this.active!, before: d.before, after: after.map((b) => ({ ...b })) })
          this.onEdit(this.active!)
        }
        break
      }
      case 'layer':
        if (JSON.stringify(this.tileLayers) !== JSON.stringify(d.before)) {
          this.history.push({ kind: 'tileLayers', name: this.active!, before: d.before, after: this.tileLayers })
          this.onEdit(this.active!)
        }
        break
      case 'spriteBox': {
        if (d.moved) this.dragSpriteBox(d, q)
        else {
          // A drag draws the box; a click in it takes it off the frame shown (a frame of a
          // hit without its hurt box). A click anywhere else changes nothing.
          const had = d.before[this.frame]?.find((b) => b.tag === d.tag)
          if (had && inBox(had, q.x, q.y)) this.setSpriteBoxRaw({ ...d, every: false }, null)
          else this.onMessage(had ? 'Drag to draw it again; a click in the box takes it off this frame' : 'Drag on the sprite to draw the box')
        }
        const after = this.boxesOf(this.sprite!)
        if (JSON.stringify(after) !== JSON.stringify(d.before)) {
          this.history.push({ kind: 'spriteBoxes', name: this.active!, before: d.before, after })
          this.onEdit(this.active!)
        }
        break
      }
      case 'select':
        if (!d.moved) this.selection = null
        break
      case 'float':
        // Saving includes the floating selection at its new position.
        this.onEdit(this.active!)
        break
    }
    this.linked = null
    this.emit()
  }

  leave() {
    this.hover = null
    this.emitPointer()
  }

  /** Draws the stroke on to `p`, through every pixel from `from`. */
  private plot(p: Point, from?: Point) {
    const d = this.drag
    if (d?.kind !== 'paint') return
    for (const q of from ? linePoints(from.x, from.y, p.x, p.y) : [p]) this.stroke(d, q)
    if (this.linked) this.spread(this.linked)
  }

  /**
   * The stroke goes through one more pixel. The pencil at 1 pixel is pixel-perfect, always:
   * where the stroke turns a corner (a pixel beside the one before and the one after, those
   * two diagonal to each other), the corner pixel is taken back, so a freehand line stays one
   * pixel thin with no doubled steps. A click still puts down any pixel, and a corner drawn
   * on purpose is two strokes. Nothing to choose: drawn lines in pixel art never want the
   * doubled corner.
   */
  private stroke(d: Extract<Drag, { kind: 'paint' }>, q: Point) {
    const path = d.path
    const b = path[path.length - 1]
    if (b && b.x === q.x && b.y === q.y) return
    const a = path[path.length - 2]
    if (this.tool === 'pencil' && this.brushSize === 1 && a && b && Math.abs(a.x - q.x) === 1 && Math.abs(a.y - q.y) === 1) {
      path.pop()
      this.undab(d, b)
    }
    path.push(q)
    if (path.length > 2) path.shift()
    this.dab(d, q)
  }

  /** Dabs the tool's brush at `q`. Shading changes each pixel once a stroke, from the color
   * it had before it: going over it again does not darken it further. */
  private dab(d: Extract<Drag, { kind: 'paint' }>, q: Point) {
    const bmp = this.bmp!
    const c = this.tool === 'eraser' ? TRANSPARENT : this.color
    for (const t of this.dabPixels(q)) {
      const i = t.y * bmp.width + t.x
      const n = d.covered.get(i) ?? 0
      d.covered.set(i, n + 1)
      if (!d.shading) bmp.set(t.x, t.y, c)
      else if (n === 0) bmp.set(t.x, t.y, this.shadedColor(d.before.get(t.x, t.y), d.shading === 'lighter'))
    }
  }

  /** Takes back a dab: what no other dab of the stroke covers is as before it. */
  private undab(d: Extract<Drag, { kind: 'paint' }>, q: Point) {
    const bmp = this.bmp!
    for (const t of this.dabPixels(q)) {
      const i = t.y * bmp.width + t.x
      const n = (d.covered.get(i) ?? 1) - 1
      if (n > 0) d.covered.set(i, n)
      else {
        d.covered.delete(i)
        bmp.set(t.x, t.y, d.before.get(t.x, t.y))
      }
    }
  }

  /** Long press: takes the color shown at a board point, from any sprite,
   * or the board color where no pixel is drawn. `boardHex` is the board
   * color as shown (the game's or the editor's default). Returns the color
   * found and whether it could be taken (only palette colors can). */
  pickAt(p: Point, boardHex: string): { color: Color; ok: boolean } {
    const hit = this.hitTest(p)
    let c: Color = TRANSPARENT
    if (hit) {
      const pl = this.sprites.get(hit)!
      c = this.shownFrame(hit).get(p.x - pl.x, p.y - pl.y)
    }
    if (c === TRANSPARENT) c = hexToColor(boardHex)
    const ok = this.inPalette(c)
    if (c === this.color) return { color: c, ok }
    if (ok) this.setColor(c)
    else this.onMessage(`${colorToHex(c)} is not in the palette`)
    return { color: c, ok }
  }

  /** Whether the active sprite is placed on maps by itself (see `SpriteMeta.place`). */
  get placeable(): boolean {
    return !!this.sprite?.meta.place
  }

  /** Makes the active sprite placed on maps by itself, or not, as one undo step. A tileset
   * or a font never is. */
  setPlaceable(on: boolean) {
    const name = this.active
    const sprite = this.sprite
    if (!name || !sprite || isStill(name) || on === !!sprite.meta.place) return
    if (on) sprite.meta.place = true
    else delete sprite.meta.place
    this.history.push({ kind: 'placeable', name, after: on })
    this.onEdit(name)
    this.emit()
  }

  /**
   * Origin of the active sprite (local pixel); null on a tileset or a font, which have none.
   * Every sprite has one: its top left until it is moved, as the runtime reads a sprite
   * without one (see `originOf`).
   */
  get origin(): Point | null {
    const name = this.active
    return name && this.sprite && !isStill(name) ? originOf(this.sprite.meta) : null
  }

  /** Moves the origin to a pixel of the active image, with no history. */
  private setOriginRaw(p: Point) {
    const sprite = this.sprite
    if (!sprite) return
    const bmp = this.bmp!
    storeOrigin(sprite.meta, { x: Math.max(0, Math.min(bmp.width - 1, p.x)), y: Math.max(0, Math.min(bmp.height - 1, p.y)) })
  }

  /** Records a move of the origin as one undo step (already made). */
  private setOrigin(after: Point, before: Point | null) {
    const name = this.active
    if (!name) return
    this.history.push({ kind: 'origin', name, before, after })
    this.onEdit(name)
  }

  // --- Points: named pixels on each frame, where the game attaches another sprite ---

  /** The active sprite's points, in their order, and the new one chosen, not placed yet. */
  get pointNames(): string[] {
    const names = this.sprite ? pointNames(this.sprite.meta) : []
    return this.point && !names.includes(this.point) ? [...names, this.point] : names
  }

  /** Where a point is on a frame of the active sprite (the frame shown by default), or null. */
  pointAt(name: string, f = this.frame): Point | null {
    return this.sprite?.meta.frames[f]?.points?.[name] ?? null
  }

  /** Chooses the point the Point tool places, and takes the tool. */
  choosePoint(name: string) {
    if (!this.sprite || isStill(this.active!) || !this.pointNames.includes(name)) return
    this.point = name
    this.setTool('point')
  }

  /**
   * A new point, named as the code will ask for it (`anim.sprite.point('hand')`), chosen to be placed:
   * it is in no frame until the first click, which places it on every frame. Returns why not,
   * or null.
   */
  addPoint(name: string): string | null {
    const why = this.whyNotPointName(name)
    if (why) return why
    this.point = name
    this.setTool('point')
    return null
  }

  /** Renames a point on every frame, in its place in the list. Returns why not, or null. */
  renamePoint(from: string, to: string): string | null {
    if (from === to) return null
    const why = this.whyNotPointName(to)
    if (why) return why
    const sprite = this.sprite
    if (!sprite) return null
    if (pointNames(sprite.meta).includes(from)) {
      const before = this.pointsOf(sprite)
      for (const f of sprite.meta.frames) {
        f.points = Object.fromEntries(Object.entries(f.points!).map(([n, p]) => [n === from ? to : n, p]))
      }
      this.pushPoints(before)
    }
    if (this.point === from) this.point = to
    this.emit()
    return null
  }

  /** Deletes a point from every frame, as one undo step (a new one is only forgotten). */
  deletePoint(name: string) {
    const sprite = this.sprite
    if (!sprite) return
    if (pointNames(sprite.meta).includes(name)) {
      const before = this.pointsOf(sprite)
      for (const f of sprite.meta.frames) {
        delete f.points![name]
        if (!Object.keys(f.points!).length) delete f.points
      }
      this.pushPoints(before)
    }
    if (this.point === name) {
      this.point = null
      if (this.tool === 'point') this.tool = 'pencil'
    }
    this.emit()
  }

  private whyNotPointName(name: string): string | null {
    if (!isPointName(name)) return "A point's name is one word, as the code writes it: anim.sprite.point('hand')"
    if (this.pointNames.includes(name)) return `This sprite has a point named ${name} already`
    return null
  }

  /** A copy of each frame's points. */
  private pointsOf(sprite: Sprite): (FramePoints | undefined)[] {
    return sprite.meta.frames.map((f) => f.points && structuredClone(f.points))
  }

  private setPoints(sprite: Sprite, points: (FramePoints | undefined)[]) {
    sprite.meta.frames.forEach((f, i) => {
      const p = points[i]
      if (p && Object.keys(p).length) f.points = structuredClone(p)
      else delete f.points
    })
  }

  /** Puts the dragged point on a pixel of the frame shown (of every frame when new), with no
   * history. */
  private placePointRaw(d: Extract<Drag, { kind: 'point' }>, q: Point) {
    const sprite = this.sprite
    const bmp = this.bmp
    if (!sprite || !bmp) return
    const at = { x: Math.max(0, Math.min(bmp.width - 1, q.x)), y: Math.max(0, Math.min(bmp.height - 1, q.y)) }
    sprite.meta.frames.forEach((f, i) => {
      if (d.every || i === this.frame) f.points = { ...f.points, [d.point]: { ...at } }
    })
  }

  /** The active sprite's points changed from `before`: one undo step, if they did. */
  private pushPoints(before: (FramePoints | undefined)[]) {
    const name = this.active
    const sprite = this.sprite
    if (!name || !sprite) return
    const after = this.pointsOf(sprite)
    if (JSON.stringify(after) === JSON.stringify(before)) return
    this.history.push({ kind: 'points', name, before, after })
    this.onEdit(name)
  }

  /** The boxes of the active tileset's tiles (empty for a sprite). */
  get tileBoxes(): TileBox[] {
    return this.sprite?.meta.boxes ?? []
  }

  /** Sets (or clears, with null) the box of a tag on a tile of the active tileset, with no history. */
  private setTileBox(column: number, row: number, tag: number, r: { x: number; y: number; width: number; height: number } | null) {
    const sprite = this.sprite
    if (!sprite) return
    const rest = this.tileBoxes.filter((b) => b.column !== column || b.row !== row || b.tag !== tag)
    const all = r ? sortTileBoxes([...rest, { column, row, tag, ...r }]) : rest
    if (all.length) sprite.meta.boxes = all
    else delete sprite.meta.boxes
  }

  /** The tiles of the active tileset on a layer of their own (empty for a sprite). The list is
   * never changed in place: a new one replaces it. */
  get tileLayers(): TileLayer[] {
    return this.sprite?.meta.layers ?? []
  }

  /** Puts the tile under a pixel of the active tileset on a layer, with no history. Nothing
   * outside the tileset. The default layer is no entry: the tile has none of its own. */
  private setTileLayer(q: Point, layer: string) {
    const sprite = this.sprite
    const bmp = this.bmp
    if (!sprite || !bmp || q.x < 0 || q.y < 0 || q.x >= bmp.width || q.y >= bmp.height) return
    const ts = this.tileSize
    const column = Math.floor(q.x / ts)
    const row = Math.floor(q.y / ts)
    const list = this.tileLayers
    const now = list.find((c) => c.column === column && c.row === row)?.layer ?? this.defaultLayer
    if (now === layer) return
    const rest = list.filter((c) => c.column !== column || c.row !== row)
    const all = layer === this.defaultLayer ? rest : sortTileBoxes([...rest, { column, row, layer }])
    if (all.length) sprite.meta.layers = all
    else delete sprite.meta.layers
  }

  /** The box being dragged: from the pixel pressed to the one under the pointer, kept
   * inside the tile pressed (one box per tile, never across two). */
  private dragBox(d: Extract<Drag, { kind: 'box' }>, q: Point) {
    const ts = this.tileSize
    const x0 = d.column * ts
    const y0 = d.row * ts
    const inTile = (p: Point) => ({ x: Math.max(x0, Math.min(x0 + ts - 1, p.x)), y: Math.max(y0, Math.min(y0 + ts - 1, p.y)) })
    const r = rectFromCorners(inTile(d.start), inTile(q))
    this.setTileBox(d.column, d.row, d.tag, { x: r.x - x0, y: r.y - y0, width: r.w, height: r.h })
  }

  /** The boxes of the active sprite's frame shown (in its frame's pixels), by tag. */
  get spriteBoxes(): SpriteBox[] {
    return this.sprite?.meta.frames[this.frame]?.boxes ?? []
  }

  /** The tags of the active sprite's boxes, on any frame. */
  get spriteBoxTags(): number[] {
    return this.sprite ? boxTags(this.sprite.meta) : []
  }

  /** A copy of each frame's boxes. */
  private boxesOf(sprite: Sprite): (SpriteBox[] | undefined)[] {
    return sprite.meta.frames.map((f) => f.boxes && f.boxes.map((b) => ({ ...b })))
  }

  private setBoxes(sprite: Sprite, boxes: (SpriteBox[] | undefined)[]) {
    sprite.meta.frames.forEach((f, i) => {
      const b = boxes[i]
      if (b && b.length) f.boxes = b.map((x) => ({ ...x }))
      else delete f.boxes
    })
  }

  /** Sets (or clears, with null) the dragged tag's box on the frame shown (every frame when
   * the drag says so), with no history. */
  private setSpriteBoxRaw(d: Extract<Drag, { kind: 'spriteBox' }>, r: Omit<SpriteBox, 'tag'> | null) {
    const sprite = this.sprite
    if (!sprite) return
    sprite.meta.frames.forEach((f, i) => {
      if (!d.every && i !== this.frame) return
      const rest = (f.boxes ?? []).filter((b) => b.tag !== d.tag)
      const all = r ? sortBoxes([...rest, { tag: d.tag, ...r }]) : rest
      if (all.length) f.boxes = all
      else delete f.boxes
    })
  }

  /** The sprite's box being dragged: from the pixel pressed to the one under the pointer,
   * both in, kept inside the frame. */
  private dragSpriteBox(d: Extract<Drag, { kind: 'spriteBox' }>, q: Point) {
    const bmp = this.bmp!
    const inFrame = (p: Point) => ({ x: Math.max(0, Math.min(bmp.width - 1, p.x)), y: Math.max(0, Math.min(bmp.height - 1, p.y)) })
    const r = rectFromCorners(inFrame(d.start), inFrame(q))
    this.setSpriteBoxRaw(d, { x: r.x, y: r.y, width: r.w, height: r.h })
  }

  // -------------------------------------------------------------------------
  // Boxes and their tags (see runtime/tags.ts): chosen in the image's card, the tags saved in game.json

  /** The tags the active image has boxes of, on any frame or tile, in slot order. */
  get imageBoxTags(): number[] {
    const sprite = this.sprite
    if (!sprite) return []
    if (isTileset(sprite.name)) return [...new Set(this.tileBoxes.map((b) => b.tag))].sort((a, b) => a - b)
    return boxTags(sprite.meta)
  }

  /** The boxes listed in the image's card: its tags, and the new one chosen, not drawn yet. */
  get boxList(): number[] {
    const tags = this.imageBoxTags
    return this.tag !== null && !tags.includes(this.tag) ? [...tags, this.tag] : tags
  }

  /** Chooses the box the Box tool draws, and takes the tool. */
  chooseBox(slot: number) {
    if (!this.sprite || isFont(this.active!) || !this.tags[slot]) return
    this.tag = slot
    this.setTool('box')
  }

  /**
   * A box of a tag, chosen to be drawn: a tag of the game, or a new one, named in game.json's
   * first unused slot. It is on no frame until it is drawn. Returns why not, or null.
   */
  addBox(name: string): string | null {
    if (!isTagName(name)) return "A box's tag is one word, as the code writes it: box('hurt')"
    let slot = this.tags.indexOf(name)
    if (slot < 0) {
      slot = this.tags.findIndex((n, i) => i > 0 && !n)
      if (slot < 0) slot = this.tags.length
      if (slot >= TAG_SLOTS) return `A game has ${TAG_SLOTS} tags at most: use one of them`
      const tags = [...this.tags]
      tags[slot] = name
      this.setTags(tags)
    }
    this.chooseBox(slot)
    return null
  }

  /** Deletes the image's boxes of a tag, from every frame or tile, as one undo step (a new one
   * is only forgotten). The tag stays the game's. */
  deleteBox(slot: number) {
    const sprite = this.sprite
    const name = this.active
    if (!sprite || !name) return
    if (this.imageBoxTags.includes(slot)) {
      if (isTileset(name)) {
        const before = this.tileBoxes.map((b) => ({ ...b }))
        const rest = before.filter((b) => b.tag !== slot)
        if (rest.length) sprite.meta.boxes = rest
        else delete sprite.meta.boxes
        this.history.push({ kind: 'tileBoxes', name, before, after: rest.map((b) => ({ ...b })) })
      } else {
        const before = this.boxesOf(sprite)
        this.setBoxes(sprite, before.map((f) => f?.filter((b) => b.tag !== slot)))
        this.history.push({ kind: 'spriteBoxes', name, before, after: this.boxesOf(sprite) })
      }
      this.onEdit(name)
    }
    if (this.tag === slot) {
      this.tag = null
      if (this.tool === 'box') this.tool = 'pencil'
    }
    this.emit()
  }

  /** The game's tags changed on disk (game.json): a box of a tag now unnamed is no longer chosen. */
  loadTags(tags: string[]) {
    this.tags = [...tags]
    if (this.tag !== null && !this.tags[this.tag]) {
      this.tag = null
      if (this.tool === 'box') this.tool = 'pencil'
    }
    this.emit()
  }

  /**
   * Renames a tag: every box that has it keeps it (the art holds its slot). The code's
   * `box('…')` with the old name is a type error until it is renamed there too.
   */
  renameTag(slot: number, name: string): string | null {
    if (this.tags[slot] === name) return null
    const why = this.whyNotTagName(name)
    if (why) return why
    const tags = [...this.tags]
    tags[slot] = name
    this.setTags(tags)
    return null
  }

  private setTags(tags: string[]) {
    for (let i = 0; i < tags.length; i++) tags[i] ??= ''
    this.tags = tags
    this.onTags(tags)
    this.emit()
  }

  private whyNotTagName(name: string): string | null {
    if (!isTagName(name)) return "A box's tag is one word, as the code writes it: box('hurt')"
    if (this.tags.includes(name)) return `There is a tag named ${name} already`
    return null
  }

  // -------------------------------------------------------------------------
  // Animations of a tileset (see runtime/maps.ts): named in its card, each made of any of its
  // tiles in any order (a click on a tile adds it), played at its own speed. Its tiles stay
  // tiles: the World page places either.

  /** The active tileset's animations (empty for a sprite). The list is never changed in place. */
  get tileAnimations(): TileAnimation[] {
    return this.sprite?.meta.animations ?? []
  }

  /** The animation chosen in the active tileset's card, if it has it. */
  get chosenAnimation(): TileAnimation | null {
    return this.tileAnimations.find((a) => a.name === this.animation) ?? null
  }

  /** Chooses an animation in the tileset's card, and the Animation tool with it. */
  chooseAnimation(name: string) {
    if (!this.tileAnimations.some((a) => a.name === name)) return
    if (this.animation !== name) this.animationFrame = 0
    this.animation = name
    this.setTool('animation')
  }

  /** A new animation of the active tileset, with no frame yet, chosen: a click on a tile adds one. Returns why not, or null. */
  addAnimation(name: string): string | null {
    const tileset = this.active
    if (!tileset || !isTileset(tileset)) return 'Animations are a tileset\'s: pick a tileset'
    if (!isAnimationName(name)) return "An animation's name is one word, as maps and the code write it: torch, water"
    if (this.tileAnimations.some((a) => a.name === name)) return `There is an animation named ${name} already`
    this.setAnimations([...this.tileAnimations, { name, frames: [], fps: ANIMATION_FPS }])
    this.chooseAnimation(name)
    return null
  }

  /** Renames an animation of the active tileset; the maps that hold it follow. Returns why not, or null. */
  renameAnimation(from: string, to: string): string | null {
    if (from === to) return null
    if (!isAnimationName(to)) return "An animation's name is one word, as maps and the code write it: torch, water"
    if (this.tileAnimations.some((a) => a.name === to)) return `There is an animation named ${to} already`
    // Not a step of undo, as the maps that follow it are not: the board's history follows it
    // too, or undoing a change from before would bring back a name the maps no longer hold.
    const name = this.active!
    const rename = (list: TileAnimation[]) => list.map((a) => (a.name === from ? { ...copyAnimation(a), name: to } : a))
    this.sprite!.meta.animations = rename(this.tileAnimations)
    this.history.rewrite((c) => eachChange(c, (c) => (c.kind === 'tileAnimations' && c.name === name ? { ...c, before: rename(c.before), after: rename(c.after) } : c)))
    if (this.animation === from) this.animation = to
    this.onEdit(name)
    this.onAnimationRenamed(tilesetName(name), from, to)
    this.emit()
    return null
  }

  /** Deletes an animation of the active tileset: refused while a map holds it. Returns why not, or null. */
  deleteAnimation(name: string): string | null {
    const users = this.animationUsers(tilesetName(this.active!), name)
    if (users.length) return `${name} is on the map${users.length > 1 ? 's' : ''} ${users.join(', ')}: erase it there first`
    this.setAnimations(this.tileAnimations.filter((a) => a.name !== name).map(copyAnimation))
    if (this.animation === name) {
      this.animation = null
      if (this.tool === 'animation') this.tool = 'pencil'
    }
    this.emit()
    return null
  }

  /** Chooses a frame of the animation chosen, in the frames panel. */
  setAnimationFrame(i: number) {
    const a = this.chosenAnimation
    if (!a) return
    this.animationFrame = Math.max(0, Math.min(a.frames.length - 1, i))
    this.emit()
  }

  /** The animation chosen's speed, in frames per second. */
  setAnimationFps(fps: number) {
    const a = this.chosenAnimation
    const n = Math.max(MIN_FPS, Math.min(MAX_FPS, Math.round(fps)))
    if (a && a.fps !== n) this.changeAnimation({ ...a, fps: n }, this.animationFrame)
  }

  /** Deletes the frame chosen of the animation chosen. */
  deleteAnimationFrame() {
    const a = this.chosenAnimation
    if (!a || !a.frames.length) return
    this.changeAnimation({ ...a, frames: a.frames.filter((_, i) => i !== this.animationFrame) }, Math.min(this.animationFrame, a.frames.length - 2))
  }

  /** Shows the frame chosen once more, right after it: held twice as long. */
  repeatAnimationFrame() {
    const a = this.chosenAnimation
    const f = a?.frames[this.animationFrame]
    if (!a || !f) return
    const frames = [...a.frames]
    frames.splice(this.animationFrame + 1, 0, { ...f })
    this.changeAnimation({ ...a, frames }, this.animationFrame + 1)
  }

  /** Moves a frame of the animation chosen to another place (dragged in the frames panel). */
  moveAnimationFrame(from: number, to: number) {
    const a = this.chosenAnimation
    if (!a || from === to || !a.frames[from] || !a.frames[to]) return
    const frames = [...a.frames]
    const [f] = frames.splice(from, 1)
    frames.splice(to, 0, f)
    this.changeAnimation({ ...a, frames }, to)
  }

  /** Replaces the animation chosen of the active tileset, as one undo step, and chooses a frame. */
  private changeAnimation(next: TileAnimation, frame: number) {
    this.setAnimations(this.tileAnimations.map((a) => (a.name === next.name ? copyAnimation(next) : copyAnimation(a))))
    this.animationFrame = Math.max(0, frame)
    this.emit()
  }

  /** Sets the active tileset's animations, as one undo step. */
  private setAnimations(list: TileAnimation[]) {
    const name = this.active
    const sprite = this.sprite
    if (!name || !sprite) return
    const before = this.tileAnimations.map(copyAnimation)
    if (list.length) sprite.meta.animations = list
    else delete sprite.meta.animations
    this.history.push({ kind: 'tileAnimations', name, before, after: list.map(copyAnimation) })
    this.onEdit(name)
  }

  // -------------------------------------------------------------------------
  // Layers (see runtime/layers.ts): the game's, made, named and ordered on the Settings page
  // and saved in game.json. A tileset's tiles are put on them with the Layer tool, chosen in
  // its card's list; a sprite placed on maps, or an autotile (all of its tiles), on one with
  // its card's Layer; what has no layer of its own is on the default one.

  /** The layer the active image is on as a whole: a sprite placed on maps (its own), or an
   * autotile (its tiles'); else the default one. */
  get spriteLayer(): string {
    const meta = this.sprite?.meta
    const own = meta?.format ? meta.layers?.[0]?.layer : meta?.layer
    return own && this.layers.includes(own) ? own : this.defaultLayer
  }

  /** Chooses a layer in the image's card: on a tileset, the Layer tool puts tiles on it; a
   * sprite placed on maps, or an autotile with all of its tiles, goes on it, as one undo step. */
  chooseLayer(layer: string) {
    const name = this.active
    const sprite = this.sprite
    if (!name || !sprite || !this.layers.includes(layer)) return
    if (sprite.meta.format) {
      if (layer === this.spriteLayer) return
      const before = this.tileLayers
      const every: TileLayer[] = []
      if (layer !== this.defaultLayer) for (let r = 0; r < AUTOTILE_SIZE; r++) for (let c = 0; c < AUTOTILE_SIZE; c++) every.push({ column: c, row: r, layer })
      if (every.length) sprite.meta.layers = every
      else delete sprite.meta.layers
      this.history.push({ kind: 'tileLayers', name, before, after: every.map((c) => ({ ...c })) })
      this.onEdit(name)
      this.emit()
      return
    }
    if (isTileset(name)) {
      this.layer = layer
      this.setTool('layer')
      return
    }
    if (isStill(name) || layer === this.spriteLayer) return
    const before = sprite.meta.layer
    const after = layer === this.defaultLayer ? undefined : layer
    if (after) sprite.meta.layer = after
    else delete sprite.meta.layer
    this.history.push({ kind: 'spriteLayer', name, before, after })
    this.onEdit(name)
    this.emit()
  }

  /**
   * A new layer of the game, on top of the others (from the Settings page: nothing is put on
   * it, nor any tool taken). Returns why not, or null.
   */
  addLayer(name: string): string | null {
    const why = this.whyNotLayerName(name)
    if (why) return why
    if (this.layers.length >= MAX_LAYERS) return `A game has ${MAX_LAYERS} layers at most`
    this.setLayers([...this.layers, name], this.defaultLayer)
    return null
  }

  /**
   * Renames a layer, in the whole game: every tile and sprite on it stays on it. The code's
   * `layer: '…'` with the old name is a type error until it is renamed there too.
   */
  renameLayer(from: string, to: string): string | null {
    if (from === to) return null
    const why = this.whyNotLayerName(to)
    if (why) return why
    const layer = (l: string | undefined) => (l === from ? to : l)
    const cells = (list: TileLayer[]) => list.map((c) => (c.layer === from ? { ...c, layer: to } : c))
    for (const [name, pl] of this.sprites) {
      const meta = pl.sprite.meta
      const changed = meta.layer === from || meta.layers?.some((c) => c.layer === from)
      if (!changed) continue
      if (meta.layer === from) meta.layer = to
      if (meta.layers) meta.layers = cells(meta.layers)
      this.onEdit(name)
    }
    // The history follows, or undoing a change from before would bring back the old name.
    this.history.rewrite((c) =>
      eachChange(c, (c) =>
        c.kind === 'tileLayers' ? { ...c, before: cells(c.before), after: cells(c.after) } : c.kind === 'spriteLayer' ? { ...c, before: layer(c.before), after: layer(c.after) } : c,
      ),
    )
    if (this.layer === from) this.layer = to
    this.setLayers(this.layers.map((l) => (l === from ? to : l)), this.defaultLayer === from ? to : this.defaultLayer)
    return null
  }

  /** The images with a tile or a sprite on a layer, by their names on the board. */
  layerUsers(layer: string): string[] {
    return [...this.sprites].filter(([, pl]) => pl.sprite.meta.layer === layer || pl.sprite.meta.layers?.some((c) => c.layer === layer)).map(([name]) => name).sort()
  }

  /** Deletes a layer of the game: refused for the default one, and while a tile or a sprite is on it. */
  deleteLayer(layer: string): string | null {
    if (layer === this.defaultLayer) return `${layer} is the default layer: make another the default first`
    const users = this.layerUsers(layer)
    if (users.length) return `${users.map(shownName).join(', ')} ${users.length > 1 ? 'have' : 'has'} tiles or a sprite on ${layer}: put them on another layer first`
    if (this.layer === layer) {
      this.layer = null
      if (this.tool === 'layer') this.tool = 'pencil'
    }
    this.setLayers(this.layers.filter((l) => l !== layer), this.defaultLayer)
    return null
  }

  /** Moves a layer one step up (over the next) or down, in the game's order. */
  moveLayer(layer: string, up: boolean) {
    const i = this.layers.indexOf(layer)
    const j = up ? i + 1 : i - 1
    if (i < 0 || j < 0 || j >= this.layers.length) return
    const layers = [...this.layers]
    ;[layers[i], layers[j]] = [layers[j], layers[i]]
    this.setLayers(layers, this.defaultLayer)
  }

  /** Makes a layer the default one: of what has no layer of its own (the actors, most tiles). */
  makeDefaultLayer(layer: string) {
    if (!this.layers.includes(layer) || layer === this.defaultLayer) return
    this.setLayers(this.layers, layer)
  }

  /** The game's layers changed on disk (game.json). */
  loadLayers({ layers, defaultLayer }: LayerSettings) {
    this.layers = [...layers]
    this.defaultLayer = defaultLayer
    if (this.layer !== null && !this.layers.includes(this.layer)) {
      this.layer = null
      if (this.tool === 'layer') this.tool = 'pencil'
    }
    this.emit()
  }

  /**
   * Layers the art names that the game does not have (an older tileset's tiles above the
   * actors, or a file written by hand) become the game's, on top. Returns whether any did.
   */
  adoptLayers(): boolean {
    const named = new Set<string>()
    for (const [, pl] of this.sprites) {
      if (pl.sprite.meta.layer) named.add(pl.sprite.meta.layer)
      for (const c of pl.sprite.meta.layers ?? []) named.add(c.layer)
    }
    const missing = [...named].filter((n) => !this.layers.includes(n)).sort()
    if (!missing.length) return false
    this.setLayers([...this.layers, ...missing].slice(0, MAX_LAYERS), this.defaultLayer)
    return true
  }

  private setLayers(layers: string[], defaultLayer: string) {
    this.layers = layers
    this.defaultLayer = defaultLayer
    this.onLayers({ layers: [...layers], defaultLayer })
    this.emit()
  }

  private whyNotLayerName(name: string): string | null {
    if (!isLayerName(name)) return "A layer's name is one word, as the code writes it: layer: 'roofs'"
    if (this.layers.includes(name)) return `There is a layer named ${name} already`
    return null
  }

  private pick(p: Point) {
    const c = this.bmp!.get(p.x, p.y)
    if (c === TRANSPARENT || c === this.color) return
    if (this.inPalette(c)) this.color = c
    else this.onMessage(`${colorToHex(c)} is not in the palette`)
  }

  private updateShape(p: PointerInput) {
    const d = this.drag
    const bmp = this.bmp
    if (d?.kind !== 'shape' || !bmp) return
    const overlay = new Bitmap(bmp.width, bmp.height)
    if (this.tool === 'line') {
      const end = p.shift ? constrainLine(d.start.x, d.start.y, p.x, p.y) : p
      for (const q of linePoints(d.start.x, d.start.y, end.x, end.y)) overlay.set(q.x, q.y, this.color)
    } else {
      let end: Point = p
      if (p.shift) {
        // A square, a circle
        const s = Math.max(Math.abs(p.x - d.start.x), Math.abs(p.y - d.start.y))
        end = { x: d.start.x + Math.sign(p.x - d.start.x || 1) * s, y: d.start.y + Math.sign(p.y - d.start.y || 1) * s }
      }
      d.rect = rectFromCorners(d.start, end)
      if (this.tool === 'ellipse') drawEllipse(overlay, d.rect, this.color, this.filled)
      else drawRect(overlay, d.rect, this.color, this.filled)
    }
    // In linked copies, only what is inside the copy is drawn.
    if (this.linked) {
      const area = this.copyRect(this.linked.source)
      for (let y = 0; y < overlay.height; y++) {
        for (let x = 0; x < overlay.width; x++) if (!rectContains(area, { x, y })) overlay.set(x, y, TRANSPARENT)
      }
    }
    this.overlay = overlay
  }

  /** Records a change of the active image in the history (of every linked copy, when they
   * are drawn in). */
  private commit(before: Bitmap) {
    if (this.linked) {
      const s = this.linked
      this.linked = null
      return this.commitLinked(s)
    }
    const bmp = this.bmp
    const name = this.active
    if (!bmp || !name || before.equals(bmp)) return
    this.history.push({ kind: 'pixels', name, f: this.frame, before, after: bmp.clone() })
    this.onEdit(name)
    this.emit()
  }

  // -------------------------------------------------------------------------
  // Selection (active sprite, local coordinates)

  private clipToImage(r: Rect) {
    const bmp = this.bmp!
    return clipRect(r, bmp.width, bmp.height)
  }

  private selectDown(p: PointerInput) {
    const f = this.floating
    if (f && rectContains({ x: f.x, y: f.y, w: f.bmp.width, h: f.bmp.height }, p)) {
      if (p.alt) this.stamp()
      this.drag = { kind: 'float', start: p, origin: { x: f.x, y: f.y } }
      return
    }
    if (!f && this.selection && rectContains(this.selection, p)) {
      this.lift(!p.alt)
      this.drag = { kind: 'float', start: p, origin: { x: this.floating!.x, y: this.floating!.y } }
      return
    }
    this.commitFloating()
    this.drag = { kind: 'select', start: p, moved: false }
    this.selection = this.clipToImage(rectFromCorners(p, p))
  }

  /** Lifts the selected pixels so they can be moved. */
  private lift(cut: boolean) {
    const bmp = this.bmp
    if (!bmp || !this.selection || this.floating) return
    const before = bmp.clone()
    const r = this.selection
    this.floating = { bmp: extract(bmp, r), x: r.x, y: r.y, before }
    if (cut) clearRect(bmp, r)
  }

  /** Stamps the floating selection in place without dropping it. */
  private stamp() {
    const bmp = this.bmp
    if (bmp && this.floating) blit(bmp, this.floating.bmp, this.floating.x, this.floating.y)
  }

  /** Drops the floating selection into the image. */
  commitFloating() {
    const bmp = this.bmp
    const f = this.floating
    if (!bmp || !f) return
    this.floating = null
    blit(bmp, f.bmp, f.x, f.y)
    this.selection = this.clipToImage({ x: f.x, y: f.y, w: f.bmp.width, h: f.bmp.height })
    this.commit(f.before)
  }

  /** Lets the selection go, and the linked copies (Done, Esc). */
  deselect() {
    this.commitFloating()
    this.selection = null
    this.link = null
    this.emit()
  }

  selectAll() {
    const bmp = this.bmp
    if (!bmp) return
    this.commitFloating()
    this.link = null
    this.tool = 'select'
    this.selection = { x: 0, y: 0, w: bmp.width, h: bmp.height }
    this.emit()
  }

  flip(axis: 'h' | 'v') {
    const bmp = this.bmp
    const pl = this.placed
    if (!bmp || !pl || this.refusedWhileLinked()) return
    if (!this.selection) {
      // No selection: the whole image.
      const before = bmp.clone()
      this.setFrame(pl, pl.frame, axis === 'h' ? flipH(bmp) : flipV(bmp))
      return this.commit(before)
    }
    this.lift(true)
    const f = this.floating!
    f.bmp = axis === 'h' ? flipH(f.bmp) : flipV(f.bmp)
    this.onEdit(this.active!)
    this.emit()
  }

  /**
   * A quarter turn clockwise (three make one counter-clockwise). The selection turns
   * around its center and floats: what sticks out of the image is cut only on Done, so
   * it can be moved back in first. With no selection, a square image turns in place; any
   * other is selected whole and floats, rather than giving one frame a size the sprite's
   * other frames, origin and box don't have.
   */
  rotate() {
    const bmp = this.bmp
    const pl = this.placed
    if (!bmp || !pl || this.refusedWhileLinked()) return
    if (!this.selection) {
      if (bmp.width === bmp.height) {
        const before = bmp.clone()
        this.setFrame(pl, pl.frame, rotateCW(bmp))
        return this.commit(before)
      }
      this.selectAll()
    }
    this.lift(true)
    const f = this.floating!
    const w = f.bmp.width
    const h = f.bmp.height
    f.bmp = rotateCW(f.bmp)
    // trunc, not floor: an odd difference rounds toward the old corner both ways, so four
    // turns land where they started instead of drifting a pixel.
    f.x += Math.trunc((w - h) / 2)
    f.y += Math.trunc((h - w) / 2)
    this.selection = { x: f.x, y: f.y, w: h, h: w }
    this.onEdit(this.active!)
    this.emit()
  }

  deleteSelection() {
    const bmp = this.bmp
    if (!bmp) return
    if (this.link) return this.clearCopies()
    if (this.floating) {
      const before = this.floating.before
      this.floating = null
      this.commit(before)
    } else if (this.selection) {
      const before = bmp.clone()
      clearRect(bmp, this.selection)
      this.commit(before)
    }
    this.emit()
  }

  copy() {
    const bmp = this.bmp
    if (!bmp) return
    if (this.floating) this.clipboard = this.floating.bmp.clone()
    else this.clipboard = extract(bmp, this.selection ?? { x: 0, y: 0, w: bmp.width, h: bmp.height })
    this.onMessage('Copied')
    // The selection bar's Paste turns on.
    this.emit()
  }

  cut() {
    if (this.refusedWhileLinked()) return
    this.copy()
    if (!this.selection) this.selectAll()
    this.deleteSelection()
  }

  /** Pastes into the active sprite (which may differ from the one copied from). */
  paste() {
    const bmp = this.bmp
    if (!bmp || !this.clipboard || this.refusedWhileLinked()) return
    this.commitFloating()
    const x = this.selection?.x ?? 0
    const y = this.selection?.y ?? 0
    this.floating = { bmp: this.clipboard.clone(), x, y, before: bmp.clone() }
    this.selection = { x, y, w: this.clipboard.width, h: this.clipboard.height }
    this.tool = 'select'
    this.onEdit(this.active!)
    this.emit()
  }

  // -------------------------------------------------------------------------
  // Linked copies (copies.ts): the selection's pixels found elsewhere on the board, in any
  // frame of any image, linked so that drawing in one draws in all.

  /** Every copy of the selected pixels on the board, the selection first, or why it can't
   * be linked (too small, one color, alone). Found again only after a change. */
  copiesOfSelection(): { copies: Copy[]; why: string | null } {
    if (this.found?.revision !== this.revision) this.found = { revision: this.revision, ...this.searchCopies() }
    return this.found
  }

  private searchCopies(): { copies: Copy[]; why: string | null } {
    const pl = this.placed
    const bmp = this.bmp
    const sel = this.selection
    if (!pl || !bmp || !sel || this.floating) return { copies: [], why: 'Select pixels to find their copies' }
    const pattern = extract(bmp, sel)
    const why = whyNotLinkable(pattern)
    if (why) return { copies: [], why }
    const source: Copy = { name: pl.sprite.name, f: pl.frame, x: sel.x, y: sel.y, on: true }
    const copies = [source]
    for (const name of [...this.sprites.keys()].sort()) {
      this.sprites.get(name)!.sprite.frames.forEach((b, f) => {
        const taken = name === source.name && f === source.f ? [sel] : []
        for (const r of findCopies(b, pattern, taken)) copies.push({ name, f, x: r.x, y: r.y, on: true })
      })
    }
    return { copies, why: copies.length < 2 ? 'These pixels are nowhere else' : null }
  }

  /** Links the copies of the selection (F): it becomes one of them. Every image shows a frame
   * with a copy in it, so the board shows as many as it can. */
  linkCopies() {
    const { copies, why } = this.copiesOfSelection()
    if (why) return this.onMessage(why)
    const sel = this.selection!
    this.stop()
    this.selection = null
    this.link = { w: sel.w, h: sel.h, copies: copies.map((c) => ({ ...c })) }
    for (const name of new Set(copies.map((c) => c.name))) {
      const pl = this.sprites.get(name)!
      if (!copies.some((c) => c.name === name && c.f === pl.frame)) pl.frame = copies.find((c) => c.name === name)!.f
    }
    this.emit()
  }

  /** The link ends; the pixels stay as they are. */
  unlink() {
    if (!this.link) return
    this.link = null
    this.emit()
  }

  /** The linked copy under a board point, among those shown. */
  copyAt(p: Point): Copy | null {
    const link = this.link
    const name = link && this.hitTest(p)
    if (!link || !name) return null
    const pl = this.sprites.get(name)!
    const f = this.shownIndex(name)
    const q = { x: p.x - pl.x, y: p.y - pl.y }
    return link.copies.find((c) => c.name === name && c.f === f && rectContains(this.copyRect(c), q)) ?? null
  }

  /** A copy's rectangle, in its image's pixels. */
  copyRect(c: Copy): Rect {
    return { x: c.x, y: c.y, w: this.link?.w ?? 0, h: this.link?.h ?? 0 }
  }

  private unlinkIfIn(name: string) {
    if (this.link?.copies.some((c) => c.name === name)) this.link = null
  }

  private refusedWhileLinked(): boolean {
    if (this.link) this.onMessage('The copies are linked: Done (Esc) first')
    return this.link !== null
  }

  /**
   * A press while copies are linked. Select: a click on a copy leaves it out or brings it
   * back; anywhere else, the link ends and a new selection starts. The drawing tools draw
   * in a copy, any one on the board, and nowhere else. Returns true when the press is done.
   */
  private linkedDown(p: PointerInput): boolean {
    const c = this.copyAt(p)
    if (this.tool === 'select') {
      if (!c) {
        this.link = null
        return false
      }
      c.on = !c.on
      return true
    }
    if (!DRAWING_TOOLS.includes(this.tool)) return false
    if (!c?.on) {
      this.onMessage(c ? 'This copy is left out: click it with Select to bring it back' : 'The copies are linked: draw inside one, or Done (Esc)')
      return true
    }
    // Any copy can be drawn in: its image becomes the one being edited, at its frame.
    this.activate(c.name)
    this.placed!.frame = c.f
    this.linked = this.beginLinked(c)
    return false
  }

  private beginLinked(source: Copy): LinkedStroke {
    const before: LinkedStroke['before'] = new Map()
    for (const c of this.link!.copies) {
      const key = `${c.name}\n${c.f}`
      if (c.on && !before.has(key)) before.set(key, { name: c.name, f: c.f, bmp: this.sprites.get(c.name)!.sprite.frames[c.f].clone() })
    }
    return { source, before }
  }

  /**
   * Draws in every other copy what changed in the one drawn in since the press: a pixel the
   * stroke changed takes its new color, every other one stays as it was. Images other than
   * the one being edited get a new bitmap, so the board draws them again.
   */
  private spread(s: LinkedStroke) {
    const link = this.link
    const bmp = this.bmp
    if (!link || !bmp) return
    const area = this.copyRect(s.source)
    const now = extract(bmp, area)
    const was = extract(s.before.get(`${s.source.name}\n${s.source.f}`)!.bmp, area)
    for (const { name, f, bmp: before } of s.before.values()) {
      const pl = this.sprites.get(name)
      if (!pl) continue
      const inPlace = pl === this.placed && f === pl.frame
      let target: Bitmap | null = inPlace ? bmp : null
      for (const c of link.copies) {
        if (!c.on || c.name !== name || c.f !== f || c === s.source) continue
        for (let y = 0; y < link.h; y++) {
          for (let x = 0; x < link.w; x++) {
            const i = y * link.w + x
            const color = now.data[i] !== was.data[i] ? now.data[i] : before.get(c.x + x, c.y + y)
            const current = (target ?? pl.sprite.frames[f]).get(c.x + x, c.y + y)
            if (color === current) continue
            target ??= pl.sprite.frames[f].clone()
            target.set(c.x + x, c.y + y, color)
          }
        }
      }
      if (target && !inPlace) pl.sprite.frames[f] = target
    }
  }

  /** Fills in a copy, the fill kept inside it. */
  private fillInCopy(c: Copy, q: Point): boolean {
    const bmp = this.bmp!
    const area = this.copyRect(c)
    const region = extract(bmp, area)
    if (!floodFill(region, q.x - area.x, q.y - area.y, this.color)) return false
    blit(bmp, region, area.x, area.y, false)
    return true
  }

  /** One undo step for every image the drawing changed. */
  private commitLinked(s: LinkedStroke) {
    this.spread(s)
    const items: Change[] = []
    for (const { name, f, bmp: before } of s.before.values()) {
      const after = this.sprites.get(name)?.sprite.frames[f]
      if (after && !before.equals(after)) items.push({ kind: 'pixels', name, f, before, after: after.clone() })
    }
    if (!items.length) return
    this.history.push({ kind: 'group', items })
    for (const name of new Set(items.map((i) => (i as { name: string }).name))) this.onEdit(name)
    this.emit()
  }

  /** Clears every linked copy (Delete), as one undo step. */
  private clearCopies() {
    const link = this.link!
    const items: Change[] = []
    const cleared = new Map<string, Bitmap>()
    for (const c of link.copies) {
      if (!c.on) continue
      const pl = this.sprites.get(c.name)!
      const key = `${c.name}\n${c.f}`
      let after = cleared.get(key)
      if (!after) {
        after = pl.sprite.frames[c.f].clone()
        cleared.set(key, after)
        items.push({ kind: 'pixels', name: c.name, f: c.f, before: pl.sprite.frames[c.f], after })
      }
      clearRect(after, this.copyRect(c))
    }
    const changed = items.filter((i) => i.kind === 'pixels' && !i.before.equals(i.after))
    if (!changed.length) return
    for (const i of changed) if (i.kind === 'pixels') this.sprites.get(i.name)!.sprite.frames[i.f] = i.after.clone()
    this.history.push({ kind: 'group', items: changed })
    for (const name of new Set(changed.map((i) => (i as { name: string }).name))) this.onEdit(name)
    this.emit()
  }

  // -------------------------------------------------------------------------
  // Animation frames

  setFrameIndex(i: number) {
    const pl = this.placed
    if (!pl) return
    const f = Math.min(Math.max(0, i), pl.sprite.frames.length - 1)
    this.stop()
    if (f === pl.frame) return
    this.commitFloating()
    this.drag = null
    this.overlay = null
    this.selection = null
    pl.frame = f
    this.emit()
  }

  addFrame() {
    this.editFrames((s) => {
      const { width, height } = s.frames[s.frame]
      s.frames.splice(s.frame + 1, 0, new Bitmap(width, height))
      s.durations.splice(s.frame + 1, 0, s.durations[s.frame])
      // Every frame has every point: a new one takes them where they were, and the boxes.
      s.points.splice(s.frame + 1, 0, structuredClone(s.points[s.frame]))
      s.boxes.splice(s.frame + 1, 0, structuredClone(s.boxes[s.frame]))
      s.frame++
    })
  }

  duplicateFrame() {
    this.editFrames((s) => {
      s.frames.splice(s.frame + 1, 0, s.frames[s.frame].clone())
      s.durations.splice(s.frame + 1, 0, s.durations[s.frame])
      s.points.splice(s.frame + 1, 0, structuredClone(s.points[s.frame]))
      s.boxes.splice(s.frame + 1, 0, structuredClone(s.boxes[s.frame]))
      s.frame++
    })
  }

  deleteFrame() {
    if ((this.sprite?.frames.length ?? 0) < 2) return
    this.editFrames((s) => {
      s.frames.splice(s.frame, 1)
      s.durations.splice(s.frame, 1)
      s.points.splice(s.frame, 1)
      s.boxes.splice(s.frame, 1)
      s.frame = Math.min(s.frame, s.durations.length - 1)
    })
  }

  /** Moves the current frame one place earlier (-1) or later (+1). */
  moveFrame(delta: -1 | 1) {
    this.moveFrameTo(this.frame, this.frame + delta)
  }

  /** Moves a frame to another place in the list; it becomes the current frame. */
  moveFrameTo(from: number, to: number) {
    const n = this.sprite?.frames.length ?? 0
    if (from === to || from < 0 || to < 0 || from >= n || to >= n) return
    this.editFrames((s) => {
      s.frames.splice(to, 0, ...s.frames.splice(from, 1))
      s.durations.splice(to, 0, ...s.durations.splice(from, 1))
      s.points.splice(to, 0, ...s.points.splice(from, 1))
      s.boxes.splice(to, 0, ...s.boxes.splice(from, 1))
      s.frame = to
    })
  }

  /** Frames per second of the whole animation (every frame gets the same duration). */
  get fps(): number {
    return Math.round(1000 / (this.sprite?.meta.frames[0]?.duration ?? 100))
  }

  setFps(fps: number) {
    const pl = this.placed
    if (!pl || !Number.isFinite(fps)) return
    const duration = Math.round(1000 / Math.min(MAX_FPS, Math.max(MIN_FPS, Math.round(fps))))
    if (pl.sprite.meta.frames.every((f) => f.duration === duration)) return
    this.editFrames((s) => s.durations.fill(duration))
  }

  private frameState(pl: Placed): FrameState {
    return {
      frames: pl.sprite.frames.map((b) => b.clone()),
      durations: pl.sprite.meta.frames.map((f) => f.duration),
      points: this.pointsOf(pl.sprite),
      boxes: this.boxesOf(pl.sprite),
      frame: pl.frame,
    }
  }

  private restore(pl: Placed, s: FrameState) {
    const { sprite } = pl
    sprite.frames = s.frames.map((b) => b.clone())
    sprite.meta.frames = s.durations.map((duration) => ({ duration }))
    this.setPoints(sprite, s.points)
    this.setBoxes(sprite, s.boxes)
    sprite.meta.frameWidth = sprite.frames[0].width
    sprite.meta.frameHeight = sprite.frames[0].height
    pl.frame = Math.min(s.frame, s.durations.length - 1)
  }

  /** Changes the frame list of the active sprite, as one undo step. A tileset has one frame. */
  private editFrames(change: (state: FrameState) => void) {
    const pl = this.placed
    const name = this.active
    if (!pl || !name || isStillImage(pl.sprite)) return
    this.stop()
    this.commitFloating()
    this.drag = null
    this.overlay = null
    this.selection = null
    const before = this.frameState(pl)
    const after = this.frameState(pl)
    change(after)
    // Frames added, deleted or moved: the copies' frame numbers no longer say where they are.
    const same = after.frames.length === before.frames.length && after.frames.every((b, i) => b.equals(before.frames[i]))
    if (!same) this.unlinkIfIn(name)
    this.restore(pl, after)
    this.history.push({ kind: 'frames', name, before, after: this.frameState(pl) })
    this.onEdit(name)
    this.emit()
  }

  // --- Playback (the active sprite, on the board) ---

  play() {
    const pl = this.placed
    if (!pl || this.playing || pl.sprite.frames.length < 2) return
    this.commitFloating()
    this.selection = null
    this.playing = true
    this.playIndex = pl.frame
    this.tick()
    this.emit()
  }

  stop() {
    if (!this.playing) return
    clearTimeout(this.playTimer)
    this.playing = false
    this.emit()
  }

  private tick() {
    const pl = this.placed
    if (!pl) return this.stop()
    this.playTimer = setTimeout(() => {
      this.playIndex = (this.playIndex + 1) % pl.sprite.frames.length
      this.tick()
      this.emit()
    }, pl.sprite.meta.frames[this.playIndex]?.duration ?? 100)
  }

  // -------------------------------------------------------------------------
  // History and transforms

  undo() {
    if (this.drag) return
    this.stop()
    this.commitFloating()
    const c = this.history.undo()
    if (c) this.apply(c, true)
  }

  redo() {
    if (this.drag) return
    this.stop()
    this.commitFloating()
    const c = this.history.redo()
    if (c) this.apply(c, false)
  }

  private apply(c: Change, undo: boolean, single = true) {
    if (c.kind === 'group') {
      const items = undo ? [...c.items].reverse() : c.items
      for (const item of items) this.apply(item, undo, false)
      this.regroup()
      return this.emit()
    }
    if (c.kind === 'frame') {
      this.setGroup(c.group, undo ? c.before : c.after)
      this.onMoved()
      if (single) {
        this.regroup()
        this.onReveal(groupKey(c.group))
        this.emit()
      }
      return
    }
    if (c.kind === 'palette') {
      this.setPaletteState(undo ? c.before : c.after)
      if (single) this.emit()
      return
    }
    const pl = this.sprites.get(c.name)
    if (!pl) return
    if (c.kind === 'pixels') {
      this.setFrame(pl, c.f, (undo ? c.before : c.after).clone())
      this.onEdit(c.name)
    } else if (c.kind === 'origin') {
      storeOrigin(pl.sprite.meta, (undo ? c.before : c.after) ?? { x: 0, y: 0 })
      this.onEdit(c.name)
    } else if (c.kind === 'points') {
      this.setPoints(pl.sprite, undo ? c.before : c.after)
      this.onEdit(c.name)
    } else if (c.kind === 'tileBoxes') {
      const boxes = (undo ? c.before : c.after).map((b) => ({ ...b }))
      if (boxes.length) pl.sprite.meta.boxes = boxes
      else delete pl.sprite.meta.boxes
      this.onEdit(c.name)
    } else if (c.kind === 'tileLayers') {
      const cells = (undo ? c.before : c.after).map((b) => ({ ...b }))
      if (cells.length) pl.sprite.meta.layers = cells
      else delete pl.sprite.meta.layers
      this.onEdit(c.name)
    } else if (c.kind === 'tileAnimations') {
      const list = (undo ? c.before : c.after).map(copyAnimation)
      if (list.length) pl.sprite.meta.animations = list
      else delete pl.sprite.meta.animations
      if (this.animation !== null && !list.some((a) => a.name === this.animation)) this.animation = null
      this.onEdit(c.name)
    } else if (c.kind === 'spriteLayer') {
      const layer = undo ? c.before : c.after
      if (layer) pl.sprite.meta.layer = layer
      else delete pl.sprite.meta.layer
      this.onEdit(c.name)
    } else if (c.kind === 'placeable') {
      if (undo !== c.after) pl.sprite.meta.place = true
      else delete pl.sprite.meta.place
      this.onEdit(c.name)
    } else if (c.kind === 'characters') {
      this.setCharacters(pl.sprite, undo ? c.before : c.after)
      this.onEdit(c.name)
    } else if (c.kind === 'spriteBoxes') {
      this.setBoxes(pl.sprite, undo ? c.before : c.after)
      this.onEdit(c.name)
    } else if (c.kind === 'frames') {
      this.unlinkIfIn(c.name)
      this.restore(pl, undo ? c.before : c.after)
      this.onEdit(c.name)
    } else if (c.kind === 'sprite') {
      this.unlinkIfIn(c.name)
      this.setState(pl, undo ? c.before : c.after)
      this.onEdit(c.name)
    } else {
      const to = undo ? c.from : c.to
      pl.x = to.x
      pl.y = to.y
      this.onMoved()
    }
    if (single) {
      if (c.kind === 'place') this.regroup()
      // Show what was undone: make that sprite active, and visible.
      this.activate(c.name)
      if (c.kind === 'pixels') pl.frame = Math.min(c.f, pl.sprite.frames.length - 1)
      this.selection = null
      this.onReveal(c.name)
      this.emit()
    }
  }

  /** An image at a new size: the old one at (ox, oy), or for a font, each character
   * in its cell, now of the new size. */
  private resizedImage(name: string, b: Bitmap, w: number, h: number, ox: number, oy: number) {
    if (isFont(name)) {
      const own = this.charactersOf(name)
      return relayoutFont(b, Math.max(1, Math.floor(w / FONT_COLUMNS)), Math.max(1, Math.floor(h / fontRows(own))), own)
    }
    return resized(b, w, h, ox, oy)
  }

  /** The characters a font has after the ones they all have. */
  private charactersOf(name: string) {
    return this.sprites.get(name)?.sprite.meta.characters ?? ''
  }

  private setCharacters(sprite: Sprite, characters: string) {
    if (characters) sprite.meta.characters = characters
    else delete sprite.meta.characters
  }

  /**
   * Gives the active font a cell for each character of `text` it has none for, after the ones it
   * has, as one step of undo. Says why when it cannot, and null when it did.
   */
  addCharacters(text: string): string | null {
    const name = this.active
    const bmp = this.bmp
    if (!name || !bmp || !isFont(name)) return 'Pick a font first.'
    const own = this.charactersOf(name)
    const added = missingCharacters(text, own)
    if (!added) return 'The font has a cell for each of these characters already.'
    const cell = fontCell(bmp, own)
    const height = fontRows(own + added) * cell.height
    if (height > MAX_ART_SIZE) {
      const free = Math.floor(MAX_ART_SIZE / cell.height) * FONT_COLUMNS - fontCharacters(own).length
      return `${[...added].length} characters are missing, and the font has room for ${Math.max(0, free)} more: a font is ${MAX_ART_SIZE} pixels high at most.`
    }
    this.resize(bmp.width, height, 0, 0, own + added)
    return null
  }

  /** Resizes the active image; the old image goes at (ox, oy), and the sprite
   * moves on the board so the drawing stays where it was. `characters`: a font's own from now
   * on, for which it gets rows (its cells keep their size). */
  resize(w: number, h: number, ox: number, oy: number, characters?: string) {
    const bmp = this.bmp
    const pl = this.placed
    const name = this.active
    if (!bmp || !pl || !name) return
    this.commitFloating()
    this.selection = null
    this.unlinkIfIn(name)
    // Every frame gets the new size.
    const items: Change[] = []
    pl.sprite.frames.forEach((b, f) => {
      const before = b.clone()
      this.setFrame(pl, f, characters === undefined ? this.resizedImage(name, b, w, h, ox, oy) : resized(b, w, h, ox, oy))
      items.push({ kind: 'pixels', name, f, before, after: pl.sprite.frames[f].clone() })
    })
    if (characters !== undefined) {
      items.push({ kind: 'characters', name, before: this.charactersOf(name), after: characters })
      this.setCharacters(pl.sprite, characters)
    }
    // A tileset only changes at its bottom (startResize): the tile boxes, layers and
    // animation frames of the rows cut off go with them.
    const rows = Math.floor(h / this.tileSize)
    const tileBoxes = pl.sprite.meta.boxes
    if (tileBoxes) {
      const kept = tileBoxes.filter((b) => b.row < rows)
      if (kept.length !== tileBoxes.length) {
        if (kept.length) pl.sprite.meta.boxes = kept
        else delete pl.sprite.meta.boxes
        items.push({ kind: 'tileBoxes', name, before: tileBoxes, after: kept.map((b) => ({ ...b })) })
      }
    }
    const layered = pl.sprite.meta.layers
    if (layered) {
      const kept = layered.filter((c) => c.row < rows)
      if (kept.length !== layered.length) {
        if (kept.length) pl.sprite.meta.layers = kept
        else delete pl.sprite.meta.layers
        items.push({ kind: 'tileLayers', name, before: layered, after: kept.map((c) => ({ ...c })) })
      }
    }
    const animations = pl.sprite.meta.animations
    if (animations?.some((a) => a.frames.some((f) => f.row >= rows))) {
      pl.sprite.meta.animations = animations.map((a) => ({ ...a, frames: a.frames.filter((f) => f.row < rows) }))
      items.push({ kind: 'tileAnimations', name, before: animations, after: pl.sprite.meta.animations.map(copyAnimation) })
    }
    // A sprite's boxes stay with their pixels too, cut to the new frame (gone if outside it).
    const boxes = this.boxesOf(pl.sprite)
    if (boxes.some(Boolean)) {
      const cut = (b: SpriteBox): SpriteBox | null => {
        const l = Math.max(0, b.x + ox), t = Math.max(0, b.y + oy)
        const r = Math.min(w, b.x + ox + b.width), bt = Math.min(h, b.y + oy + b.height)
        return r > l && bt > t ? { tag: b.tag, x: l, y: t, width: r - l, height: bt - t } : null
      }
      this.setBoxes(pl.sprite, boxes.map((f) => f?.map(cut).filter((b): b is SpriteBox => b !== null)))
      const after = this.boxesOf(pl.sprite)
      if (JSON.stringify(after) !== JSON.stringify(boxes)) items.push({ kind: 'spriteBoxes', name, before: boxes, after })
    }
    // Points stay on their pixels too, as the origin does.
    const points = this.pointsOf(pl.sprite)
    if (points.some(Boolean) && (ox || oy)) {
      this.setPoints(pl.sprite, points.map((p) => p && Object.fromEntries(Object.entries(p).map(([n, q]) => [n, { x: q.x + ox, y: q.y + oy }]))))
      items.push({ kind: 'points', name, before: points, after: this.pointsOf(pl.sprite) })
    }
    const o = pl.sprite.meta.origin
    if (o && (ox || oy)) {
      pl.sprite.meta.origin = { x: o.x + ox, y: o.y + oy }
      items.push({ kind: 'origin', name, before: o, after: { ...pl.sprite.meta.origin } })
    }
    if (ox || oy) {
      const from = { x: pl.x, y: pl.y }
      pl.x -= ox
      pl.y -= oy
      items.push({ kind: 'place', name, from, to: { x: pl.x, y: pl.y } })
    }
    // A bigger sprite pushes aside the neighbours it now covers, and its group's frame holds it.
    const b = this.arrangement()
    tidy(b, name)
    items.push(...this.arrange(b))
    if (items.length > 1) this.onMoved()
    this.history.push({ kind: 'group', items })
    this.onEdit(name)
    this.emit()
  }

  /**
   * Changes the palette, and replaces colors in every sprite, tileset and font (`recolor`: each
   * color to its new one), as one undo step: undo brings back both, as they were together. The
   * sprites changed, by name.
   */
  changePalette(after: PaletteState, recolor: ReadonlyMap<Color, Color> = new Map()): string[] {
    this.commitFloating()
    const before: PaletteState = { colors: this.palette, shadows: this.shadows, rows: this.paletteRows }
    const items: Change[] = [{ kind: 'palette', before, after: { colors: [...after.colors], shadows: { ...after.shadows }, rows: after.rows } }]
    const changed: string[] = []
    if (recolor.size) {
      for (const [name, pl] of this.sprites) {
        let any = false
        pl.sprite.frames.forEach((b, f) => {
          const next = b.clone()
          if (!replaceColors(next, recolor)) return
          items.push({ kind: 'pixels', name, f, before: b, after: next.clone() })
          pl.sprite.frames[f] = next
          any = true
        })
        if (any) changed.push(name)
      }
      const to = recolor.get(this.color)
      if (to !== undefined) this.color = to
    }
    this.history.push({ kind: 'group', items })
    this.setPaletteState(after)
    for (const name of changed) this.onEdit(name)
    this.emit()
    return changed
  }

  /** Does any pixel of the sprites, tilesets or fonts have this color? */
  uses(color: Color): boolean {
    for (const pl of this.sprites.values()) for (const b of pl.sprite.frames) if (b.data.includes(color)) return true
    return false
  }

  /** How many pixels of each color the sprites, tilesets and fonts hold, every frame counted. */
  colorUsage(): Map<Color, number> {
    const usage = new Map<Color, number>()
    for (const pl of this.sprites.values()) {
      for (const b of pl.sprite.frames) for (const c of b.data) usage.set(c, (usage.get(c) ?? 0) + 1)
    }
    return usage
  }

  /** Every color of the sprites, tilesets and fonts, each once, from the darkest to the lightest,
   * the see-through ones after the opaque: the palette sampled from the art. */
  imageColors(): string[] {
    const colors = new Set(this.colorUsage().keys())
    // A selection being moved is out of its image until it is put down.
    for (const c of this.floating?.bmp.data ?? []) colors.add(c)
    colors.delete(TRANSPARENT)
    return [...colors]
      .map((c) => {
        const hex = colorToHex(c)
        return { hex, seeThrough: c >>> 24 < 255 ? 1 : 0, light: oklab(parseInt(hex.slice(1, 7), 16))[0] }
      })
      .sort((a, b) => a.seeThrough - b.seeThrough || a.light - b.light || a.hex.localeCompare(b.hex))
      .map((c) => c.hex)
  }

  private setPaletteState(p: PaletteState) {
    // The rows are board.json's.
    if (p.rows !== this.paletteRows) {
      this.paletteRows = p.rows
      this.onMoved()
    }
    this.palette = [...p.colors]
    this.shadows = { ...p.shadows }
    this.onPalette({ colors: [...p.colors], shadows: { ...p.shadows }, rows: p.rows })
  }
}

/** A copy of a sprite's frames and meta. */
function spriteState(s: SpriteState): SpriteState {
  return { frames: s.frames.map((b) => b.clone()), meta: structuredClone(s.meta) }
}

function sameState(a: SpriteState, b: SpriteState) {
  return JSON.stringify(a.meta) === JSON.stringify(b.meta) &&
    a.frames.length === b.frames.length &&
    a.frames.every((f, i) => {
      const o = b.frames[i]
      return f.width === o.width && f.height === o.height && f.data.every((v, j) => v === o.data[j])
    })
}

function renameChange(c: Change, rename: (name: string) => string | null): Change | null {
  return eachChange(c, (c) => {
    if (c.kind === 'palette' || c.kind === 'frame') return c
    const name = rename(c.name)
    return name === null ? null : { ...c, name }
  })
}

/** A change rewritten, each of a group's items through `fn`; null drops one (a group left empty too). */
function eachChange(c: Change, fn: (c: Exclude<Change, { kind: 'group' }>) => Change | null): Change | null {
  if (c.kind !== 'group') return fn(c)
  const items = c.items.map((i) => eachChange(i, fn)).filter((i): i is Change => i !== null)
  return items.length ? { kind: 'group', items } : null
}

/** What a change takes in memory, for History: its copies of pixels, and about 100 bytes
 * for the rest of it (a few numbers, a name), or for each box of a tileset. */
function changeBytes(c: Change): number {
  const pixels = (frames: Bitmap[]) => frames.reduce((sum, b) => sum + b.data.byteLength, 0)
  switch (c.kind) {
    case 'group':
      return c.items.reduce((sum, item) => sum + changeBytes(item), 0)
    case 'pixels':
      return 100 + c.before.data.byteLength + c.after.data.byteLength
    case 'frames':
    case 'sprite':
      return 100 + pixels(c.before.frames) + pixels(c.after.frames)
    case 'tileAnimations':
      return 100 * (1 + c.before.length + c.after.length) + 20 * [...c.before, ...c.after].reduce((n, a) => n + a.frames.length, 0)
    case 'tileBoxes':
    case 'tileLayers':
      return 100 * (1 + c.before.length + c.after.length)
    default:
      return 100
  }
}

/** An animation's copy, sharing nothing with it. */
function copyAnimation(a: TileAnimation): TileAnimation {
  return { name: a.name, frames: a.frames.map((f) => ({ ...f })), fps: a.fps }
}

/** Is a pixel in a box? */
function inBox(b: { x: number; y: number; width: number; height: number }, x: number, y: number) {
  return x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height
}
