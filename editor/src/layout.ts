// Named rectangles that never overlap (they may touch): the sprites on the board, the maps in
// the world. The board and the world are the same model, a layout, each with its own unit
// (sprite pixels, or cells) and its own rules for resizing.
//
// - What is drawn last is on top: names in alphabetical order, the active one last. A press
//   goes to the one on top.
// - Something dropped where it overlaps another goes to the closest free spot (`settle`).
// - Something new goes in the free space closest to where it is wanted (`freeSpot`).

import { Grid, type Listed } from '../../runtime/grid'
import type { Point, Rect } from './bitmap'
import type { Placements } from './board'
import { rectContains } from './bitmap'

export class Layout {
  constructor(
    /** The names laid out. */
    private readonly names: () => Iterable<string>,
    /** Where one is, or null when there is none of that name. */
    readonly rectOf: (name: string) => Rect | null,
  ) {}

  /** The rectangle around everything, or null when there is nothing. */
  bounds(): Rect | null {
    return boundsOf([...this.names()].map((n) => this.rectOf(n)!))
  }

  /** Names in drawing order: alphabetical, `active` last (on top). */
  drawOrder(active: string | null): string[] {
    const names = [...this.names()].sort()
    const i = active === null ? -1 : names.indexOf(active)
    if (i >= 0) names.push(...names.splice(i, 1))
    return names
  }

  /** The one under a point, on top. */
  hitTest(p: Point, active: string | null): string | null {
    if (active !== null) {
      const r = this.rectOf(active)
      if (r && rectContains(r, p)) return active
    }
    let hit: string | null = null
    for (const name of this.names()) {
      if (name !== active && rectContains(this.rectOf(name)!, p) && (hit === null || name > hit)) hit = name
    }
    return hit
  }

  /** Every rectangle but one's. */
  others(name: string): Rect[] {
    const out: Rect[] = []
    for (const n of this.names()) if (n !== name) out.push(this.rectOf(n)!)
    return out
  }

  /** Does it sit on another one (to be pushed aside when dropped)? */
  blocked(name: string): boolean {
    const r = this.rectOf(name)
    return !!r && this.others(name).some((o) => overlaps(r, o))
  }

  /** Where it goes once dropped: where it is, or the closest spot where it overlaps nothing. */
  settle(name: string): Point {
    const r = this.rectOf(name)!
    const others = this.others(name)
    return others.some((o) => overlaps(r, o)) ? findFreeSpot(r.w, r.h, r, others, 0) : { x: r.x, y: r.y }
  }

  /** A free place for a new w × h rectangle, `gap` away from the others, its top left near `near`. */
  freeSpot(w: number, h: number, near: Point, gap = 0): Point {
    return findFreeSpot(w, h, near, [...this.names()].map((n) => this.rectOf(n)!), gap)
  }
}

export function overlaps(a: Rect, b: Rect, gap = 0) {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap
}

export function boundsOf(rects: Rect[]): Rect | null {
  if (!rects.length) return null
  // A loop, not Math.min(...list): browsers take at most 65,536 arguments or so.
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const r of rects) {
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.w)
    y1 = Math.max(y1, r.y + r.h)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Where a sprite's top-left corner cannot go because of one taken rectangle: the open
 * rectangle (left, top) – (right, bottom). Its edges are allowed (touching at the gap). */
interface Wall extends Listed {
  left: number
  top: number
  right: number
  bottom: number
}

/** A wall's edge: x = `at` from y = `from` to `to` (vertical), or y = `at` from x = `from` to `to`. */
interface Edge {
  vertical: boolean
  at: number
  from: number
  to: number
  /** Squared distance from the desired spot to the closest point of the edge. */
  d: number
}

/**
 * Closest spot to `near` (desired top-left) where a w×h sprite overlaps
 * nothing, keeping `gap` pixels from the others.
 *
 * Each taken rectangle, grown by the sprite's size and the gap, is a wall the
 * sprite's top-left corner cannot enter. The closest spot is `near` itself, or
 * on the edge of a wall where no other wall covers it. Edges are tried from the
 * closest one, and the search stops at the first edge farther than the best
 * spot found: a drop only looks at the sprites around it, even on a board of
 * thousands.
 */
export function findFreeSpot(w: number, h: number, near: Point, taken: Rect[], gap: number): Point {
  const nx = Math.round(near.x)
  const ny = Math.round(near.y)
  const grid = new Grid<Wall>()
  const walls = taken.map((r) => {
    const wall: Wall = { cells: null, seen: 0, left: r.x - w - gap, top: r.y - h - gap, right: r.x + r.w + gap, bottom: r.y + r.h + gap }
    grid.set(wall, wall.left, wall.top, wall.right, wall.bottom)
    return wall
  })
  const blocked = grid.near(nx, ny, nx, ny).some((v) => v.left < nx && nx < v.right && v.top < ny && ny < v.bottom)
  if (!blocked) return { x: nx, y: ny }

  const edge = (vertical: boolean, at: number, from: number, to: number): Edge => {
    const [along, across] = vertical ? [ny, nx] : [nx, ny]
    const closest = Math.min(Math.max(along, from), to)
    return { vertical, at, from, to, d: (at - across) ** 2 + (closest - along) ** 2 }
  }
  const edges = walls.flatMap((v) => [
    edge(false, v.top, v.left, v.right),
    edge(false, v.bottom, v.left, v.right),
    edge(true, v.left, v.top, v.bottom),
    edge(true, v.right, v.top, v.bottom),
  ])
  edges.sort((a, b) => a.d - b.d)

  let best = { x: nx, y: ny }
  let bestD = Infinity
  for (const e of edges) {
    if (e.d >= bestD) break
    // The other walls the edge crosses, as the open spans of it they cover.
    const crossing = e.vertical ? grid.near(e.at, e.from, e.at, e.to) : grid.near(e.from, e.at, e.to, e.at)
    const covered: [number, number][] = []
    for (const v of crossing) {
      if (e.vertical && v.left < e.at && e.at < v.right) covered.push([v.top, v.bottom])
      if (!e.vertical && v.top < e.at && e.at < v.bottom) covered.push([v.left, v.right])
    }
    const s = closestUncovered(e.from, e.to, e.vertical ? ny : nx, covered)
    if (s === null) continue
    const p = e.vertical ? { x: e.at, y: s } : { x: s, y: e.at }
    const d = (p.x - nx) ** 2 + (p.y - ny) ** 2
    if (d < bestD) {
      best = p
      bestD = d
    }
  }
  return best
}

/** The point of [from, to] closest to `t` that no open span (lo, hi) covers, or null when
 * they cover it all. */
function closestUncovered(from: number, to: number, t: number, spans: [number, number][]): number | null {
  const c = Math.min(Math.max(t, from), to)
  // Overlapping spans are merged into runs; a run's ends are uncovered (spans are open).
  spans.sort((a, b) => a[0] - b[0])
  let lo = 0
  let hi = -Infinity
  for (const [a, b] of spans) {
    if (a < hi) hi = Math.max(hi, b)
    else if (lo < c && c < hi) break
    else [lo, hi] = [a, b]
  }
  if (!(lo < c && c < hi)) return c
  const below = lo >= from ? lo : null
  const above = hi <= to ? hi : null
  if (below === null || above === null) return below ?? above
  return t - below <= above - t ? below : above
}

/**
 * Moves sprites out of each other's way. `fixed` sprites stay put; each of
 * `movers` that overlaps something goes to the closest free spot (touching is
 * allowed). Returns the new positions of the sprites that moved.
 */
export function resolveOverlaps(fixed: Rect[], movers: { name: string; rect: Rect }[]): Placements {
  const out: Placements = new Map()
  const taken = [...fixed]
  for (const { name, rect } of movers) {
    if (taken.some((r) => overlaps(rect, r))) {
      const p = findFreeSpot(rect.w, rect.h, rect, taken, 0)
      out.set(name, p)
      taken.push({ ...rect, ...p })
    } else {
      taken.push(rect)
    }
  }
  return out
}

/** Corner of a sprite (or a map), for the resize handles of the Move tool. */
export type Corner = 'nw' | 'ne' | 'sw' | 'se'

/**
 * A rectangle resized by dragging one of its corners by (dx, dy): the opposite corner stays.
 * Its edges move by whole `step`s, its size stays between `min` and `max`, and growing
 * stops at the first of `others` in the way (they may touch). Rectangles it already
 * overlaps are left alone.
 */
export function resizeRect(
  o: Rect,
  corner: Corner,
  dx: number,
  dy: number,
  others: Rect[],
  { step = 1, min = { w: 1, h: 1 }, max = { w: Infinity, h: Infinity } }: { step?: number | { w: number; h: number }; min?: { w: number; h: number }; max?: { w: number; h: number } } = {},
): Rect {
  // A step for each axis: a font's cells are not square, and its image is a grid of them.
  const steps = typeof step === 'number' ? { w: step, h: step } : step
  const west = corner[1] === 'w'
  const north = corner[0] === 'n'
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
  const snap = (v: number, step: number) => Math.round(v / step) * step
  let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h
  if (west) x0 = clamp(x0 + snap(dx, steps.w), x1 - max.w, x1 - min.w)
  else x1 = clamp(x1 + snap(dx, steps.w), x0 + min.w, x0 + max.w)
  if (north) y0 = clamp(y0 + snap(dy, steps.h), y1 - max.h, y1 - min.h)
  else y1 = clamp(y1 + snap(dy, steps.h), y0 + min.h, y0 + max.h)
  // Shrinking never hits anything; growing stops at the first neighbor.
  // Only the moving edges can run into a rectangle the original did not touch.
  for (let guard = 0; guard <= others.length; guard++) {
    const r = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    const hit = others.find((n) => overlaps(r, n))
    if (!hit) break
    const apartX = hit.x >= o.x + o.w || hit.x + hit.w <= o.x
    const apartY = hit.y >= o.y + o.h || hit.y + hit.h <= o.y
    if (!apartX && !apartY) break // already overlapping: leave it
    const inX = west ? hit.x + hit.w - x0 : x1 - hit.x
    const inY = north ? hit.y + hit.h - y0 : y1 - hit.y
    // Diagonal neighbor: give up the axis that goes in the least.
    if (apartX && (!apartY || inX <= inY)) {
      if (west) x0 = hit.x + hit.w
      else x1 = hit.x
    } else if (north) y0 = hit.y + hit.h
    else y1 = hit.y
  }
  // Stopped by a neighbor: back to whole steps. A neighbor may leave less than the
  // minimum: the size is then what fits (the rectangle never covers its neighbor).
  const fit = (lo: number, hi: number, fixedLo: boolean, step: number): [number, number] => {
    const len = Math.max(Math.min(step, hi - lo), Math.floor((hi - lo) / step) * step)
    return fixedLo ? [lo, lo + len] : [hi - len, hi]
  }
  ;[x0, x1] = fit(x0, x1, !west, steps.w)
  ;[y0, y1] = fit(y0, y1, !north, steps.h)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}
