// Pixels: a Bitmap (an image's colors, one 32-bit integer each, see color.ts), and what is
// drawn on one: lines, rectangles, ellipses, fills, flips and turns. No DOM.

import { TRANSPARENT, type Color } from './color'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Point {
  x: number
  y: number
}

/** An in-memory image: an array of colors, row by row. */
export class Bitmap {
  readonly data: Uint32Array

  constructor(
    readonly width: number,
    readonly height: number,
    data?: Uint32Array,
  ) {
    this.data = data ?? new Uint32Array(width * height)
  }

  inBounds(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height
  }

  get(x: number, y: number): Color {
    return this.inBounds(x, y) ? this.data[y * this.width + x] : TRANSPARENT
  }

  set(x: number, y: number, c: Color) {
    if (this.inBounds(x, y)) this.data[y * this.width + x] = c
  }

  clone() {
    return new Bitmap(this.width, this.height, this.data.slice())
  }

  equals(other: Bitmap) {
    if (other.width !== this.width || other.height !== this.height) return false
    for (let i = 0; i < this.data.length; i++) if (this.data[i] !== other.data[i]) return false
    return true
  }
}

// ---------------------------------------------------------------------------
// Geometry

/** Bresenham line, both ends included. */
export function linePoints(x0: number, y0: number, x1: number, y1: number): Point[] {
  const points: Point[] = []
  const dx = Math.abs(x1 - x0)
  const dy = -Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx + dy
  for (;;) {
    points.push({ x: x0, y: y0 })
    if (x0 === x1 && y0 === y1) break
    const e2 = 2 * err
    if (e2 >= dy) {
      err += dy
      x0 += sx
    }
    if (e2 <= dx) {
      err += dx
      y0 += sy
    }
  }
  return points
}

/** Snaps a line to horizontal, vertical or 45°. */
export function constrainLine(x0: number, y0: number, x1: number, y1: number): Point {
  const dx = x1 - x0
  const dy = y1 - y0
  const adx = Math.abs(dx)
  const ady = Math.abs(dy)
  if (adx > ady * 2) return { x: x1, y: y0 }
  if (ady > adx * 2) return { x: x0, y: y1 }
  const d = Math.max(adx, ady)
  return { x: x0 + Math.sign(dx) * d, y: y0 + Math.sign(dy) * d }
}

/** Rectangle between two corners, corners included. */
export function rectFromCorners(a: Point, b: Point): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 }
}

/** Part of the rectangle inside a w×h image. */
export function clipRect(r: Rect, w: number, h: number): Rect | null {
  const x0 = Math.max(0, r.x)
  const y0 = Math.max(0, r.y)
  const x1 = Math.min(w, r.x + r.w)
  const y1 = Math.min(h, r.y + r.h)
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}

export function rectContains(r: Rect, p: Point) {
  return p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h
}

export function drawRect(bmp: Bitmap, r: Rect, color: Color, filled: boolean) {
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const edge = x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1
      if (filled || edge) bmp.set(x, y, color)
    }
  }
}

// ---------------------------------------------------------------------------
// Pixel operations

/** Flood fill (4 neighbors). Returns true if the image changed. */
export function floodFill(bmp: Bitmap, x: number, y: number, color: Color): boolean {
  if (!bmp.inBounds(x, y)) return false
  const { width, height, data } = bmp
  const target = data[y * width + x]
  if (target === color) return false
  const stack = [y * width + x]
  while (stack.length) {
    const i = stack.pop()!
    if (data[i] !== target) continue
    data[i] = color
    const px = i % width
    if (px > 0) stack.push(i - 1)
    if (px < width - 1) stack.push(i + 1)
    if (i >= width) stack.push(i - width)
    if (i < width * (height - 1)) stack.push(i + width)
  }
  return true
}

export function extract(bmp: Bitmap, r: Rect): Bitmap {
  const out = new Bitmap(r.w, r.h)
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) out.data[y * r.w + x] = bmp.get(r.x + x, r.y + y)
  }
  return out
}

export function clearRect(bmp: Bitmap, r: Rect) {
  drawRect(bmp, r, TRANSPARENT, true)
}

/** Copies `src` into `dst` at (dx, dy). Transparent `src` pixels are skipped when `masked`. */
export function blit(dst: Bitmap, src: Bitmap, dx: number, dy: number, masked = true) {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const c = src.data[y * src.width + x]
      if (masked && c === TRANSPARENT) continue
      dst.set(dx + x, dy + y, c)
    }
  }
}

export function flipH(bmp: Bitmap): Bitmap {
  const out = new Bitmap(bmp.width, bmp.height)
  for (let y = 0; y < bmp.height; y++) {
    for (let x = 0; x < bmp.width; x++) out.set(bmp.width - 1 - x, y, bmp.get(x, y))
  }
  return out
}

export function flipV(bmp: Bitmap): Bitmap {
  const out = new Bitmap(bmp.width, bmp.height)
  for (let y = 0; y < bmp.height; y++) {
    for (let x = 0; x < bmp.width; x++) out.set(x, bmp.height - 1 - y, bmp.get(x, y))
  }
  return out
}

/** A quarter turn clockwise: width and height swap. */
export function rotateCW(bmp: Bitmap): Bitmap {
  const out = new Bitmap(bmp.height, bmp.width)
  for (let y = 0; y < bmp.height; y++) {
    for (let x = 0; x < bmp.width; x++) out.set(bmp.height - 1 - y, x, bmp.get(x, y))
  }
  return out
}

/** New size; the old image is placed at (ox, oy). */
export function resized(bmp: Bitmap, w: number, h: number, ox: number, oy: number): Bitmap {
  const out = new Bitmap(w, h)
  blit(out, bmp, ox, oy, false)
  return out
}

/** Replaces each color of `colors` (a key) with its value, in one pass. Did any pixel change? */
export function replaceColors(bmp: Bitmap, colors: ReadonlyMap<Color, Color>): boolean {
  let changed = false
  for (let i = 0; i < bmp.data.length; i++) {
    const to = colors.get(bmp.data[i])
    if (to !== undefined && to !== bmp.data[i]) {
      bmp.data[i] = to
      changed = true
    }
  }
  return changed
}

// ---------------------------------------------------------------------------
// Brush and ellipse

/** The brush sizes, in pixels across. Pixel art is drawn at 1; up to 4 blocks in a shape or
 * erases a patch. A larger area is selected and cleared (Delete), not brushed. */
export const BRUSH_SIZES = [1, 2, 3, 4] as const

/**
 * The pixels a brush of this size covers, around the pixel under the pointer: a disc, so a
 * thick stroke has round ends and its diagonals are as thick as its straight parts (a square
 * brush draws diagonals thicker). 2 is a square, 3 a plus, 4 a square without its corners. An
 * even brush has no middle pixel: the pointer is on the one above and to the left of its
 * middle.
 */
export function brushOffsets(size: number): Point[] {
  const lo = 0 - Math.floor((size - 1) / 2) // never -0
  const c = lo + (size - 1) / 2
  const r = size / 2 - 0.25
  const out: Point[] = []
  for (let dy = lo; dy < lo + size; dy++) {
    for (let dx = lo; dx < lo + size; dx++) if ((dx - c) ** 2 + (dy - c) ** 2 <= r * r) out.push({ x: dx, y: dy })
  }
  return out
}

/**
 * The outline of the ellipse that fits a rectangle, as pixels (each once): Zingl's
 * rasterization ("A Rasterizing Algorithm for Drawing Curves", 2012), which keeps the curve
 * one pixel thin with no doubled corners and is symmetric at any size, even or odd.
 */
export function ellipsePoints(r: Rect): Point[] {
  const seen = new Set<string>()
  const out: Point[] = []
  const put = (x: number, y: number) => {
    const k = `${x},${y}`
    if (seen.has(k)) return
    seen.add(k)
    out.push({ x, y })
  }
  let x0 = r.x
  let x1 = r.x + r.w - 1
  let a = x1 - x0
  const b = r.h - 1
  let b1 = b & 1
  let dx = 4 * (1 - a) * b * b
  let dy = 4 * (b1 + 1) * a * a
  let err = dx + dy + b1 * a * a
  let y0 = r.y + Math.floor((b + 1) / 2)
  let y1 = y0 - b1
  a = 8 * a * a
  b1 = 8 * b * b
  do {
    put(x1, y0)
    put(x0, y0)
    put(x0, y1)
    put(x1, y1)
    const e2 = 2 * err
    if (e2 <= dy) {
      y0++
      y1--
      err += dy += a
    }
    if (e2 >= dx || 2 * err > dy) {
      x0++
      x1--
      err += dx += b1
    }
  } while (x0 <= x1)
  // A flat ellipse (one or two pixels wide) stops early: its tips are finished here.
  while (y0 - y1 <= b) {
    put(x0 - 1, y0)
    put(x1 + 1, y0++)
    put(x0 - 1, y1)
    put(x1 + 1, y1--)
  }
  return out
}

/** Draws the ellipse that fits a rectangle: its outline, or filled (each row from its
 * leftmost outline pixel to its rightmost). */
export function drawEllipse(bmp: Bitmap, r: Rect, color: Color, filled: boolean) {
  const points = ellipsePoints(r)
  if (!filled) {
    for (const p of points) bmp.set(p.x, p.y, color)
    return
  }
  const rows = new Map<number, { min: number; max: number }>()
  for (const p of points) {
    const row = rows.get(p.y)
    if (!row) rows.set(p.y, { min: p.x, max: p.x })
    else {
      row.min = Math.min(row.min, p.x)
      row.max = Math.max(row.max, p.x)
    }
  }
  for (const [y, { min, max }] of rows) for (let x = min; x <= max; x++) bmp.set(x, y, color)
}
