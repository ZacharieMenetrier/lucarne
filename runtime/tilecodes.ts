// A tile as a map's cells hold it: one number, saying its tileset, its place in it and how it is
// turned. What maps, painting and the editor all read, and nothing else: no map, no state.

/**
 * The stride between two rows of a tileset in a tile's packed index: 256, so a tileset may be
 * any width up to 256 tiles and a tile keeps its column and row however wide its tileset is.
 * A tileset is never forced to this width: each sheet keeps its own, and its tiles are found
 * by its own column count (see `LoadedTileset.columns` in maps.ts).
 */
export const TILESET_COLUMNS = 256

/**
 * How a tile is turned on a map, 0 to 7: its quarter turns clockwise (0 to 3), plus 4 when
 * it is mirrored left to right first. Those 8 are every way a square can be laid down, so
 * one tile drawn once makes the four corners of a fence, or both sides of a path.
 */
export type Turn = number

/**
 * Where a tile's place in its tileset (`codeIndex`) holds an animation instead: from here up,
 * the place is the animation's in its map's `animations` (see `animationCode`). A tileset of
 * 512 pixels has 128 × 128 = 16384 tiles at most (4-pixel tiles), far under it.
 */
export const ANIMATION = 0xff00

/** Where a tile's place in its tileset says the cell holds its tileset's autotile (see autotiles.ts). */
export const AUTO = 0xffff

/** A cell's code for an autotile: its tileset, by its place in the map's `tilesets`. Autotiles never turn. */
export function autoCode(tileset: number): number {
  return tileset * 0x80000 + AUTO + 1
}

/** A tile mirrored left to right (a `Turn`). */
export const MIRRORED = 4

/** A turn given another quarter turn clockwise. */
export function turnRight(turn: Turn): Turn {
  return (turn & MIRRORED) | ((turn + 1) & 3)
}

/** A turn mirrored left to right, as it is seen (or top to bottom: `vertical`). */
export function turnMirrored(turn: Turn, vertical = false): Turn {
  // Mirroring what is seen undoes its quarter turns, then mirrors the tile itself:
  // the tile is mirrored first, then turned. Top to bottom is left to right, half a turn.
  return ((turn ^ MIRRORED) & MIRRORED) | (((vertical ? 2 : 0) - turn) & 3)
}

/** A tile: a cell of a tileset, by its column and row in its sheet, whatever width that is
 * (they stay put when a tileset grows), and how it is turned on the map (0 if left out). */
export interface Tile {
  tileset: string
  col: number
  row: number
  turn?: Turn
  /** An animation of the tileset instead, by its name (`col` and `row` are then 0). */
  anim?: string
  /** The tileset's autotile instead (see autotiles.ts; `col` and `row` are then 0). */
  auto?: true
}

/**
 * A tile as a map's cells hold it: a number, 0 for an empty cell. It says the tileset (by its
 * place in the map's `tilesets`), how the tile is turned, then the tile's row and column in
 * it. A cell is 4 bytes this way, where an object each took about 50: a large game's maps
 * hold a million cells.
 */
export function tileCode(tileset: number, col: number, row: number, turn: Turn = 0): number {
  return tileset * 0x80000 + turn * 0x10000 + row * TILESET_COLUMNS + col + 1
}

/** A cell's code for an animation: its tileset (by its place in the map's `tilesets`), the animation by its place in the map's `animations`, how it is turned. */
export function animationCode(tileset: number, animation: number, turn: Turn = 0): number {
  return tileset * 0x80000 + turn * 0x10000 + ANIMATION + animation + 1
}

/** The place of an animation in its map's `animations`, or -1 for a tile (code not 0). */
export function codeAnimation(code: number): number {
  const i = codeIndex(code)
  return i >= ANIMATION && i !== AUTO ? i - ANIMATION : -1
}

/** The place of a tile's tileset in its map's `tilesets` (code not 0). */
export function codeTileset(code: number): number {
  return (code - 1) >>> 19
}

/** How a tile is turned (code not 0). */
export function codeTurn(code: number): Turn {
  return ((code - 1) >>> 16) & 7
}

/** A tile's place in its tileset, row by row (`row * TILESET_COLUMNS + col`; code not 0). */
export function codeIndex(code: number): number {
  return (code - 1) & 0xffff
}

/** A tile's column in its tileset, from its place (`codeIndex`). */
export function indexColumn(index: number): number {
  return index % TILESET_COLUMNS
}

/** A tile's row in its tileset, from its place (`codeIndex`). */
export function indexRow(index: number): number {
  return Math.floor(index / TILESET_COLUMNS)
}

/** A rectangle inside a tile of `size` pixels, where it goes once the tile is turned. */
export function turnedRect<R extends { x: number; y: number; width: number; height: number }>(r: R, turn: Turn, size: number): R {
  let { x, y, width, height } = r
  if (turn & MIRRORED) x = size - x - width
  for (let i = 0; i < (turn & 3); i++) [x, y, width, height] = [size - y - height, x, height, width]
  return { ...r, x, y, width, height }
}

/**
 * A rectangle relative to a pixel's top left (an origin pixel), where it goes once turned
 * around that pixel: mirrored, the pixel stays where it is, and so it does turned. A placed
 * sprite turns this way, its frame and its box with it.
 */
export function turnedAround<R extends { x: number; y: number; width: number; height: number }>(r: R, turn: Turn): R {
  let { x, y, width, height } = r
  // Around the pixel's middle, (0.5, 0.5): mirrored, x becomes 1 - x; turned clockwise, (x, y)
  // becomes (1 - y, x).
  if (turn & MIRRORED) x = 1 - x - width
  for (let i = 0; i < (turn & 3); i++) [x, y, width, height] = [1 - y - height, x, height, width]
  return { ...r, x, y, width, height }
}
