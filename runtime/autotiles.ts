// Autotiles: tilesets whose tiles a map picks by itself. A tileset's format is chosen when it
// is made (Tiles, Dual grid or Lines, on the Pixels page) and never changes. An autotile
// tileset is 4 × 4 tiles, laid out as the common templates are, so art made for them
// elsewhere works as it is. It may have frames, side by side, like a sprite: its pieces must
// play in step, or the edges would tear.
//
// A map cell holds the autotile itself, never a piece: `[tileset]` in the file. The pieces are
// worked out as they are drawn, from the cells around, so a cell changed by a tool (or, later,
// by the game's code) joins its neighbours at once.
//
// - **Dual grid** (grass, water, sand, floors): a painted cell is "this is grass". The pieces
//   are drawn half a tile off the cells, one at each corner where four cells meet, each from
//   which of those four hold the autotile: 16 pieces, the edges of what is painted falling on
//   the cells' edges. The template is jess::codes' (the one TileMapDual and most dual-grid art
//   use): the empty piece at the bottom left, the full one at (2, 1).
// - **Lines** (fences, pipes, rails, paths a tile wide): a painted cell joins the cells above,
//   right, below and left of it that hold the same autotile: 16 pieces, each a whole tile, the
//   piece of mask N=1 + E=2 + S=4 + W=8 at that place in the tileset, four to a row. A piece
//   placed by hand from the tileset never changes.
//
// An autotile joins only itself: the same tileset, on the same layer (a tileset has one). A
// cell outside every map counts as the cell next to it in the map drawn, so no edge shows along
// a map's border; maps that touch continue each other's.
//
// Its layer is its tiles', the same for all of them (set on any tile). Its walls: a Lines piece
// has its own (a corner post is not a straight rail); a Dual grid cell has the boxes drawn on
// the full piece, the whole cell where it is painted, as its edges fall on the cell's.

/** How a tileset's tiles go on a map: one by one (the default, no format), or picked by the map. */
export type AutotileFormat = 'dual' | 'lines'

/** An autotile tileset is this many tiles wide and high. */
export const AUTOTILE_SIZE = 4

/** A piece of an autotile tileset, by its column and row. */
export interface Piece {
  column: number
  row: number
}

/**
 * The Dual grid pieces by the corners they fill: top left 1, top right 2, bottom left 4, bottom
 * right 8. The template (jess::codes, TileMapDual), row by row:
 *
 *   ▖  ▐  ▙  ▄
 *   ▚  ▟  █  ▛
 *   ▝  ▀  ▜  ▌
 *   ·  ▗  ▞  ▘
 */
const DUAL: readonly Piece[] = (() => {
  const rows = [
    [4, 10, 13, 12],
    [9, 14, 15, 7],
    [2, 3, 11, 5],
    [0, 8, 6, 1],
  ]
  const out: Piece[] = []
  rows.forEach((masks, row) => masks.forEach((mask, column) => (out[mask] = { column, row })))
  return out
})()

/** The Dual grid piece for the corners filled (top left 1, top right 2, bottom left 4, bottom right 8). */
export function dualPiece(mask: number): Piece {
  return DUAL[mask & 15]
}

/** The Lines piece for the neighbours joined (up 1, right 2, down 4, left 8). */
export function linesPiece(mask: number): Piece {
  const m = mask & 15
  return { column: m % AUTOTILE_SIZE, row: Math.floor(m / AUTOTILE_SIZE) }
}

/** Does a cell of the world (cx, cy) hold the autotile? */
export type HoldsAuto = (cx: number, cy: number) => boolean

/** The neighbours a Lines autotile joins at a cell: up 1, right 2, down 4, left 8. */
export function linesMask(holds: HoldsAuto, cx: number, cy: number): number {
  return (holds(cx, cy - 1) ? 1 : 0) | (holds(cx + 1, cy) ? 2 : 0) | (holds(cx, cy + 1) ? 4 : 0) | (holds(cx - 1, cy) ? 8 : 0)
}

/**
 * Each part of a Dual grid autotile over the cells (x0, y0) to (x1, y1) of a map, all in cells
 * of the world: a piece at each corner where four cells meet, half a tile off them, from which
 * of the four hold it, cut at the map's edges (a map that touches draws its own half). `draw`
 * gets the part's place and size in the template's pixels (its first frame), then its place
 * in the world's.
 */
export function eachDualPart(
  map: { x: number; y: number; width: number; height: number },
  x0: number, y0: number, x1: number, y1: number,
  size: number,
  holds: HoldsAuto,
  draw: (sx: number, sy: number, w: number, h: number, x: number, y: number) => void,
) {
  const half = Math.floor(size / 2)
  const left = map.x * size
  const top = map.y * size
  const right = (map.x + map.width) * size
  const bottom = (map.y + map.height) * size
  for (let vy = y0; vy <= y1 + 1; vy++) {
    for (let vx = x0; vx <= x1 + 1; vx++) {
      const mask = (holds(vx - 1, vy - 1) ? 1 : 0) | (holds(vx, vy - 1) ? 2 : 0) | (holds(vx - 1, vy) ? 4 : 0) | (holds(vx, vy) ? 8 : 0)
      if (!mask) continue
      const p = dualPiece(mask)
      const px = vx * size - half
      const py = vy * size - half
      const px0 = Math.max(px, left)
      const py0 = Math.max(py, top)
      const px1 = Math.min(px + size, right)
      const py1 = Math.min(py + size, bottom)
      if (px1 > px0 && py1 > py0) draw(p.column * size + px0 - px, p.row * size + py0 - py, px1 - px0, py1 - py0, px0, py0)
    }
  }
}

/** The full piece: every corner filled, or every neighbour joined. A Dual grid cell's walls are drawn on it. */
export function fullPiece(format: AutotileFormat): Piece {
  return format === 'dual' ? dualPiece(15) : linesPiece(15)
}

/** What a piece of the template is, for the editor's guide: the corners it fills (Dual grid) or the neighbours it joins (Lines). */
export function pieceMask(format: AutotileFormat, column: number, row: number): number {
  if (format === 'lines') return row * AUTOTILE_SIZE + column
  return DUAL.findIndex((p) => p.column === column && p.row === row)
}

/** A format as tiles/<name>.json writes it, or null for none (a plain tileset). */
export function readFormat(v: unknown): AutotileFormat | null {
  return v === 'dual' || v === 'lines' ? v : null
}
