// Linked copies: the same pixels found elsewhere on the board, in any frame of any sprite,
// tileset or font. Drawing in one of them draws in all (see `Editor.link`).
//
// A copy is the selection's rectangle, every pixel the same, transparent ones included: on
// the board nothing is behind a sprite, so empty pixels are part of what a drawing is.

import type { Bitmap, Rect } from '../bitmap'

/**
 * The fewest pixels a selection links: a smaller one matches by chance all over the board,
 * and is quicker to draw again by hand. 16 is a 4×4 square, a small hat or a letter's bowl.
 */
export const MIN_LINK_PIXELS = 16

/** Why these pixels cannot be linked, or null when they can. One color (empty space, a
 * flat fill) matches everywhere there is that color: it has no shape to find. */
export function whyNotLinkable(pattern: Bitmap): string | null {
  if (pattern.width * pattern.height < MIN_LINK_PIXELS) return `Select at least ${MIN_LINK_PIXELS} pixels to find copies`
  const first = pattern.data[0]
  if (pattern.data.every((c) => c === first)) return 'Select more than one color to find copies'
  return null
}

/**
 * Where `pattern` is in `bmp`, every pixel the same, left to right and top to bottom.
 * Copies never overlap, nor overlap `taken` (copies already found in this image): one pixel
 * belongs to one copy, so drawing never goes through it twice.
 */
export function findCopies(bmp: Bitmap, pattern: Bitmap, taken: readonly Rect[] = []): Rect[] {
  const { width: w, height: h, data: p } = pattern
  const { width: W, height: H, data: d } = bmp
  const found: Rect[] = []
  const busy = [...taken]
  for (let y = 0; y + h <= H; y++) {
    for (let x = 0; x + w <= W; x++) {
      if (!matches(d, W, x, y, p, w, h)) continue
      const r = { x, y, w, h }
      if (busy.some((o) => crosses(o, r))) continue
      busy.push(r)
      found.push(r)
    }
  }
  return found
}

/** The pattern is at (x, y): stops at the first pixel that differs, which is almost always
 * the first one. */
function matches(d: Uint32Array, W: number, x: number, y: number, p: Uint32Array, w: number, h: number) {
  for (let j = 0; j < h; j++) {
    const row = (y + j) * W + x
    const prow = j * w
    for (let i = 0; i < w; i++) if (d[row + i] !== p[prow + i]) return false
  }
  return true
}

function crosses(a: Rect, b: Rect) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}
