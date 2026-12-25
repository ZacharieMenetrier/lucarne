// The 2D canvas painter: quads (see paint.ts) on a canvas's 2D context. The game's screen is
// WebGL2 (gpu/webgl.ts); this one paints the editor's own pictures of actors (`drawActorOn`
// in pictures.ts), and the tests' screens, whose fake canvases record what is drawn. It draws
// the art as saved, and every quad through its base look: a sprite's pixels, a fill's color, a
// text's glyphs in its color. A call with a shader of the game's gets its base look without it:
// its art as saved (a glyph untinted), nothing for a fill. It has no targets and no passes:
// those need WebGL2.

import type { Rgba } from './colors'
import { MIRRORED, type Turn } from './tilecodes'
import type { Blend, Keep, Painter, Quad, Surface } from './paint'

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

const COMPOSITE: Record<Blend, GlobalCompositeOperation> = { normal: 'source-over', add: 'lighter', multiply: 'multiply' }

/** A painter on a canvas's 2D context, its pixels the canvas's. */
export function canvasPainter(canvas: HTMLCanvasElement | OffscreenCanvas): Painter {
  const ctx = canvas.getContext('2d') as Context
  ctx.imageSmoothingEnabled = false
  const screen: Surface = { width: canvas.width, height: canvas.height }
  const only = (s: Surface) => {
    if (s !== screen) throw new Error('Targets need WebGL2: the 2D canvas paints the screen only.')
  }
  return {
    screen,
    begin: () => true,
    target() {
      throw new Error('Targets need WebGL2: the 2D canvas paints the screen only.')
    },
    clear(into: Surface, color: Rgba) {
      only(into)
      ctx.clearRect(0, 0, screen.width, screen.height)
      if (color[3] <= 0) return
      ctx.fillStyle = css(color)
      ctx.fillRect(0, 0, screen.width, screen.height)
    },
    quads(into: Surface, list: readonly Quad[], count: number, blend: Blend, keep: Keep) {
      only(into)
      if (keep !== 'all') throw new Error('Keeping opaque or see-through pixels only needs WebGL2.')
      ctx.globalCompositeOperation = COMPOSITE[blend]
      for (let i = 0; i < count; i++) paintQuad(ctx, list[i])
      ctx.globalCompositeOperation = 'source-over'
    },
    pass() {
      throw new Error('Passes need WebGL2: the 2D canvas paints the screen only.')
    },
    read(from: Surface) {
      only(from)
      return ctx.getImageData(0, 0, screen.width, screen.height).data as Uint8ClampedArray<ArrayBuffer>
    },
    end() {},
  }
}

function paintQuad(ctx: Context, q: Quad) {
  if (!q.sheet) {
    if (q.look) return
    ctx.fillStyle = q.color
    ctx.fillRect(q.dx, q.dy, q.dw, q.dh)
  } else if (q.shader === 'text' && !q.look) {
    ctx.drawImage(tinted(q.sheet, q.color, q.sx, q.sy, q.sw, q.sh), q.sx, q.sy, q.sw, q.sh, q.dx, q.dy, q.dw, q.dh)
  } else if (q.w !== q.sw || q.h !== q.sh) {
    paintPanel(ctx, q)
  } else {
    drawTurned(ctx, q.sheet, q.sx, q.sy, q.sw, q.sh, q.dx, q.dy, q.dw, q.dh, q.turn)
  }
}

/**
 * A panel: its frame in nine pieces, the middle row and column stretched over what the edges
 * leave of the box (as the prelude's `picture` reads it). Where the box is narrower than the
 * frame, the right and bottom edges are drawn over the left and top ones, inside the box.
 */
function paintPanel(ctx: Context, q: Quad) {
  const dx = q.dw / q.w
  const dy = q.dh / q.h
  const cx = Math.floor(q.sw / 2)
  const cy = Math.floor(q.sh / 2)
  const xs = [0, cx, cx + 1, q.sw]
  const ys = [0, cy, cy + 1, q.sh]
  const tx = [0, Math.round(cx * dx), q.dw - Math.round((q.sw - cx - 1) * dx), q.dw]
  const ty = [0, Math.round(cy * dy), q.dh - Math.round((q.sh - cy - 1) * dy), q.dh]
  // A box smaller than the frame: its edges, drawn over each other, stay inside it.
  const clip = tx[2] < tx[1] || ty[2] < ty[1]
  if (clip) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(q.dx, q.dy, q.dw, q.dh)
    ctx.clip()
  }
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const w = tx[col + 1] - tx[col]
      const h = ty[row + 1] - ty[row]
      if (w <= 0 || h <= 0 || xs[col + 1] === xs[col] || ys[row + 1] === ys[row]) continue
      ctx.drawImage(q.sheet!, q.sx + xs[col], q.sy + ys[row], xs[col + 1] - xs[col], ys[row + 1] - ys[row], q.dx + tx[col], q.dy + ty[row], w, h)
    }
  }
  if (clip) ctx.restore()
}

function css([r, g, b, a]: Rgba) {
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`
}

/** Cosine and sine of each quarter turn: exact, so turned pixels stay whole squares. */
const COS = [1, 0, -1, 0]
const SIN = [0, 1, 0, -1]

/**
 * Draws a part of a picture on a canvas, turned (see `Turn` in tilecodes.ts) inside the rectangle
 * it goes to: a sprite is only ever mirrored, a tile also turned (it is square, so it stays in
 * its cell). The editor draws maps with it too.
 */
export function drawTurned(c: Context, image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, turn: Turn) {
  if (!turn) {
    c.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh)
    return
  }
  // Around the rectangle's middle: mirrored first (x' = -x), then turned clockwise.
  const q = turn & 3
  const m = turn & MIRRORED ? -1 : 1
  c.save()
  c.transform(m * COS[q], m * SIN[q], -SIN[q], COS[q], dx + dw / 2, dy + dh / 2)
  c.drawImage(image, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh)
  c.restore()
}

// --- Text in a color ------------------------------------------------------------------
//
// A canvas cannot tint while it draws: a font's sheet is copied in each color used, glyph by
// glyph as they are written. WebGL2 tints in its text shader and needs none of this.

/**
 * Colors a sheet is kept tinted in: the ones used last. A game that fades its text writes it
 * in a new color on every frame; kept for good, each would hold a sheet.
 */
export const MAX_TINTS = 16

/** A sheet tinted in one color, filled in glyph by glyph as they get used. */
interface Tint {
  canvas: OffscreenCanvas | HTMLCanvasElement
  /** The glyphs copied, by where they are on the sheet. */
  ready: Set<number>
}

/** By sheet, its tints by color, the one used last at the end. */
const tints = new WeakMap<CanvasImageSource, Map<string, Tint>>()

/** The sheet in that color, with the glyph at (sx, sy), `w` × `h`, ready on it. */
export function tinted(sheet: CanvasImageSource, color: string, sx: number, sy: number, w: number, h: number): CanvasImageSource {
  let byColor = tints.get(sheet)
  if (!byColor) tints.set(sheet, (byColor = new Map()))
  let tint = byColor.get(color)
  if (tint) {
    // Used now: it goes to the end, the oldest being first.
    byColor.delete(color)
  } else if (byColor.size < MAX_TINTS) {
    const { width, height } = sheet as { width: number; height: number }
    tint = { canvas: makeCanvas(width, height), ready: new Set() }
  } else {
    // The tint used the longest ago, emptied, for this color.
    const [oldest, old] = byColor.entries().next().value!
    byColor.delete(oldest)
    const c = old.canvas.getContext('2d') as CanvasRenderingContext2D
    c.clearRect(0, 0, old.canvas.width, old.canvas.height)
    old.ready.clear()
    tint = old
  }
  byColor.set(color, tint)
  const key = sy * 65536 + sx
  if (!tint.ready.has(key)) {
    paintGlyph(sheet, tint.canvas, sx, sy, w, h, color)
    tint.ready.add(key)
  }
  return tint.canvas
}

/** The colors a sheet is kept tinted in now, the oldest first (tests). */
export function tintsOf(sheet: CanvasImageSource): string[] {
  return [...(tints.get(sheet)?.keys() ?? [])]
}

/** Copies one glyph of the sheet onto the tinted sheet, in `color`. */
function paintGlyph(sheet: CanvasImageSource, target: OffscreenCanvas | HTMLCanvasElement, sx: number, sy: number, w: number, h: number, color: string) {
  // "source-in" would clear a whole canvas outside what it fills: tint on a scratch cell.
  if (!scratch || scratch.width < w || scratch.height < h) scratch = makeCanvas(Math.max(w, scratch?.width ?? 0), Math.max(h, scratch?.height ?? 0))
  const s = scratch.getContext('2d') as CanvasRenderingContext2D
  s.globalCompositeOperation = 'source-over'
  s.clearRect(0, 0, scratch.width, scratch.height)
  s.drawImage(sheet, sx, sy, w, h, 0, 0, w, h)
  s.globalCompositeOperation = 'source-in'
  s.fillStyle = color
  s.fillRect(0, 0, w, h)
  const t = target.getContext('2d') as CanvasRenderingContext2D
  t.drawImage(scratch, 0, 0, w, h, sx, sy, w, h)
}

let scratch: OffscreenCanvas | HTMLCanvasElement | null = null

function makeCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
