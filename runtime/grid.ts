// The grid: where the actors are, to find the ones in a part of the world without looking
// at all of them.
//
// The world is cut into square cells of CELL pixels, and each actor is listed in every cell
// its box covers (its feet's cell when it has no box). Cells are kept by key in a map, so
// the grid has no bounds: it covers every map, wherever they are. An actor is listed again
// only when it leaves the cells it was in, which most moves never do.
//
// A query finds each item once, in no particular order: callers that hand items to the game
// sort them in creation order first (see `actorsIn`), so the same game gives the same answers
// on every display.

/**
 * A cell's side, in game pixels: two tiles, an actor's size or a bit more. Larger cells list
 * more actors each (a crowd's moves look at more of them); smaller ones list a box in more
 * cells. 32 was the quickest for 5,000 actors walking in a crowd.
 */
export const CELL = 32

/** What the grid lists: an actor, by where it is. */
export interface Listed {
  /** The cells it is listed in, inclusive; null when it is not listed. */
  cells: { left: number; top: number; right: number; bottom: number } | null
  /** The last query that found it (the grid's own mark: an item over several cells is found once). */
  seen: number
}

/**
 * A cell's key: its column and row, 15 bits each, packed into a small integer. V8 keeps
 * those unboxed and hashes them fast; a key past 2^30 is a boxed double, and looking it up
 * took a fifth of a crowd's update. Cells 2^15 apart (a million pixels) share a key: the
 * grid only says what may be in a rectangle, and callers check exactly.
 */
function key(cx: number, cy: number) {
  return ((cx & 0x7fff) << 15) | (cy & 0x7fff)
}

export class Grid<T extends Listed> {
  #cells = new Map<number, T[]>()
  /** Marks the items already found by the query under way (see `Listed.seen`). */
  #query = 0

  /**
   * Lists an item over the rectangle (left, top) – (right, bottom), inclusive, in world
   * pixels, or takes it out with null. Does nothing when its cells are the same.
   */
  set(item: T, left: number, top: number, right: number, bottom: number): void
  set(item: T, area: null): void
  set(item: T, left: number | null, top = 0, right = 0, bottom = 0) {
    const was = item.cells
    if (left === null) {
      if (was) this.#each(was.left, was.top, was.right, was.bottom, (c, k) => this.#drop(c, k, item))
      item.cells = null
      return
    }
    const l = Math.floor(left / CELL)
    const t = Math.floor(top / CELL)
    const r = Math.floor(right / CELL)
    const b = Math.floor(bottom / CELL)
    if (was && was.left === l && was.top === t && was.right === r && was.bottom === b) return
    if (was) this.#each(was.left, was.top, was.right, was.bottom, (c, k) => this.#drop(c, k, item))
    for (let cx = l; cx <= r; cx++) {
      for (let cy = t; cy <= b; cy++) {
        const k = key(cx, cy)
        let c = this.#cells.get(k)
        if (!c) this.#cells.set(k, (c = []))
        c.push(item)
      }
    }
    item.cells = { left: l, top: t, right: r, bottom: b }
  }

  /**
   * The items listed in the cells the rectangle touches (inclusive, in world pixels), each
   * once, added to `out`: the ones that may be in it, for the caller to check exactly.
   */
  near(left: number, top: number, right: number, bottom: number, out: T[] = []): T[] {
    const q = ++this.#query
    const l = Math.floor(left / CELL)
    const t = Math.floor(top / CELL)
    const r = Math.floor(right / CELL)
    const b = Math.floor(bottom / CELL)
    for (let cx = l; cx <= r; cx++) {
      for (let cy = t; cy <= b; cy++) {
        const c = this.#cells.get(key(cx, cy))
        if (!c) continue
        for (const item of c) {
          if (item.seen === q) continue
          item.seen = q
          out.push(item)
        }
      }
    }
    return out
  }

  /** Empties the grid. */
  clear() {
    this.#cells.clear()
  }

  #each(l: number, t: number, r: number, b: number, f: (c: T[], k: number) => void) {
    for (let cx = l; cx <= r; cx++) {
      for (let cy = t; cy <= b; cy++) {
        const k = key(cx, cy)
        const c = this.#cells.get(k)
        if (c) f(c, k)
      }
    }
  }

  #drop(c: T[], k: number, item: T) {
    const i = c.indexOf(item)
    if (i < 0) return
    // Order inside a cell does not matter (queries sort): swap with the last.
    c[i] = c[c.length - 1]
    c.pop()
    if (c.length === 0) this.#cells.delete(k)
  }
}
