// Editor state and tool behavior, with no knowledge of the DOM.
//
// Every sprite of the game sits on one board. Pointer coordinates are board
// coordinates, in sprite pixels; a press acts on the sprite under it, which
// becomes the active one. Undo covers the whole board.

import { Model } from './model'
import {
  Bitmap,
  blit,
  clearRect,
  clipRect,
  constrainLine,
  drawRect,
  extract,
  flipH,
  flipV,
  floodFill,
  rotateCW,
  linePoints,
  rectContains,
  rectFromCorners,
  replaceColor,
  resized,
  type Point,
  type Rect,
} from './bitmap'
import type { BoardFile, Placements } from './board'
import { Layout, overlaps, resizeRect, resolveOverlaps, type Corner } from './layout'
import { SHADE, TRANSPARENT, colorToHex, hexToColor, isShade, type Color } from './color'
import { History } from './history'
import { MAX_SIZE, boxTags, isFont, isPointName, isStill, isTileset, pointNames, sortBoxes, sortTileBoxes, type FramePoints, type Sprite, type SpriteBox, type SpriteMeta, type TileBox, type TileCell } from './sprite'
import { FONT_COLUMNS, FONT_ROWS } from '../../runtime/fonts'
import { DEFAULT_TAG, TAG_SLOTS, isTagName } from '../../runtime/tags'
import { relayoutFont } from './font'
import { findCopies, whyNotLinkable } from './copies'

export const MIN_FPS = 2
export const MAX_FPS = 24

export type ToolId = 'pencil' | 'eraser' | 'fill' | 'picker' | 'line' | 'rect' | 'rectFill' | 'select' | 'move' | 'origin' | 'box' | 'above' | 'point'

export type { Corner }

export interface PointerInput extends Point {
  shift: boolean
  alt: boolean
}

/** A sprite and its position on the board. */
export interface Placed {
  sprite: Sprite
  x: number
  y: number
  /** Animation frame being edited. */
  frame: number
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

/** One undoable change. Pixel changes are for frame f of a sprite. */
type Change =
  | { kind: 'pixels'; name: string; f: number; before: Bitmap; after: Bitmap }
  | { kind: 'place'; name: string; from: Point; to: Point }
  | { kind: 'frames'; name: string; before: FrameState; after: FrameState }
  | { kind: 'origin'; name: string; before: Point | null; after: Point | null }
  | { kind: 'points'; name: string; before: (FramePoints | undefined)[]; after: (FramePoints | undefined)[] }
  | { kind: 'tileBoxes'; name: string; before: TileBox[]; after: TileBox[] }
  | { kind: 'above'; name: string; before: TileCell[]; after: TileCell[] }
  | { kind: 'spriteBoxes'; name: string; before: (SpriteBox[] | undefined)[]; after: (SpriteBox[] | undefined)[] }
  | { kind: 'placeable'; name: string; after: boolean }
  | { kind: 'sprite'; name: string; before: SpriteState; after: SpriteState }
  | { kind: 'group'; items: Change[] }

// Drag points are local to the active sprite, except 'place' (board).
type Drag =
  | { kind: 'paint'; before: Bitmap; last: Point }
  | { kind: 'shape'; start: Point }
  | { kind: 'select'; start: Point; moved: boolean }
  | { kind: 'float'; start: Point; origin: Point }
  | { kind: 'pick' }
  | { kind: 'origin'; before: Point | null }
  /** The Point tool: moves `point` on the frame shown, or on every frame when it is new. */
  | { kind: 'point'; before: (FramePoints | undefined)[]; point: string; every: boolean }
  | { kind: 'box'; before: TileBox[]; column: number; row: number; tag: number; start: Point; moved: boolean }
  /** The Above tool: every tile it goes over becomes `above`, as the first one did. */
  | { kind: 'above'; before: TileCell[]; above: boolean }
  /** The Box tool on a sprite: the box of `tag` on the frame shown, or on every frame when the sprite has none of that tag. */
  | { kind: 'spriteBox'; before: (SpriteBox[] | undefined)[]; tag: number; every: boolean; start: Point; moved: boolean }
  | { kind: 'place'; name: string; start: Point; origin: Point }
  | { kind: 'resize'; name: string; corner: Corner; start: Point; origin: Rect; frames: Bitmap[]; rect: Rect }

export class Editor extends Model {
  readonly sprites = new Map<string, Placed>()
  active: string | null = null
  tool: ToolId = 'pencil'
  color: Color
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
  /** The active sprite is playing its animation on the board. */
  playing = false
  playIndex = 0

  /** A sprite's pixels changed (to save it). */
  onEdit: (name: string) => void = () => {}
  /** The game's tags were named (to save game.json). */
  onTags: (tags: string[]) => void = () => {}
  /** A sprite moved, or the board color changed (to save board.json). */
  onMoved: () => void = () => {}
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

  rectOf(name: string): Rect | null {
    const pl = this.sprites.get(name)
    if (!pl) return null
    const b = pl.sprite.frames[0]
    return { x: pl.x, y: pl.y, w: b.width, h: b.height }
  }

  bounds(): Rect | null {
    return this.layout.bounds()
  }

  /** Names in drawing order: alphabetical, active sprite last (on top). */
  drawOrder(): string[] {
    return this.layout.drawOrder(this.active)
  }

  /** Sprite under a board point (the topmost one). */
  hitTest(p: Point): string | null {
    return this.layout.hitTest(p, this.active)
  }

  /** Corner being dragged to resize a sprite, if any. */
  get resizeCorner(): Corner | null {
    return this.drag?.kind === 'resize' ? this.drag.corner : null
  }

  /** True while a sprite being moved sits on another one (it will be pushed aside). */
  get placeBlocked(): boolean {
    const d = this.drag
    return d?.kind === 'place' && this.layout.blocked(d.name)
  }

  /** Separates sprites that overlap (board.json edited by hand, older boards).
   * Not undoable. Returns true if anything moved. */
  untangle(): boolean {
    const names = [...this.sprites.keys()].sort()
    const moved = resolveOverlaps([], names.map((name) => ({ name, rect: this.rectOf(name)! })))
    for (const [name, p] of moved) this.sprites.get(name)!.x = p.x, this.sprites.get(name)!.y = p.y
    if (moved.size) this.emit()
    return moved.size > 0
  }

  /** Puts the sprites where board.json says, now that it changed on disk (not undoable,
   * like `untangle`). The places of sprites the board does not show are kept. */
  placeAll(placements: Placements) {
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
    return { placements, background: this.background, paletteRows: this.paletteRows }
  }

  placements(): Placements {
    return new Map([...this.sprites].map(([name, pl]) => [name, { x: pl.x, y: pl.y }]))
  }

  addSprite(sprite: Sprite, x: number, y: number) {
    this.sprites.set(sprite.name, { sprite, x, y, frame: 0 })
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
    if (tool === 'above') return name !== null && isTileset(name)
    return true
  }

  /** Why a tool cannot work on the image being edited (see `toolApplies`). */
  whyNot(tool: ToolId): string {
    if (tool === 'origin') return 'The origin is for sprites: a tileset or a font has none'
    if (tool === 'point') return this.point ? 'Points are for sprites: a tileset or a font has none' : "Pick a point in the sprite's card, or add one"
    if (tool === 'above') return "Above is a tileset's: its tiles drawn over the actors. Pick a tileset"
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
    this.emit()
  }

  /** Each color of the palette's shadow (see runtime/shade.ts): what the board shows shade in. */
  shadows: Record<string, string> = {}

  setPalette(palette: string[], shadows: Record<string, string>) {
    this.palette = palette
    this.shadows = shadows
    this.emit()
  }

  /** Colors that can be drawn with: the palette's, and the shade ink. */
  private inPalette(c: Color) {
    if (c === SHADE) return true
    const hex = colorToHex(c)
    return this.palette.some((p) => p === hex)
  }

  // -------------------------------------------------------------------------
  // Pointer (board coordinates)

  down(p: PointerInput) {
    if (this.drag) return
    if (this.tool === 'move') {
      const name = this.hitTest(p)
      if (name) this.grab(name, p)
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
      case 'eraser':
        this.drag = { kind: 'paint', before: bmp.clone(), last: q }
        this.plot(q)
        break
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
        const before = this.origin
        if (before && before.x === q.x && before.y === q.y) {
          this.setOrigin(null, before)
        } else {
          this.drag = { kind: 'origin', before }
          this.setOriginRaw(q)
        }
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
      case 'above': {
        if (!this.toolApplies('above')) {
          this.onMessage(this.whyNot('above'))
          break
        }
        // A click turns the tile over the actors, or back under them; a drag does the same
        // to every tile it goes over (a door frame is a few tiles).
        const before = this.aboveTiles
        const ts = this.tileSize
        const above = !before.some((c) => c.column === Math.floor(q.x / ts) && c.row === Math.floor(q.y / ts))
        this.drag = { kind: 'above', before, above }
        this.setTileAbove(q, above)
        break
      }
      case 'picker':
        this.drag = { kind: 'pick' }
        this.pick(q)
        break
      case 'line':
      case 'rect':
      case 'rectFill':
        this.drag = { kind: 'shape', start: q }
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
    if (this.drag || !this.sprites.has(name)) return
    this.activate(name)
    const pl = this.sprites.get(name)!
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

  /** New footprint while dragging a corner: at least 1×1 (a tile, for a tileset; a cell,
   * for a font), at most MAX_SIZE, and stopped by the other sprites (they may touch). A
   * tileset keeps its width (TILESET_COLUMNS tiles): only its rows change. A font keeps its
   * grid of characters: its cells change, a pixel at a time. */
  private resizeRect(d: Extract<Drag, { kind: 'resize' }>, p: Point): Rect {
    if (isFont(d.name)) {
      const step = { w: FONT_COLUMNS, h: FONT_ROWS }
      const max = { w: Math.floor(MAX_SIZE / FONT_COLUMNS) * FONT_COLUMNS, h: Math.floor(MAX_SIZE / FONT_ROWS) * FONT_ROWS }
      return resizeRect(d.origin, d.corner, p.x - d.start.x, p.y - d.start.y, this.layout.others(d.name), { step, min: step, max })
    }
    // A tileset is whole tiles: its edges move a tile at a time.
    const tileset = isTileset(d.name)
    const step = tileset ? this.tileSize : 1
    const most = Math.floor(MAX_SIZE / step) * step
    return resizeRect(d.origin, d.corner, p.x - d.start.x, p.y - d.start.y, this.layout.others(d.name), {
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
      case 'above':
        this.setTileAbove(q, d.above)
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
      // Sprites never overlap (they may touch): closest free spot.
      if (pl) Object.assign(pl, this.layout.settle(d.name))
      if (pl && (pl.x !== d.origin.x || pl.y !== d.origin.y)) {
        this.history.push({ kind: 'place', name: d.name, from: d.origin, to: { x: pl.x, y: pl.y } })
        this.onMoved()
      }
      return this.emit()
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
        const after = this.origin
        if (after && (!d.before || d.before.x !== after.x || d.before.y !== after.y)) this.setOrigin(after, d.before)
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
      case 'above':
        if (JSON.stringify(this.aboveTiles) !== JSON.stringify(d.before)) {
          this.history.push({ kind: 'above', name: this.active!, before: d.before, after: this.aboveTiles })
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

  private plot(p: Point, from?: Point) {
    const bmp = this.bmp!
    const c = this.tool === 'eraser' ? TRANSPARENT : this.color
    const s = this.linked
    const area = s && this.copyRect(s.source)
    for (const q of from ? linePoints(from.x, from.y, p.x, p.y) : [p]) {
      if (!area || rectContains(area, q)) bmp.set(q.x, q.y, c)
    }
    if (s) this.spread(s)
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
    if (isShade(c)) c = SHADE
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

  /** Origin of the active sprite (local pixel), or null. */
  get origin(): Point | null {
    return this.sprite?.meta.origin ?? null
  }

  /** Moves the origin to a pixel of the active image, with no history. */
  private setOriginRaw(p: Point | null) {
    const sprite = this.sprite
    if (!sprite) return
    if (p) {
      const bmp = this.bmp!
      sprite.meta.origin = { x: Math.max(0, Math.min(bmp.width - 1, p.x)), y: Math.max(0, Math.min(bmp.height - 1, p.y)) }
    } else delete sprite.meta.origin
  }

  /** Sets (or clears, with null) the origin as one undo step. */
  private setOrigin(after: Point | null, before: Point | null) {
    const name = this.active
    if (!name) return
    this.setOriginRaw(after)
    this.history.push({ kind: 'origin', name, before, after: this.origin })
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

  /** The tiles of the active tileset drawn over the actors (empty for a sprite). The list is
   * never changed in place: a new one replaces it. */
  get aboveTiles(): TileCell[] {
    return this.sprite?.meta.above ?? []
  }

  /** Makes the tile under a pixel of the active tileset drawn above the actors, or not, with
   * no history. Nothing outside the tileset. */
  private setTileAbove(q: Point, above: boolean) {
    const sprite = this.sprite
    const bmp = this.bmp
    if (!sprite || !bmp || q.x < 0 || q.y < 0 || q.x >= bmp.width || q.y >= bmp.height) return
    const ts = this.tileSize
    const column = Math.floor(q.x / ts)
    const row = Math.floor(q.y / ts)
    const list = this.aboveTiles
    const has = list.some((c) => c.column === column && c.row === row)
    if (has === above) return
    const all = above ? sortTileBoxes([...list, { column, row }]) : list.filter((c) => c.column !== column || c.row !== row)
    if (all.length) sprite.meta.above = all
    else delete sprite.meta.above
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

  private pick(p: Point) {
    let c = this.bmp!.get(p.x, p.y)
    if (isShade(c)) c = SHADE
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
        // Square
        const s = Math.max(Math.abs(p.x - d.start.x), Math.abs(p.y - d.start.y))
        end = { x: d.start.x + Math.sign(p.x - d.start.x || 1) * s, y: d.start.y + Math.sign(p.y - d.start.y || 1) * s }
      }
      drawRect(overlay, rectFromCorners(d.start, end), this.color, this.tool === 'rectFill')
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
    if (!['pencil', 'eraser', 'fill', 'line', 'rect', 'rectFill'].includes(this.tool)) return false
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
    if (!pl || !name || isStill(name)) return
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
      return this.emit()
    }
    const pl = this.sprites.get(c.name)
    if (!pl) return
    if (c.kind === 'pixels') {
      this.setFrame(pl, c.f, (undo ? c.before : c.after).clone())
      this.onEdit(c.name)
    } else if (c.kind === 'origin') {
      const o = undo ? c.before : c.after
      if (o) pl.sprite.meta.origin = { ...o }
      else delete pl.sprite.meta.origin
      this.onEdit(c.name)
    } else if (c.kind === 'points') {
      this.setPoints(pl.sprite, undo ? c.before : c.after)
      this.onEdit(c.name)
    } else if (c.kind === 'tileBoxes') {
      const boxes = (undo ? c.before : c.after).map((b) => ({ ...b }))
      if (boxes.length) pl.sprite.meta.boxes = boxes
      else delete pl.sprite.meta.boxes
      this.onEdit(c.name)
    } else if (c.kind === 'above') {
      const cells = (undo ? c.before : c.after).map((b) => ({ ...b }))
      if (cells.length) pl.sprite.meta.above = cells
      else delete pl.sprite.meta.above
      this.onEdit(c.name)
    } else if (c.kind === 'placeable') {
      if (undo !== c.after) pl.sprite.meta.place = true
      else delete pl.sprite.meta.place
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
    if (isFont(name)) return relayoutFont(b, Math.max(1, Math.floor(w / FONT_COLUMNS)), Math.max(1, Math.floor(h / FONT_ROWS)))
    return resized(b, w, h, ox, oy)
  }

  /** Resizes the active image; the old image goes at (ox, oy), and the sprite
   * moves on the board so the drawing stays where it was. */
  resize(w: number, h: number, ox: number, oy: number) {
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
      this.setFrame(pl, f, this.resizedImage(name, b, w, h, ox, oy))
      items.push({ kind: 'pixels', name, f, before, after: pl.sprite.frames[f].clone() })
    })
    // A tileset's tile boxes and tiles above stay with their pixels; those cut off go with them.
    const shift = Math.round(oy / this.tileSize)
    const rows = Math.floor(h / this.tileSize)
    const tileBoxes = pl.sprite.meta.boxes
    if (tileBoxes) {
      const moved = tileBoxes.map((b) => ({ ...b, row: b.row + shift })).filter((b) => b.row >= 0 && b.row < rows)
      if (JSON.stringify(moved) !== JSON.stringify(tileBoxes)) {
        if (moved.length) pl.sprite.meta.boxes = moved
        else delete pl.sprite.meta.boxes
        items.push({ kind: 'tileBoxes', name, before: tileBoxes, after: moved.map((b) => ({ ...b })) })
      }
    }
    const above = pl.sprite.meta.above
    if (above) {
      const moved = above.map((c) => ({ ...c, row: c.row + shift })).filter((c) => c.row >= 0 && c.row < rows)
      if (JSON.stringify(moved) !== JSON.stringify(above)) {
        if (moved.length) pl.sprite.meta.above = moved
        else delete pl.sprite.meta.above
        items.push({ kind: 'above', name, before: above, after: moved.map((c) => ({ ...c })) })
      }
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
    // A bigger sprite pushes aside the neighbours it now covers.
    const mine = this.rectOf(name)!
    const others = [...this.sprites.keys()].filter((n) => n !== name).sort()
    const covered = others.filter((n) => overlaps(mine, this.rectOf(n)!))
    const pushed = resolveOverlaps(
      [mine, ...others.filter((n) => !covered.includes(n)).map((n) => this.rectOf(n)!)],
      covered.map((n) => ({ name: n, rect: this.rectOf(n)! })),
    )
    for (const [n, p] of pushed) {
      const other = this.sprites.get(n)!
      const from = { x: other.x, y: other.y }
      Object.assign(other, p)
      items.push({ kind: 'place', name: n, from, to: { x: other.x, y: other.y } })
    }
    if (items.length > 1) this.onMoved()
    this.history.push({ kind: 'group', items })
    this.onEdit(name)
    this.emit()
  }

  /** Replaces a color in every sprite, as a single undo step. Returns the sprites changed. */
  replaceColorEverywhere(from: Color, to: Color): string[] {
    this.commitFloating()
    const items: Change[] = []
    const changed: string[] = []
    for (const [name, pl] of this.sprites) {
      let any = false
      pl.sprite.frames.forEach((b, f) => {
        const after = b.clone()
        if (!replaceColor(after, from, to)) return
        items.push({ kind: 'pixels', name, f, before: b, after: after.clone() })
        pl.sprite.frames[f] = after
        any = true
      })
      if (any) changed.push(name)
    }
    if (items.length) this.history.push({ kind: 'group', items })
    for (const name of changed) this.onEdit(name)
    this.emit()
    return changed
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
  if (c.kind === 'group') {
    const items = c.items.map((i) => renameChange(i, rename)).filter((i): i is Change => i !== null)
    return items.length ? { kind: 'group', items } : null
  }
  const name = rename(c.name)
  return name === null ? null : { ...c, name }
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
    case 'tileBoxes':
    case 'above':
      return 100 * (1 + c.before.length + c.after.length)
    default:
      return 100
  }
}

/** Is a pixel in a box? */
function inBox(b: { x: number; y: number; width: number; height: number }, x: number, y: number) {
  return x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height
}
