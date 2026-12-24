// Draws the board in the canvas: every sprite at the same scale, with its
// outline and name, plus zoom, panning, grid and selection.
// Zoom is a whole number of screen pixels per sprite pixel, so every pixel
// stays crisp. Pixels are drawn as saved, and transparent and see-through ones show the faint
// checkerboard, always: a see-through pixel never passes for one painted in the color it shows.

import { TRANSPARENT, colorToCss, hexToColor, type Color } from '../color'
import { Bitmap, blit, type Point } from '../bitmap'
import type { Editor } from './editor'
import { groupKey } from '../grouping'
import { toImageData } from '../png'
import { AUTOTILE_SIZE, pieceMask, type AutotileFormat } from '../../../runtime/autotiles'
import { isFont, isStill, isTileset, originOf, tileLayerName } from '../sprite'
import { tagColor, tagFill } from '../tagcolors'
import { FONT_COLUMNS, Font, fontCharacters, measureGlyphs } from '../../../runtime/fonts'
import { fontCell } from '../font'

/** Written under the font being edited, with its own pixels: what it looks like as text. */
const SPECIMEN = 'The quick brown fox jumps over the lazy dog. 0123456789 Élève, garçon, où ? « Déjà ! »'
import { Viewport, isLight, markLayer } from '../viewport'

export { MAX_ZOOM, MIN_ZOOM } from '../viewport'

/** Lines and text that stay visible on the board color. */
const ON_DARK = { outline: 'rgba(255, 255, 255, 0.08)', active: 'rgba(255, 255, 255, 0.24)', grid: 'rgba(255, 255, 255, 0.07)', check: 'rgba(255, 255, 255, 0.05)', cursor: '#ffffff', handle: 'rgba(255, 255, 255, 0.35)', font: '#ffffff', guide: 'rgba(255, 255, 255, 0.16)', group: 'rgba(255, 255, 255, 0.05)', name: 'rgba(255, 255, 255, 0.6)' }
const ON_LIGHT = { outline: 'rgba(0, 0, 0, 0.1)', active: 'rgba(0, 0, 0, 0.3)', grid: 'rgba(0, 0, 0, 0.09)', check: 'rgba(0, 0, 0, 0.06)', cursor: '#000000', handle: 'rgba(0, 0, 0, 0.35)', font: '#000000', guide: 'rgba(0, 0, 0, 0.18)', group: 'rgba(0, 0, 0, 0.05)', name: 'rgba(0, 0, 0, 0.6)' }

const DANGER = '#e0566b'
/** The origin's handle: the editor's accent. */
const ACCENT = '#41a6f6'
/** A point's handle: grey, so a point never passes for the origin. */
const POINT = '#8b8f99'
/** How much the frame before shows through, with onion skin: enough to follow a shape,
 * faint enough never to pass for pixels of the frame drawn. */
const ONION_ALPHA = 0.3

export class View extends Viewport {
  showGrid = false
  /** Onion skin: the frame before shows, faint, under the frame being drawn. */
  onion = false
  private checkerPattern: { tint: string; size: number; pattern: CanvasPattern } | null = null
  /** The hatching of each tag's boxes, by slot. */
  private hatchPatterns = new Map<number, { size: number; pattern: CanvasPattern }>()

  /** One canvas per sprite redrawn every frame. Never shared: Safari may
   * draw a canvas lazily, showing whatever it contains at the end. */
  private live = new Map<string, HTMLCanvasElement>()
  /** Pixels of sprites that are not being edited, ready to draw. */
  private cache = new WeakMap<Bitmap, HTMLCanvasElement>()
  /** Where each sprite not being edited has see-through pixels, in its pixels (null: none). */
  private seeThroughAreas = new WeakMap<Bitmap, Path2D | null>()
  /** Where each group's name is written, in canvas pixels, as last drawn. */
  private names: { group: string; x: number; y: number; w: number; h: number }[] = []
  /** A font's image in the board's ink color, by its image (and that color). */
  private fontInk = new WeakMap<Bitmap, { color: string; bmp: Bitmap }>()

  constructor(
    canvas: HTMLCanvasElement,
    private readonly editor: Editor,
  ) {
    super(canvas, editor)
  }

  /** Forgets cached sprite images (after changing pixels in place). */
  invalidate() {
    this.cache = new WeakMap()
    this.seeThroughAreas = new WeakMap()
    this.fontInk = new WeakMap()
    this.requestRender()
  }

  /** Board color as shown: the game's, else the editor's default. */
  get boardColor(): string {
    return this.editor.background ?? (getComputedStyle(this.canvas).getPropertyValue('--stage-bg').trim() || '#202028')
  }

  /** Fills a rectangle with the checkerboard (fixed-size squares anchored to the board origin). */
  private fillChecker(x: number, y: number, w: number, h: number, tint: string) {
    const { ctx } = this
    const size = Math.round(8 * this.dpr)
    if (this.checkerPattern?.tint !== tint || this.checkerPattern.size !== size) {
      const tile = document.createElement('canvas')
      tile.width = tile.height = size * 2
      const t = tile.getContext('2d')!
      t.fillStyle = tint
      t.fillRect(size, 0, size, size)
      t.fillRect(0, size, size, size)
      this.checkerPattern = { tint, size, pattern: ctx.createPattern(tile, 'repeat')! }
    }
    const { pattern } = this.checkerPattern
    pattern.setTransform(new DOMMatrix().translate(this.ox, this.oy))
    ctx.fillStyle = pattern
    ctx.fillRect(x, y, w, h)
  }

  // --- Rendering --------------------------------------------------------------

  protected render() {
    const { ctx, canvas, editor } = this
    const dpr = this.dpr
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const bg = this.boardColor
    const ink = isLight(bg) ? ON_LIGHT : ON_DARK
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    this.fillChecker(0, 0, canvas.width, canvas.height, ink.check)

    const z = this.zoom
    const tool = editor.tool
    const hv = editor.hover
    const under = hv ? editor.hitTest(hv) : null
    // Pencil and eraser: the pixels under the pointer show what a press does to them
    // (the whole brush, mirrored with symmetry), on the image being drawn only.
    const preview = editor.brushPreview()
    const previewOn = preview.length ? editor.active : null
    canvas.classList.toggle('tool-move', tool === 'move')
    canvas.classList.toggle('tool-draw', tool !== 'move')
    canvas.classList.toggle('on-active', under !== null && under === editor.active)
    const corner = tool === 'move' ? (editor.resizeCorner ?? this.hoverHandle?.corner ?? null) : null
    canvas.classList.toggle('resize-nwse', corner === 'nw' || corner === 'se')
    canvas.classList.toggle('resize-nesw', corner === 'ne' || corner === 'sw')

    const lw = Math.max(1, Math.round(dpr))

    // Sprites on screen, with their rectangles in canvas pixels
    const visible = editor.drawOrder().flatMap((name) => {
      const pl = editor.sprites.get(name)!
      const bmp = editor.shownFrame(name)
      const x = this.ox + pl.x * z
      const y = this.oy + pl.y * z
      const w = bmp.width * z
      const h = bmp.height * z
      if (x > canvas.width || y > canvas.height || x + w < 0 || y + h < 0) return []
      return [{ name, pl, bmp, x, y, w, h }]
    })

    this.drawGroups(ink, lw)

    for (const name of this.live.keys()) if (!editor.sprites.has(name)) this.live.delete(name)
    const blocked = editor.placeBlocked
    for (const { name, pl, bmp, x, y, w, h } of visible) {
      const isActive = name === editor.active

      // Pixels, with the selection, shape and pixel previews. The board
      // color goes under them so transparent pixels hide names underneath.
      ctx.fillStyle = bg
      ctx.fillRect(x, y, w, h)
      this.fillChecker(x, y, w, h, ink.check)
      // Onion skin: the frame before, faint, under the one being drawn (the last frame under
      // the first: animations loop). Under it, not over: where the frame is drawn, it is seen
      // as it is; where it is empty, what moved shows.
      const frames = pl.sprite.frames
      if (isActive && this.onion && frames.length > 1 && !editor.playing && !isFont(name)) {
        const f = editor.shownIndex(name)
        ctx.globalAlpha = ONION_ALPHA
        this.drawBitmap(frames[(f + frames.length - 1) % frames.length], x, y, z, null)
        ctx.globalAlpha = 1
      }
      let img = bmp
      if ((isActive && (editor.floating || editor.overlay)) || name === previewOn) {
        img = bmp.clone()
        if (isActive && editor.floating) blit(img, editor.floating.bmp, editor.floating.x, editor.floating.y)
        if (isActive && editor.overlay) blit(img, editor.overlay, 0, 0)
        if (name === previewOn) for (const p of preview) img.set(p.x, p.y, p.color)
      }
      // A font is ink only (the game chooses its color): shown in the board's ink.
      // The font being edited changes in place: its ink is made again every frame, as its
      // pixels are drawn (see drawBitmap).
      if (isFont(name)) img = this.inked(img, ink.font, isActive || img !== bmp)
      this.drawBitmap(img, x, y, z, isActive || img !== bmp ? name : null)
      this.checkerSeeThrough(img, x, y, z, isActive || img !== bmp, ink.check)
      if (isActive) {
        this.cache.delete(bmp)
        this.seeThroughAreas.delete(bmp)
      }

      // Grid
      if (this.showGrid && z >= 6 * dpr) {
        ctx.fillStyle = ink.grid
        for (let i = 1; i < bmp.width; i++) ctx.fillRect(x + i * z, y, 1, h)
        for (let i = 1; i < bmp.height; i++) ctx.fillRect(x, y + i * z, w, 1)
      }

      // A tileset's tiles, always shown: they are what maps are made of.
      if (isTileset(name)) {
        const t = editor.tileSize * z
        ctx.fillStyle = ink.active
        if (t >= 4 * dpr) {
          for (let i = t; i < w; i += t) ctx.fillRect(Math.round(x + i), y, lw, h)
          for (let i = t; i < h; i += t) ctx.fillRect(x, Math.round(y + i), w, lw)
        }
      }

      // An autotile's template, faint over its art: in each piece, the corners it fills (Dual
      // grid) or the sides it joins (Lines), as the common templates lay them out.
      const format = isTileset(name) ? pl.sprite.meta.format : undefined
      if (format) this.drawTemplate(format, x, y, editor.tileSize * z)

      // A font's cells, always shown, with the character each is for when it is empty.
      if (isFont(name)) this.drawFontCells(img, pl.sprite.meta.characters, x, y, z, ink, isActive)

      // Outline, just outside the pixels; red while dropped on another sprite
      ctx.strokeStyle = isActive ? (blocked ? DANGER : ink.active) : ink.outline
      ctx.lineWidth = lw
      ctx.strokeRect(x - lw / 2, y - lw / 2, w + lw, h + lw)
    }

    // Origin (Origin tool only): the origin pixel marked, on every sprite (its top left until
    // it is moved). The pixel the pointer is on shows where a click puts it.
    if (tool === 'origin') {
      for (const { name, pl, bmp, x, y } of visible) {
        if (isStill(name)) continue
        const o = originOf(pl.sprite.meta)
        if (o.x < 0 || o.y < 0 || o.x >= bmp.width || o.y >= bmp.height) continue
        this.drawMark(x + o.x * z, y + o.y * z, z, 'origin')
      }
      const o = editor.origin
      if (hv && under && under === editor.active && editor.placed && (!o || o.x !== hv.x - editor.placed.x || o.y !== hv.y - editor.placed.y)) {
        ctx.globalAlpha = 0.5
        this.drawMark(this.ox + hv.x * z, this.oy + hv.y * z, z, 'origin')
        ctx.globalAlpha = 1
      }
    }

    // Points (Point tool only), on the sprite being edited: the one placed marked as the
    // origin is, the others outlined, and where the one placed was on the frame before, a
    // faint outline, to move it along as the frames are drawn.
    if (tool === 'point' && editor.point) {
      const v = visible.find((s) => s.name === editor.active)
      if (v) {
        const f = editor.shownIndex(v.name)
        const n = v.pl.sprite.frames.length
        const before = n > 1 ? editor.pointAt(editor.point, (f + n - 1) % n) : null
        const now = editor.pointAt(editor.point, f)
        if (before && (!now || before.x !== now.x || before.y !== now.y)) {
          ctx.globalAlpha = 0.45
          this.drawMark(v.x + before.x * z, v.y + before.y * z, z, 'ring')
          ctx.globalAlpha = 1
        }
        for (const [name, p] of Object.entries(v.pl.sprite.meta.frames[f]?.points ?? {})) {
          this.drawMark(v.x + p.x * z, v.y + p.y * z, z, name === editor.point ? 'point' : 'ring')
        }
      }
    }

    // Boxes (Box tool only): the tiles' boxes and the boxes of each sprite's frame shown, in
    // their tag's color: the tag being drawn hatched, so the art shows through, the others
    // outlined.
    if (tool === 'box') {
      const draw = (slot: number, bx: number, by: number, w: number, h: number) => {
        if (slot === editor.tag) this.drawSolid(bx, by, w, h, lw, slot)
        else this.drawOutline(bx, by, w, h, lw, slot)
      }
      for (const { name, pl, x, y } of visible) {
        if (!isTileset(name)) {
          for (const b of pl.sprite.meta.frames[editor.shownIndex(name)]?.boxes ?? []) draw(b.tag, x + b.x * z, y + b.y * z, b.width * z, b.height * z)
          continue
        }
        for (const b of pl.sprite.meta.boxes ?? []) {
          const bx = x + (b.column * editor.tileSize + b.x) * z
          const by = y + (b.row * editor.tileSize + b.y) * z
          draw(b.tag, bx, by, b.width * z, b.height * z)
        }
      }
    }

    // Tiles on a layer of their own (Layer tool only): their layer's place from the bottom,
    // and those on the layer chosen tinted. The rest are on the default layer.
    if (tool === 'layer') {
      const t = editor.tileSize * z
      for (const { name, pl, x, y } of visible) {
        if (!isTileset(name)) continue
        const rows = Math.round(pl.sprite.meta.frameHeight / editor.tileSize)
        const columns = Math.round(pl.sprite.meta.frameWidth / editor.tileSize)
        for (let row = 0; row < rows; row++) {
          for (let column = 0; column < columns; column++) {
            const layer = tileLayerName(pl.sprite.meta, column, row, editor.layers, editor.defaultLayer)
            const on = layer === editor.layer && name === editor.active
            if (layer !== editor.defaultLayer || on) markLayer(ctx, x + column * t, y + row * t, t, lw, editor.layers.indexOf(layer) + 1, on)
          }
        }
      }
    }

    // The animation chosen (Animation tool only): each of its tiles marked with its frames'
    // numbers, in turn ("2·4": shown second and fourth), tinted.
    if (tool === 'animation' && editor.active && isTileset(editor.active)) {
      const a = editor.chosenAnimation
      const v = visible.find((x) => x.name === editor.active)
      if (a && v) {
        const t = editor.tileSize * z
        const byTile = new Map<string, number[]>()
        a.frames.forEach((f, i) => {
          const k = `${f.column},${f.row}`
          byTile.set(k, [...(byTile.get(k) ?? []), i + 1])
        })
        for (const [k, frames] of byTile) {
          const [column, row] = k.split(',').map(Number)
          markLayer(ctx, v.x + column * t, v.y + row * t, t, lw, frames.join('·'), true)
        }
      }
    }

    // Resize handles at the corners of every sprite (Move tool)
    if (tool === 'move') this.drawHandles([...[...editor.groups.keys()].map(groupKey), ...visible.map((v) => v.name)], editor.draggedGroup ?? editor.active, editor.resizeCorner, ink)

    // Linked copies: the board dims around them, so every place the pixels are stands out;
    // those left out dim with the rest, a dashed line around them.
    const link = editor.link
    if (link) {
      const shown = visible.flatMap(({ name, x, y }) => {
        const f = editor.shownIndex(name)
        return link.copies.filter((c) => c.name === name && c.f === f).map((c) => ({ on: c.on, x: x + c.x * z, y: y + c.y * z }))
      })
      const w = link.w * z
      const h = link.h * z
      ctx.beginPath()
      ctx.rect(0, 0, canvas.width, canvas.height)
      for (const c of shown) if (c.on) ctx.rect(c.x, c.y, w, h)
      ctx.globalAlpha = 0.72
      ctx.fillStyle = bg
      ctx.fill('evenodd')
      ctx.globalAlpha = 1
      for (const c of shown) {
        if (c.on) this.ants(c.x, c.y, w, h)
        else {
          ctx.setLineDash([2 * dpr, 3 * dpr])
          ctx.strokeStyle = ink.handle
          ctx.lineWidth = lw
          ctx.strokeRect(c.x + 0.5, c.y + 0.5, w - 1, h - 1)
          ctx.setLineDash([])
        }
      }
    }

    // Hovered pixel outline for the other tools, on the sprite being edited only.
    if (hv && under && under === editor.active && tool !== 'select' && tool !== 'move' && tool !== 'pencil' && tool !== 'eraser' && tool !== 'origin') {
      ctx.strokeStyle = colorToCss(editor.color)
      ctx.lineWidth = lw
      ctx.strokeRect(this.ox + hv.x * z + 0.5, this.oy + hv.y * z + 0.5, z - 1, z - 1)
    }

    const active = visible.find((v) => v.name === editor.active)
    // The eraser and the pencil shading show where they act: what they do may not show (an
    // empty pixel erased, the darkest color shaded), so the brush is outlined.
    if (active && preview.length && (tool === 'eraser' || editor.shading)) this.outlineCells(preview, active.x, active.y, z, lw, ink.cursor)

    // Symmetry: the axis of each piece mirrored in (the frame, each tile, each character),
    // while the pencil or the eraser is in hand.
    if (active && editor.mirrored) {
      const piece = editor.pieceWidth()
      ctx.save()
      ctx.strokeStyle = ACCENT
      ctx.globalAlpha = 0.8
      ctx.lineWidth = lw
      ctx.setLineDash([4 * dpr, 4 * dpr])
      ctx.beginPath()
      for (let k = piece / 2; k < active.bmp.width; k += piece) {
        const ax = Math.round(active.x + k * z) + (lw % 2) / 2
        ctx.moveTo(ax, active.y)
        ctx.lineTo(ax, active.y + active.h)
      }
      ctx.stroke()
      ctx.restore()
    }

    // The size of a rectangle or an ellipse being dragged, above the pointer, clear of a hand
    // holding a pen: what makes an exact circle on a touch screen, where there is no ⇧.
    const size = editor.shapeSize
    if (size && hv) this.drawLabel(`${size.w} × ${size.h}`, this.ox + (hv.x + 1) * z, this.oy + hv.y * z)

    // Selection (marching ants)
    const sel = editor.selection
    const pl = editor.placed
    if (sel && pl) this.ants(this.ox + (pl.x + sel.x) * z, this.oy + (pl.y + sel.y) * z, sel.w * z, sel.h * z)
  }

  /**
   * The groups, under what they hold: each a frame a little apart from the board, its name
   * over its top left corner. The one what is being moved would join is outlined; red, one
   * being moved over something. Last, the frame being drawn for a new one.
   */
  private drawGroups(ink: typeof ON_DARK, lw: number) {
    const { ctx, editor, canvas, dpr } = this
    const z = this.zoom
    const held = editor.heldGroup
    const blocked = editor.placeBlocked
    this.names = []
    ctx.font = `600 ${Math.round(12 * dpr)}px system-ui, sans-serif`
    const frame = (r: { x: number; y: number; w: number; h: number }, stroke: string) => {
      const [x, y, w, h] = [this.ox + r.x * z, this.oy + r.y * z, r.w * z, r.h * z]
      ctx.fillStyle = ink.group
      ctx.fillRect(x, y, w, h)
      ctx.strokeStyle = stroke
      ctx.lineWidth = lw
      ctx.strokeRect(x - lw / 2, y - lw / 2, w + lw, h + lw)
      return { x, y, w }
    }
    for (const [group, r] of editor.groups) {
      const { x, y, w } = frame(r, group !== held ? ink.active : blocked && editor.draggedGroup ? DANGER : ACCENT)
      if (x > canvas.width || y > canvas.height + 20 * dpr || x + w < 0 || y + r.h * z < 0) continue
      const h = Math.round(18 * dpr)
      const width = Math.min(ctx.measureText(group).width, w)
      // Cut at the frame's width: a small group seen from far keeps its name to itself.
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y - h, w, h)
      ctx.clip()
      ctx.fillStyle = group === held ? ink.cursor : ink.name
      ctx.fillText(group, x, y - Math.round(6 * dpr))
      ctx.restore()
      this.names.push({ group, x, y: y - h, w: width, h })
    }
    if (editor.draft) frame(editor.draft, ACCENT)
  }

  /** The group whose name is written at a screen point, or null. */
  groupNamed(clientX: number, clientY: number): string | null {
    const d = this.toDevice(clientX, clientY)
    return this.names.find((n) => d.x >= n.x && d.x <= n.x + n.w && d.y >= n.y && d.y <= n.y + n.h)?.group ?? null
  }

  /** The template of an autotile tileset whose top left is at (x, y), its tiles `t` canvas pixels wide (see runtime/autotiles.ts). */
  private drawTemplate(format: AutotileFormat, x: number, y: number, t: number) {
    const { ctx } = this
    ctx.save()
    ctx.fillStyle = 'rgba(65, 166, 246, 0.16)'
    for (let row = 0; row < AUTOTILE_SIZE; row++) {
      for (let column = 0; column < AUTOTILE_SIZE; column++) {
        const mask = pieceMask(format, column, row)
        const px = x + column * t
        const py = y + row * t
        const half = t / 2
        if (format === 'dual') {
          // Top left 1, top right 2, bottom left 4, bottom right 8: those quarters are the terrain.
          if (mask & 1) ctx.fillRect(px, py, half, half)
          if (mask & 2) ctx.fillRect(px + half, py, half, half)
          if (mask & 4) ctx.fillRect(px, py + half, half, half)
          if (mask & 8) ctx.fillRect(px + half, py + half, half, half)
        } else {
          // A band a third of the tile wide: its middle, and toward up 1, right 2, down 4, left 8.
          const b = t / 3
          ctx.fillRect(px + b, py + b, b, b)
          if (mask & 1) ctx.fillRect(px + b, py, b, b)
          if (mask & 2) ctx.fillRect(px + 2 * b, py + b, b, b)
          if (mask & 4) ctx.fillRect(px + b, py + 2 * b, b, b)
          if (mask & 8) ctx.fillRect(px, py + b, b, b)
        }
      }
    }
    ctx.restore()
  }

  /** Marching ants around a rectangle of canvas pixels (a selection, a linked copy). */
  private ants(x: number, y: number, w: number, h: number) {
    const { ctx } = this
    const dash = 4 * this.dpr
    ctx.lineWidth = Math.max(1, Math.round(this.dpr))
    ctx.setLineDash([dash, dash])
    ctx.strokeStyle = '#000'
    ctx.lineDashOffset = -(performance.now() / 60) % (dash * 2)
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
    ctx.strokeStyle = '#fff'
    ctx.lineDashOffset -= dash
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
    ctx.setLineDash([])
    this.requestRender()
  }

  /** A font's image with its ink in one color (`fresh`: an image that changes every frame). */
  private inked(bmp: Bitmap, color: string, fresh: boolean): Bitmap {
    const known = fresh ? undefined : this.fontInk.get(bmp)
    if (known?.color === color) return known.bmp
    const c = hexToColor(color)
    const out = new Bitmap(bmp.width, bmp.height)
    for (let i = 0; i < bmp.data.length; i++) out.data[i] = bmp.data[i] === TRANSPARENT ? TRANSPARENT : c
    if (!fresh) this.fontInk.set(bmp, { color, bmp: out })
    return out
  }

  /** A font's grid of cells, the character an empty cell is for, and under the font being
   * edited, a line written with it. */
  private drawFontCells(img: Bitmap, own: string | undefined, x: number, y: number, z: number, ink: typeof ON_DARK, active: boolean) {
    const { ctx } = this
    const cell = fontCell(img, own)
    const cw = cell.width * z
    const chh = cell.height * z
    const lw = Math.max(1, Math.round(this.dpr))
    const w = img.width * z
    const h = img.height * z
    ctx.fillStyle = ink.active
    if (cw >= 4 * this.dpr) for (let i = cw; i < w - 1; i += cw) ctx.fillRect(Math.round(x + i), y, lw, h)
    if (chh >= 4 * this.dpr) for (let i = chh; i < h - 1; i += chh) ctx.fillRect(x, Math.round(y + i), w, lw)
    const isInk = (px: number, py: number) => img.get(px, py) !== TRANSPARENT
    const chars = fontCharacters(own)
    const glyphs = measureGlyphs(cell.width, cell.height, isInk, chars)
    if (chh >= 12 * this.dpr) {
      ctx.fillStyle = ink.guide
      ctx.font = `${Math.round(chh * 0.7)}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ;chars.forEach((ch, i) => {
        if (glyphs[i]) return
        ctx.fillText(ch, x + ((i % FONT_COLUMNS) + 0.5) * cw, y + (Math.floor(i / FONT_COLUMNS) + 0.5) * chh)
      })
      ctx.textAlign = 'start'
      ctx.textBaseline = 'alphabetic'
    }
    if (!active || !glyphs.some(Boolean)) return
    // The specimen: stamped from the font's pixels, as the game does, a line under it.
    const src = document.createElement('canvas')
    src.width = img.width
    src.height = img.height
    src.getContext('2d')!.putImageData(toImageData(img), 0, 0)
    const font = new Font({ name: '', characters: own, sheet: src, width: img.width, height: img.height, ink: isInk })
    ctx.imageSmoothingEnabled = false
    font.lines(SPECIMEN, img.width).forEach((line, row) => {
      let cx = 0
      const top = y + h + (row + 1) * font.lineHeight * z
      for (const ch of line) {
        const g = font.glyph(ch)
        if (g) ctx.drawImage(src, g.x, g.y, g.width, cell.height, x + cx * z, top, g.width * z, chh)
        cx += font.advance(ch)
      }
    })
  }

  /** Radius of a mark's handle, in canvas pixels, for a zoom: it grows with the pixels, within bounds. */
  private markRadius(z: number) {
    const dpr = this.dpr
    return Math.min(7 * dpr, Math.max(3 * dpr, z * 0.3))
  }

  /**
   * A pixel marked (the origin, a point), `z` canvas pixels wide at (px, py). The pixel is what
   * lands on the position in the game, so it is framed, once it is large enough to frame; the
   * handle sits on its middle, which mirroring and turning go around. The origin and the point
   * being placed are framed and filled, in the accent and in grey; only the origin has a dot
   * in its middle, so the two never look alike. Other points are a ring alone. Each line has
   * a dark halo, so it shows on any color.
   */
  private drawMark(px: number, py: number, z: number, mark: 'origin' | 'point' | 'ring') {
    const { ctx, dpr } = this
    const fill = mark === 'origin' ? ACCENT : mark === 'point' ? POINT : null
    const r = this.markRadius(z)
    const cx = px + z / 2
    const cy = py + z / 2
    ctx.save()
    // The pixel's frame: a white hairline inside it, a dark one outside, square like the pixel.
    if (fill && z >= 2 * r + 6 * dpr) {
      const lw = Math.max(1, Math.round(dpr))
      ctx.lineWidth = lw
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)'
      ctx.strokeRect(px - lw / 2, py - lw / 2, z + lw, z + lw)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'
      ctx.strokeRect(px + lw / 2, py + lw / 2, z - lw, z - lw)
    }
    // The handle, lifted off the art by a soft shadow.
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
    ctx.shadowBlur = 3 * dpr
    ctx.shadowOffsetY = 0.5 * dpr
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fillStyle = fill ?? 'rgba(0, 0, 0, 0.25)'
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.lineWidth = 1.5 * dpr
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    // The origin's middle: the middle of the pixel (a small handle is a dot already).
    if (mark !== 'origin' || r < 4.5 * dpr) {
      ctx.restore()
      return
    }
    ctx.beginPath()
    ctx.arc(cx, cy, Math.max(1.25 * dpr, r * 0.3), 0, Math.PI * 2)
    ctx.fillStyle = '#fff'
    ctx.fill()
    ctx.restore()
  }

  /** A box of the tag being drawn: hatching in its tag's color anchored to the board, and its outline. */
  private drawSolid(x: number, y: number, w: number, h: number, lw: number, slot: number) {
    const { ctx } = this
    const size = Math.max(6, Math.round(6 * this.dpr))
    let hatch = this.hatchPatterns.get(slot)
    if (hatch?.size !== size) {
      const tile = document.createElement('canvas')
      tile.width = tile.height = size
      const t = tile.getContext('2d')!
      t.strokeStyle = tagColor(slot)
      t.lineWidth = Math.max(1, Math.round(this.dpr))
      t.beginPath()
      // A diagonal, and the corners that continue it, so the stripes join across tiles.
      for (const o of [-size, 0, size]) {
        t.moveTo(o, size)
        t.lineTo(o + size, 0)
      }
      t.stroke()
      hatch = { size, pattern: ctx.createPattern(tile, 'repeat')! }
      this.hatchPatterns.set(slot, hatch)
    }
    const { pattern } = hatch
    pattern.setTransform(new DOMMatrix().translate(this.ox, this.oy))
    ctx.fillStyle = tagFill(slot, 0.18)
    ctx.fillRect(x, y, w, h)
    ctx.fillStyle = pattern
    ctx.fillRect(x, y, w, h)
    this.drawOutline(x, y, w, h, lw, slot)
  }

  /** A box of another tag than the one being drawn: its outline, in its tag's color. */
  private drawOutline(x: number, y: number, w: number, h: number, lw: number, slot: number) {
    const { ctx } = this
    ctx.strokeStyle = tagColor(slot)
    ctx.lineWidth = lw
    ctx.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw)
  }

  /** Outlines a set of pixels of the image at (x, y): its outer edges only, one line around
   * the brush however many pixels it covers. */
  private outlineCells(cells: readonly Point[], x: number, y: number, z: number, lw: number, color: string) {
    const ctx = this.ctx
    const on = new Set(cells.map((c) => `${c.x},${c.y}`))
    const has = (cx: number, cy: number) => on.has(`${cx},${cy}`)
    const o = (lw % 2) / 2
    ctx.save()
    ctx.strokeStyle = color
    ctx.globalAlpha = 0.7
    ctx.lineWidth = lw
    ctx.beginPath()
    for (const c of cells) {
      const left = Math.round(x + c.x * z) + o
      const top = Math.round(y + c.y * z) + o
      const right = Math.round(x + (c.x + 1) * z) - o
      const bottom = Math.round(y + (c.y + 1) * z) - o
      if (!has(c.x, c.y - 1)) (ctx.moveTo(left, top), ctx.lineTo(right, top))
      if (!has(c.x, c.y + 1)) (ctx.moveTo(left, bottom), ctx.lineTo(right, bottom))
      if (!has(c.x - 1, c.y)) (ctx.moveTo(left, top), ctx.lineTo(left, bottom))
      if (!has(c.x + 1, c.y)) (ctx.moveTo(right, top), ctx.lineTo(right, bottom))
    }
    ctx.stroke()
    ctx.restore()
  }

  /** A small label above and to the right of a canvas point, kept on the canvas. */
  private drawLabel(text: string, px: number, py: number) {
    const ctx = this.ctx
    const dpr = this.dpr
    const s = Math.round(12 * dpr)
    ctx.save()
    ctx.font = `600 ${s}px system-ui, sans-serif`
    const w = Math.ceil(ctx.measureText(text).width) + 12 * dpr
    const h = Math.round(22 * dpr)
    const lx = Math.max(4 * dpr, Math.min(this.canvas.width - w - 4 * dpr, px + 8 * dpr))
    const ly = Math.max(4 * dpr, Math.min(this.canvas.height - h - 4 * dpr, py - h - 8 * dpr))
    ctx.fillStyle = 'rgba(20, 20, 26, 0.85)'
    ctx.beginPath()
    ctx.roundRect(lx, ly, w, h, 6 * dpr)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, lx + w / 2, ly + h / 2 + dpr / 2)
    ctx.restore()
  }

  /** Draws pixels; `live` names a sprite that changes every frame. */
  private drawBitmap(bmp: Bitmap, x: number, y: number, z: number, live: string | null) {
    let src: HTMLCanvasElement
    if (live) {
      src = this.live.get(live) ?? document.createElement('canvas')
      this.live.set(live, src)
      if (src.width !== bmp.width || src.height !== bmp.height) {
        src.width = bmp.width
        src.height = bmp.height
      }
      src.getContext('2d')!.putImageData(toImageData(bmp), 0, 0)
    } else {
      let cached = this.cache.get(bmp)
      if (!cached) {
        cached = document.createElement('canvas')
        cached.width = bmp.width
        cached.height = bmp.height
        cached.getContext('2d')!.putImageData(toImageData(bmp), 0, 0)
        this.cache.set(bmp, cached)
      }
      src = cached
    }
    this.ctx.imageSmoothingEnabled = false
    this.ctx.drawImage(src, x, y, bmp.width * z, bmp.height * z)
  }

  /**
   * The checkerboard over a sprite's see-through pixels, always: drawn over them, faint, so
   * they never pass for pixels painted in the color they show on the board.
   */
  private checkerSeeThrough(bmp: Bitmap, x: number, y: number, z: number, live: boolean, tint: string) {
    let area = live ? undefined : this.seeThroughAreas.get(bmp)
    if (area === undefined) {
      area = seeThroughArea(bmp)
      if (!live) this.seeThroughAreas.set(bmp, area)
    }
    if (!area) return
    const { ctx } = this
    ctx.save()
    ctx.setTransform(z, 0, 0, z, x, y)
    ctx.clip(area)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.fillChecker(x, y, bmp.width * z, bmp.height * z, tint)
    ctx.restore()
  }
}

/** Is a pixel see-through: neither opaque nor empty? */
function seeThrough(c: Color) {
  const a = c >>> 24
  return a !== 0 && a !== 255
}

/** A sprite's see-through pixels, one rectangle per run along a row, in its pixels; null when it has none. */
function seeThroughArea(bmp: Bitmap): Path2D | null {
  const { width, height, data } = bmp
  let path: Path2D | null = null
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; ) {
      if (!seeThrough(data[y * width + x])) {
        x++
        continue
      }
      const start = x
      while (x < width && seeThrough(data[y * width + x])) x++
      path ??= new Path2D()
      path.rect(start, y, x - start, 1)
    }
  }
  return path
}
