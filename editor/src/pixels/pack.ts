// Packs rectangles into a square as small as it finds, for a group of the board (groups.ts).
//
// The square is grown until everything fits in it, trying several orders and two ways of
// choosing a place each time (the "maximal rectangles" method: the free space is kept as every
// largest rectangle left empty, which overlap, so no hole is forgotten). No method finds the best
// packing in a reasonable time; the best of these comes close.

import type { Point, Rect } from '../bitmap'

export interface Block {
  name: string
  w: number
  h: number
}

/** How good a place is in the free rectangle `f`, lower first: [first, then]. */
type Fit = (f: Rect, b: Block) => [number, number]

const FITS: Fit[] = [
  // The highest, then the most to the left: rows, easy to read.
  (f, b) => [f.y + b.h, f.x],
  // Where it leaves the thinnest gap.
  (f, b) => [Math.min(f.w - b.w, f.h - b.h), Math.max(f.w - b.w, f.h - b.h)],
]

/** The large ones first, by one measure or another; those of one size stay together, by name. */
const ORDERS: ((b: Block) => number)[] = [(b) => b.h, (b) => b.w * b.h, (b) => Math.max(b.w, b.h), (b) => b.w]

/** Where each block goes, from (0, 0), `gap` apart. The same blocks always give the same places. */
export function packSquare(blocks: readonly Block[], gap: number): Map<string, Point> {
  if (!blocks.length) return new Map()
  // With its gap on its right and under it, each only has to touch the next one.
  const all = blocks.map((b) => ({ name: b.name, w: b.w + gap, h: b.h + gap }))
  const orders = ORDERS.map((size) => [...all].sort((a, b) => size(b) - size(a) || b.h - a.h || b.w - a.w || (a.name < b.name ? -1 : 1)))
  const inSquare = (side: number) => {
    let best: Packed | null = null
    for (const fit of FITS) {
      for (const order of orders) {
        const p = pack(order, side, fit)
        if (p && (!best || p.side < best.side || (p.side === best.side && p.area < best.area))) best = p
      }
    }
    return best
  }
  // Too small for all, then large enough: the answer is between them.
  let low = Math.max(Math.ceil(Math.sqrt(all.reduce((sum, b) => sum + b.w * b.h, 0))), ...all.map((b) => Math.max(b.w, b.h))) - 1
  let high = low + 1
  let best = inSquare(high)
  while (!best) {
    low = high
    high = Math.ceil(high * 1.2)
    best = inSquare(high)
  }
  high = best.side
  while (high - low > 1) {
    const side = Math.floor((low + high) / 2)
    const p = inSquare(side)
    if (p) {
      best = p
      high = p.side
    } else low = side
  }
  return best.places
}

interface Packed {
  places: Map<string, Point>
  /** The longest side of what they take, and its area. */
  side: number
  area: number
}

/** Places the blocks one after the other in a square; null when one does not fit. */
function pack(blocks: Block[], side: number, fit: Fit): Packed | null {
  const places = new Map<string, Point>()
  let free: Rect[] = [{ x: 0, y: 0, w: side, h: side }]
  let right = 0
  let bottom = 0
  for (const b of blocks) {
    let at: Rect | null = null
    let score: [number, number] = [Infinity, Infinity]
    for (const f of free) {
      if (f.w < b.w || f.h < b.h) continue
      const s = fit(f, b)
      if (s[0] < score[0] || (s[0] === score[0] && s[1] < score[1])) [at, score] = [f, s]
    }
    if (!at) return null
    const r = { x: at.x, y: at.y, w: b.w, h: b.h }
    places.set(b.name, { x: r.x, y: r.y })
    right = Math.max(right, r.x + r.w)
    bottom = Math.max(bottom, r.y + r.h)
    free = without(free, r)
  }
  return { places, side: Math.max(right, bottom), area: right * bottom }
}

const holds = (a: Rect, b: Rect) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h

/** The free rectangles once `r` is taken: those it cuts become what is left on each side of it. */
function without(free: Rect[], r: Rect): Rect[] {
  const kept: Rect[] = []
  const cut: Rect[] = []
  for (const f of free) {
    if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) {
      kept.push(f)
      continue
    }
    if (r.x > f.x) cut.push({ ...f, w: r.x - f.x })
    if (r.y > f.y) cut.push({ ...f, h: r.y - f.y })
    if (r.x + r.w < f.x + f.w) cut.push({ ...f, x: r.x + r.w, w: f.x + f.w - r.x - r.w })
    if (r.y + r.h < f.y + f.h) cut.push({ ...f, y: r.y + r.h, h: f.y + f.h - r.y - r.h })
  }
  // Only the largest: one inside another says nothing more (of two equal ones, the first stays).
  cut.forEach((c, i) => {
    if (!kept.some((k) => holds(k, c)) && !cut.some((o, j) => j !== i && holds(o, c) && (!holds(c, o) || j < i))) kept.push(c)
  })
  return kept
}
