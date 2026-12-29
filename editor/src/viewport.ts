// What the board and the world have in common on screen: zoom, panning, framing, and the
// resize handles at the corners of what they show (sprites, or maps).
// Zoom is a whole number of screen pixels per pixel, so every pixel stays crisp; only under 2 it
// goes by quarters, to see from far.

import type { Point, Rect } from './bitmap'
import type { Corner } from './layout'

// Zoom out goes under one screen pixel per pixel: a map editor sees the whole world at once.
export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 128

/** Resize handles of the Move tool: side of the square, and how far from
 * its center a press still grabs it (CSS pixels). */
export const HANDLE_SIZE = 6
const HANDLE_REACH = 9
export const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se']

/** How much of the view what is opened takes, and at most, the size of its pixels (CSS pixels). */
const OPENED_RATIO = 0.5
const OPENED_CLOSEST = 24
/** Pixels large enough to work on (CSS pixels): something large takes more of the view for them. */
const OPENED_LEGIBLE = 4
/** As much of the view as something takes with a margin left around it. */
const WHOLE_RATIO = 0.85

/**
 * The zoom something of w × h pixels is opened at, in a view of vw × vh: half of the view, what
 * is next to it in sight, a tiny one not blown up into blocks; a tileset or a map, whole and as
 * large as it can be. All but w and h in screen pixels, as the zoom is.
 */
export function openedZoom(w: number, h: number, vw: number, vh: number, dpr: number): number {
  const fit = Math.min(vw / w, vh / h)
  const z = Math.max(Math.min(fit * OPENED_RATIO, OPENED_CLOSEST * dpr), Math.min(fit * WHOLE_RATIO, OPENED_LEGIBLE * dpr))
  return fittingZoom(z)
}

/** The largest zoom to frame something at that is no more than `z`: whole, or under 1, a quarter. */
function fittingZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z < 1 ? Math.floor(z * 4) / 4 : Math.floor(z)))
}

/** The zoom one step in (1) or out (-1) from `z`: about half as much again, by quarters under 2. */
export function steppedZoom(z: number, dir: 1 | -1): number {
  if (dir > 0) return z < 2 ? z + 0.25 : Math.max(z + 1, Math.round(z * 1.5))
  return z <= 2 ? z - 0.25 : Math.max(2, Math.min(z - 1, Math.round(z / 1.5)))
}

/** What a viewport shows: named rectangles, in pixels, drawn in an order (the board, the world). */
export interface Scene {
  drawOrder(): string[]
  rectOf(name: string): Rect | null
  bounds(): Rect | null
  subscribe(fn: () => void): unknown
}

export abstract class Viewport {
  /** Continuous zoom (gestures), rounded for display. */
  zoomRaw = 8
  /** Position of the origin, in physical canvas pixels. */
  ox = 0
  oy = 0
  /** Resize handle under the pointer (Move tool). */
  hoverHandle: { name: string; corner: Corner } | null = null
  /** Told each time the view is drawn again: what shows its zoom follows it (zoomslider.ts). */
  onRender: (() => void) | null = null
  protected readonly ctx: CanvasRenderingContext2D
  private frame = 0

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly scene: Scene,
  ) {
    this.ctx = canvas.getContext('2d')!
    new ResizeObserver(() => this.resize()).observe(canvas)
    scene.subscribe(() => this.requestRender())
  }

  /** The background behind everything, as CSS. */
  abstract get boardColor(): string

  protected abstract render(): void

  get dpr() {
    return window.devicePixelRatio || 1
  }

  get zoom() {
    // Under two screen pixels per pixel, steps of a quarter, so zooming out stays smooth.
    const shown = this.zoomRaw < 2 ? Math.round(this.zoomRaw * 4) / 4 : Math.round(this.zoomRaw)
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, shown))
  }

  private resize() {
    const w = Math.round(this.canvas.clientWidth * this.dpr)
    const h = Math.round(this.canvas.clientHeight * this.dpr)
    if (w === this.canvas.width && h === this.canvas.height) return
    // A hidden canvas has no size: nothing to frame yet.
    if (w === 0 || h === 0) return
    const first = this.canvas.width === 300 && this.canvas.height === 150
    // Keep the center in place from side to side, and the top: what comes under the canvas (the
    // frames of a sprite, on the Pixels page) takes its room without moving what is drawn on.
    this.ox += (w - this.canvas.width) / 2
    this.canvas.width = w
    this.canvas.height = h
    if (first) this.fit()
    this.render()
  }

  // --- Framing ----------------------------------------------------------------

  /** Shows everything. */
  fit() {
    const b = this.scene.bounds()
    if (b) this.fitRect(b)
  }

  /** Shows a whole rectangle of the world (or the board), as large as it can be. */
  fitRect(r: Rect, ratio = WHOLE_RATIO) {
    const { width: cw, height: ch } = this.canvas
    const z = Math.min((cw * ratio) / r.w, (ch * ratio) / r.h)
    this.zoomRaw = fittingZoom(z)
    this.centerOn(r)
  }

  protected centerOn(r: Rect) {
    const z = this.zoom
    this.ox = Math.round(this.canvas.width / 2 - (r.x + r.w / 2) * z)
    this.oy = Math.round(this.canvas.height / 2 - (r.y + r.h / 2) * z)
    this.requestRender()
  }

  /**
   * Puts a sprite (or a map) in the middle, at the zoom to work on it (see `openedZoom`): opened
   * from a list or the search. `closely` (double tap) fills the view with it.
   */
  focus(name: string, closely = false) {
    const r = this.scene.rectOf(name)
    if (!r) return
    // On a page only just shown, the canvas may not have its size yet; coming after, its first
    // framing would show everything instead.
    this.resize()
    if (closely) return this.fitRect(r, 0.7)
    this.focusRect(r)
  }

  /** Puts a rectangle in the middle, at the zoom to work on what it holds. */
  focusRect(r: Rect) {
    this.zoomRaw = openedZoom(r.w, r.h, this.canvas.width, this.canvas.height, this.dpr)
    this.centerOn(r)
  }

  /** Centers a point of the world (or the board). */
  centerAt(p: Point) {
    this.centerOn({ x: p.x, y: p.y, w: 0, h: 0 })
  }

  /** Centers a sprite (or a map) only if it is entirely off screen. */
  reveal(name: string) {
    const r = this.scene.rectOf(name)
    if (!r) return
    const z = this.zoom
    const x = this.ox + r.x * z
    const y = this.oy + r.y * z
    if (x + r.w * z < 0 || y + r.h * z < 0 || x > this.canvas.width || y > this.canvas.height) this.centerOn(r)
  }

  /** The point at the middle of the screen. */
  center(): Point {
    const z = this.zoom
    return { x: (this.canvas.width / 2 - this.ox) / z, y: (this.canvas.height / 2 - this.oy) / z }
  }

  // --- Coordinates ------------------------------------------------------------

  /** Position of an event, in physical canvas pixels. */
  toDevice(clientX: number, clientY: number) {
    const r = this.canvas.getBoundingClientRect()
    return { x: (clientX - r.left) * this.dpr, y: (clientY - r.top) * this.dpr }
  }

  /** The pixel under a screen point. */
  toBoard(clientX: number, clientY: number) {
    const d = this.toDevice(clientX, clientY)
    return { x: Math.floor((d.x - this.ox) / this.zoom), y: Math.floor((d.y - this.oy) / this.zoom) }
  }

  /** Changes the zoom while keeping canvas point (dx, dy) fixed. */
  zoomAt(zoomRaw: number, dx: number, dy: number) {
    const before = this.zoom
    const sx = (dx - this.ox) / before
    const sy = (dy - this.oy) / before
    this.zoomRaw = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomRaw))
    this.ox = Math.round(dx - sx * this.zoom)
    this.oy = Math.round(dy - sy * this.zoom)
    this.requestRender()
  }

  /** Zooms one step in or out around the middle of the view (the + and - keys). */
  zoomStep(dir: 1 | -1) {
    this.zoomAt(steppedZoom(this.zoom, dir), this.canvas.width / 2, this.canvas.height / 2)
  }

  pan(dx: number, dy: number) {
    this.ox = Math.round(this.ox + dx)
    this.oy = Math.round(this.oy + dy)
    this.requestRender()
  }

  requestRender() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.render()
      this.onRender?.()
    })
  }

  /** Canvas position of a corner, in physical pixels. */
  protected cornerAt(name: string, corner: Corner) {
    const r = this.scene.rectOf(name)!
    const z = this.zoom
    return {
      x: this.ox + (r.x + (corner[1] === 'e' ? r.w : 0)) * z,
      y: this.oy + (r.y + (corner[0] === 's' ? r.h : 0)) * z,
    }
  }

  /** Resize handle under a screen point (the closest one), of `names` (every item by default). */
  handleAt(clientX: number, clientY: number, names: readonly string[] = this.scene.drawOrder()): { name: string; corner: Corner } | null {
    const d = this.toDevice(clientX, clientY)
    const reach = HANDLE_REACH * this.dpr
    let best: { name: string; corner: Corner } | null = null
    let bestDist = Infinity
    for (const name of names) {
      for (const corner of CORNERS) {
        const c = this.cornerAt(name, corner)
        const dist = Math.max(Math.abs(c.x - d.x), Math.abs(c.y - d.y))
        // Ties go to the one drawn on top (later in the order).
        if (dist <= reach && dist <= bestDist) {
          best = { name, corner }
          bestDist = dist
        }
      }
    }
    return best
  }

  /** Draws the resize handles of the Move tool at the corners of `names`. */
  protected drawHandles(names: string[], active: string | null, dragged: Corner | null, colors: { cursor: string; handle: string }) {
    const { ctx } = this
    const lw = Math.max(1, Math.round(this.dpr))
    const s = Math.round(HANDLE_SIZE * this.dpr)
    const hot = dragged ? { name: active, corner: dragged } : this.hoverHandle
    for (const name of names) {
      for (const c of CORNERS) {
        const p = this.cornerAt(name, c)
        const isHot = hot?.name === name && hot.corner === c
        ctx.fillStyle = isHot || name === active ? colors.cursor : colors.handle
        const k = isHot ? s + 2 * lw : s
        ctx.fillRect(Math.round(p.x - k / 2), Math.round(p.y - k / 2), k, k)
      }
    }
  }
}

/** Is a CSS color (#rrggbb) light? Lines and text over it are then dark. */
export function isLight(css: string) {
  const m = /^#([0-9a-f]{6})/i.exec(css)
  if (!m) return false
  const n = parseInt(m[1], 16)
  // Perceived brightness (ITU-R BT.601)
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 140
}

/** The editor's accent, for a tile on a layer of its own. */
const LAYER = '#41a6f6'

/**
 * Marks a tile on a layer of its own (see runtime/layers.ts), `size` canvas pixels wide at
 * (x, y): the layer's place from the bottom (1 for the bottom one) in a small badge at its top
 * right, and with `tint` (the layer the Layer tool puts tiles on), the tile tinted and outlined,
 * so the art still shows. `lw` is a line's width.
 */
export function markLayer(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, lw: number, place: number, tint: boolean) {
  if (tint) {
    ctx.fillStyle = 'rgba(65, 166, 246, 0.28)'
    ctx.fillRect(x, y, size, size)
    ctx.strokeStyle = LAYER
    ctx.lineWidth = lw
    ctx.strokeRect(x + lw / 2, y + lw / 2, size - lw, size - lw)
  }
  if (size < 10 * lw) return
  const s = Math.round(Math.min(size * 0.36, 13 * lw))
  const text = String(place)
  ctx.font = `600 ${Math.round(s * 0.75)}px system-ui, sans-serif`
  const w = Math.min(size - 4 * lw, Math.max(s, Math.ceil(ctx.measureText(text).width) + 4 * lw))
  const right = x + size - 2 * lw
  const top = y + 2 * lw
  ctx.fillStyle = LAYER
  ctx.fillRect(right - w, top, w, s)
  ctx.strokeStyle = '#000'
  ctx.lineWidth = lw
  ctx.strokeRect(right - w + lw / 2, top + lw / 2, w - lw, s - lw)
  ctx.fillStyle = '#000'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, right - w / 2, top + s / 2 + lw / 2)
}
