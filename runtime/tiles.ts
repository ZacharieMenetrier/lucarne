// Changing tiles while the game plays: hoed soil, an opened door, a wall blown up.
//
//   const t = tileAt(x, y, 'ground')                     // { tileset: 'farm', col: 2, row: 0, turn: 0 }
//   if (t?.tileset === 'farm' && t.col === 2) setTile(x, y, { tileset: 'farm', col: 3, row: 0 })
//   setTile(x, y, { tileset: 'water' })                  // an autotile: its pieces work themselves out
//   clearTile(x, y, 'roofs')
//
// A tile is named as the files name it: its tileset, then its column and row there (they never
// move: a tileset grows only in rows), an animation of the tileset by its name, or the
// tileset alone for its autotile. `setTile` paints as the editor's pencil does: the tile goes
// on its tileset's layer and replaces what that layer had in the cell, nothing else; only
// `clearTile` names a layer, as only the eraser chooses one. A changed cell is like any
// other: drawn, a wall by its boxes from the next move on, an autotile's neighbours redrawn.
//
// Changes live in the running game: a restart has none, and the files never see them. A map
// added (`addMap`) has its file's cells, none of the changes. A guest online is sent the
// changed cells it sees (see `editedCells` in maps.ts).

import { cellAt, changeCell, layerOfTile, tilesIn, tilesetColumns, tilesetNamed, tilesetNames, type CellTile } from './maps'
import { indexColumn, indexRow, TILESET_COLUMNS as TILESET_STRIDE } from './tilecodes'
import { layerIndex, type Layer } from './layers'
import { checkChange, checkWorld } from './phase'

/**
 * A tileset's name, as in tiles/ (`tiles/farm.png`: `'farm'`). In a game folder, lucarne.d.ts
 * lists the game's own (see server/gametypes.mjs): `'farm' | 'house' | 'water'`.
 */
export type Tileset = string

/**
 * A tile as the game names it: a tile of a tileset by its column and row there, an animation
 * of the tileset by its name, or the tileset alone for its autotile (Dual grid, Lines). `turn`
 * is how it is laid down, as on the World page: its quarter turns clockwise (0 to 3), plus 4
 * when it is mirrored left to right first; 0 if left out.
 */
export type Tile =
  | { tileset: Tileset; col: number; row: number; turn?: number }
  | { tileset: Tileset; animation: string; turn?: number }
  | { tileset: Tileset }

/** What a tile is called in an error: the call, as written. */
function call(name: string, x: number, y: number, rest: string) {
  return `${name}(${x}, ${y}${rest})`
}

/**
 * Puts a tile in the cell under a point of the world (game pixels), on its layer (its
 * tileset's, as everywhere): it replaces the tile that layer had there, and leaves the others.
 * From then on the cell is drawn and stops what its new boxes stop, as if the map had it.
 *
 *   setTile(x, y, { tileset: 'farm', col: 3, row: 0 })              // hoed soil
 *   setTile(x, y, { tileset: 'house', col: 0, row: 2, turn: 1 })    // a door, turned
 *   setTile(x, y, { tileset: 'outdoor', animation: 'torch' })
 *   setTile(x, y, { tileset: 'water' })                             // an autotile
 *
 * Throws outside every map, and for a tile its tileset does not have.
 */
export function setTile(x: number, y: number, tile: Tile): void {
  checkChange('setTile()')
  const where = (rest = '') => call('setTile', x, y, rest)
  const cell = cellIn(where(), x, y)
  const t = cellTileOf(where, tile)
  changeCell(cell.m, cell.i, t, layerOfTile(cell.m, t))
}

/**
 * Empties a layer of the cell under a point of the world (game pixels): the tile that layer had
 * there is gone, the others stay. Throws outside every map.
 */
export function clearTile(x: number, y: number, layer: Layer): void {
  checkChange('clearTile()')
  const where = call('clearTile', x, y, `, '${layer}'`)
  const l = layerIndex(layer, where)
  const cell = cellIn(where, x, y)
  changeCell(cell.m, cell.i, null, l)
}

/**
 * The tile of a layer in the cell under a point of the world (game pixels), as `setTile` takes
 * it (its `turn` always said, but for an autotile), or null when that layer has none there, or
 * outside every map.
 *
 *   const t = tileAt(x, y, 'ground')
 *   if (t && 'col' in t && t.tileset === 'farm' && t.col === 3) …   // hoed already
 */
export function tileAt(x: number, y: number, layer: Layer): Tile | null {
  checkWorld('tileAt()')
  const l = layerIndex(layer, call('tileAt', x, y, `, '${layer}'`))
  const cell = cellAt(x, y)
  if (!cell) return null
  const found = tilesIn(cell.m, cell.i).find((t) => t.layer === l)
  if (!found) return null
  const [tileset, which, turn] = found.tile
  if (which === undefined) return { tileset }
  if (typeof which === 'string') return { tileset, animation: which, turn: turn! }
  return { tileset, col: indexColumn(which), row: indexRow(which), turn: turn! }
}

/** The cell under a point, or an error saying there is no map there. */
function cellIn(where: string, x: number, y: number) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`${where}: x and y are a point of the world, in game pixels.`)
  const cell = cellAt(x, y)
  if (!cell) throw new Error(`${where}: there is no map there (mapAt(x, y) says where maps are).`)
  return cell
}

/** A tile the game named, checked, as maps keep it (see `CellTile`). */
function cellTileOf(where: (rest?: string) => string, tile: Tile): CellTile {
  if (!tile || typeof tile !== 'object' || typeof tile.tileset !== 'string') {
    throw new Error(`${where(', …')}: a tile is { tileset, col, row }, { tileset, animation }, or { tileset } for an autotile.`)
  }
  const name = tile.tileset
  const at = where(`, { tileset: '${name}', … }`)
  const t = tilesetNamed(name)
  if (!t) throw new Error(`${at}: there is no tiles/${name}.png (the tilesets: ${tilesetNames().join(', ') || 'none'}).`)
  const turn = 'turn' in tile ? tile.turn : 0
  const turned = () => {
    if (turn === undefined || turn === 0) return 0
    if (!Number.isInteger(turn) || turn < 0 || turn > 7) throw new Error(`${at}: turn is 0 to 7 (quarter turns clockwise, plus 4 when mirrored), not ${String(turn)}.`)
    return turn
  }
  if ('animation' in tile) {
    if (!t.animations.includes(tile.animation)) {
      throw new Error(`${at}: ${name} has no animation "${String(tile.animation)}" (its animations: ${t.animations.join(', ') || 'none'}).`)
    }
    return [name, tile.animation, turned()]
  }
  if ('col' in tile || 'row' in tile) {
    const { col, row } = tile as unknown as { col: unknown; row: unknown }
    const rows = t.rows ?? Infinity
    const columns = tilesetColumns(name)
    if (!Number.isInteger(col) || (col as number) < 0 || (col as number) >= columns || !Number.isInteger(row) || (row as number) < 0 || (row as number) >= rows) {
      const most = t.rows === null ? '' : `, rows 0 to ${t.rows - 1}`
      throw new Error(`${at}: ${name} has no tile at column ${String(col)}, row ${String(row)} (columns 0 to ${columns - 1}${most}).`)
    }
    return [name, (row as number) * TILESET_STRIDE + (col as number), turned()]
  }
  if (!t.autotile) throw new Error(`${at}: ${name} is no autotile: name a tile by its col and row, or an animation.`)
  if ('turn' in tile && tile.turn) throw new Error(`${at}: an autotile is never turned.`)
  return [name]
}
