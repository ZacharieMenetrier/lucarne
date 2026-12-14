// Where each sheet sits on the GPU: every sheet (sprites, tilesets, fonts) is packed into a
// few large textures, the atlas's pages, so that what a frame draws takes one draw call per
// page and shader, not one per sheet. The y-sort interleaves sheets, and a draw call costs
// about 12 µs: 2000 quads from 40 sheets took 24.6 ms batched by sheet, 1.2 ms from one page
// (measured before building this, Chromium on a Mac). A sheet larger than a page gets a
// texture of its own.
//
// Packing is in shelves: rows as high as the first sheet put in them, filled left to right. A
// page starts small and doubles, up to PAGE_SIZE, before another page is started: a small
// game keeps a small texture. Places never move, so a page that grows keeps every sheet where
// it was (the painter uploads them again into the larger texture).
//
// Sheets are placed as they are first drawn; the art is fixed for a Play (loadGame), and a
// new game's art starts a new atlas.

/** The side of a full page: 4096, which every WebGL2 device has (the safe floor of MAX_TEXTURE_SIZE). */
export const PAGE_SIZE = 4096
/** The side a page starts at. */
const FIRST_SIZE = 256

/** Where a sheet sits: its page, and its top left there. */
export interface Place {
  page: number
  x: number
  y: number
}

interface Shelf {
  y: number
  height: number
  /** Where the next sheet of the shelf goes. */
  x: number
}

export interface Page {
  /** Its side now (it may grow). */
  size: number
  shelves: Shelf[]
  /** Where the next shelf starts. */
  bottom: number
}

export class Atlas {
  readonly pages: Page[] = []

  constructor(private readonly pageSize = PAGE_SIZE) {}

  /** A place for a sheet of `width` × `height`, or null when it is larger than a page (a texture of its own). */
  place(width: number, height: number): Place | null {
    if (width > this.pageSize || height > this.pageSize) return null
    for (let i = 0; i < this.pages.length; i++) {
      const p = this.placeIn(this.pages[i], width, height)
      if (p) return { page: i, ...p }
    }
    const page: Page = { size: Math.min(this.pageSize, Math.max(FIRST_SIZE, nextPowerOfTwo(Math.max(width, height)))), shelves: [], bottom: 0 }
    this.pages.push(page)
    return { page: this.pages.length - 1, ...this.placeIn(page, width, height)! }
  }

  private placeIn(page: Page, width: number, height: number): { x: number; y: number } | null {
    for (;;) {
      for (const s of page.shelves) {
        if (height <= s.height && s.x + width <= page.size) {
          const at = { x: s.x, y: s.y }
          s.x += width
          return at
        }
      }
      if (page.bottom + height <= page.size && width <= page.size) {
        const s = { y: page.bottom, height, x: width }
        page.shelves.push(s)
        page.bottom += height
        return { x: 0, y: s.y }
      }
      if (page.size >= this.pageSize) return null
      page.size *= 2
    }
  }
}

function nextPowerOfTwo(n: number) {
  let p = 1
  while (p < n) p *= 2
  return p
}
