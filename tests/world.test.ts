import { describe, expect, it } from 'vitest'
import { codesAt, eraseCell, holdsAnimation, newMap, paintCell, parseMap, reframe, renameAnimation, repairIds, serializeMap, tileOf, tilesAt, type GameMap, type Tile } from '../editor/src/map'
import { tileCode } from '../runtime/tilecodes'
import { UNDO_BYTES } from '../editor/src/history'
import { MAX_ZOOM, MIN_ZOOM, openedZoom, steppedZoom } from '../editor/src/viewport'
import { World } from '../editor/src/world/world'

/** A world of 16 px tiles for a 4 × 2 tiles screen: maps are at least 4 × 2 cells. */
function world() {
  const w = new World()
  w.tileSize = 16
  w.screen = { columns: 4, rows: 2 }
  return w
}

/** Every tile on one layer: a tile painted replaces the one there. */
const oneLayer = () => 0

/** Puts a tile in a map's cell, by its place in the cells (row by row). */
function put(m: GameMap, i: number, tile: Tile | null) {
  const x = m.x + (i % m.width)
  const y = m.y + Math.floor(i / m.width)
  if (tile) paintCell(m, x, y, tile, oneLayer)
  else eraseCell(m, x, y, null, oneLayer)
}

/** A map's cells, as codes: each cell's first tile, 0 for none. */
const cellsOf = (m: GameMap) => Array.from({ length: m.width * m.height }, (_, i) => codesAt(m, i)[0] ?? 0)

/** A map's cells, as tiles. */
const tiles = (m: GameMap) => cellsOf(m).map((code) => tileOf(m, code))

/** The tile of a world cell (its first), null for none, undefined outside the map. */
const cellAt = (m: GameMap, cx: number, cy: number) => {
  const t = tilesAt(m, cx, cy)
  return t === undefined ? undefined : (t[0] ?? null)
}

/** The world pixel in the middle of a cell. */
const at = (cx: number, cy: number) => ({ x: cx * 16 + 8, y: cy * 16 + 8 })

/** Placed actors without their ids (random), to compare where they are and what they set. */
function noIds<T extends object>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => noIds(x)) as T
  const { id: _, ...rest } = v as T & { id?: string }
  return rest as T
}

describe('map files', () => {
  it('keep tiles by tileset, column and row, one line per row', () => {
    const m = newMap('town', 2, 3, 2, 2)
    put(m, 0, { tileset: 'outdoor', col: 3, row: 1 })
    put(m, 3, { tileset: 'house', col: 0, row: 0 })
    const text = serializeMap(m)
    expect(text).toBe(
      [
        '{',
        '  "version": 1,',
        '  "x": 2, "y": 3, "width": 2, "height": 2,',
        '  "tilesets": ["house","outdoor"],',
        '  "cells": [',
        '    [1, 3, 1], null,',
        '    null, [0, 0, 0]',
        '  ]',
        '}',
        '',
      ].join('\n'),
    )
    expect(serializeMap(parseMap('town', text))).toBe(text)
    expect(tiles(parseMap('town', text))).toEqual(tiles(m))
  })

  it('keep the Frozen switch, only when it is on, and set it in one undo', () => {
    const m = newMap('crypt', 0, 0, 2, 1)
    expect(serializeMap(m)).not.toContain('frozen')
    const w = world()
    w.addMap(m)
    const saved: string[] = []
    w.onEdit = (name) => saved.push(name)
    w.setFrozen('crypt', true)
    const text = serializeMap(w.maps.get('crypt')!)
    expect(text).toContain('  "frozen": true,\n')
    expect(parseMap('crypt', text).frozen).toBe(true)
    expect(serializeMap(parseMap('crypt', text))).toBe(text)
    expect(saved).toEqual(['crypt'])
    w.undo()
    expect(w.maps.get('crypt')!.frozen).toBeUndefined()
  })

  it('keep how a tile is turned as a 4th number, only when it is', () => {
    const m = newMap('a', 0, 0, 2, 1)
    put(m, 0, { tileset: 't', col: 1, row: 2, turn: 5 })
    put(m, 1, { tileset: 't', col: 1, row: 2 })
    const text = serializeMap(m)
    expect(text).toContain('    [0, 1, 2, 5], [0, 1, 2]')
    expect(tiles(parseMap('a', text))).toEqual([{ tileset: 't', col: 1, row: 2, turn: 5 }, { tileset: 't', col: 1, row: 2 }])
    expect(tiles(parseMap('a', '{ "width": 2, "height": 1, "tilesets": ["t"], "cells": [[0, 0, 0, 8], [0, 0, 0, 1.5]] }'))).toEqual([null, null])
  })

  it('read broken cells as empty ones', () => {
    const m = parseMap('a', '{ "width": 3, "height": 1, "tilesets": ["t"], "cells": [[5, 0, 0], [0, -1, 0], [0, 1, 4096]] }')
    // A row past the tiles' places would read as an animation.
    expect(tiles(m)).toEqual([null, null, null])
  })

  it('keep their tiles in place in the world when reframed', () => {
    const m = newMap('a', 0, 0, 2, 2)
    put(m, 3, { tileset: 't', col: 0, row: 0 })
    const r = reframe(m, 1, 1, 3, 3, 16)
    expect(cellAt(r, 1, 1)).toEqual({ tileset: 't', col: 0, row: 0 })
    expect(cellsOf(r).filter(Boolean).length).toBe(1)
  })
})

describe('layers on maps', () => {
  /** Grass and flowers: the grass (tileset "g") on layer 0, the flowers ("f") on layer 1. */
  const layerOf = (t: Tile) => (t.tileset === 'f' ? 1 : 0)
  const grass = { tileset: 'g', col: 0, row: 0 }
  const flower = { tileset: 'f', col: 2, row: 0 }

  it('a tile painted replaces the one of its layer in the cell and keeps the others', () => {
    const m = newMap('a', 0, 0, 2, 1)
    expect(paintCell(m, 0, 0, grass, layerOf)).toBe(true)
    expect(paintCell(m, 0, 0, flower, layerOf)).toBe(true)
    expect(tilesAt(m, 0, 0)).toEqual([grass, flower])
    expect(paintCell(m, 0, 0, flower, layerOf)).toBe(false)
    paintCell(m, 0, 0, { tileset: 'g', col: 1, row: 0 }, layerOf)
    expect(tilesAt(m, 0, 0)).toEqual([flower, { tileset: 'g', col: 1, row: 0 }])
    expect(m.planes.length).toBe(2)
  })

  it('the eraser takes away one layer, or all of them; the planes no tile needs go', () => {
    const m = newMap('a', 0, 0, 2, 1)
    paintCell(m, 0, 0, grass, layerOf)
    paintCell(m, 0, 0, flower, layerOf)
    expect(eraseCell(m, 0, 0, 1, layerOf)).toBe(true)
    expect([tilesAt(m, 0, 0), m.planes.length]).toEqual([[grass], 1])
    expect(eraseCell(m, 0, 0, 1, layerOf)).toBe(false)
    paintCell(m, 0, 0, flower, layerOf)
    expect(eraseCell(m, 0, 0, null, layerOf)).toBe(true)
    expect(tilesAt(m, 0, 0)).toEqual([])
  })

  it('a cell with more than one tile is saved as a list, and read back', () => {
    const m = newMap('a', 0, 0, 2, 1)
    paintCell(m, 0, 0, grass, layerOf)
    paintCell(m, 0, 0, flower, layerOf)
    paintCell(m, 1, 0, grass, layerOf)
    const text = serializeMap(m)
    expect(text).toContain('    [[1, 0, 0], [0, 2, 0]], [1, 0, 0]')
    const back = parseMap('a', text)
    expect(tilesAt(back, 0, 0)).toEqual([grass, flower])
    expect(serializeMap(back)).toBe(text)
  })

  it('the World page paints each tile on its layer, erases the layer chosen, and the eyedropper goes down the cell', () => {
    const w = world()
    w.layers = ['ground', 'details']
    w.tileLayer = (tileset) => (tileset === 'f' ? 1 : 0)
    w.addMap(newMap('a', 0, 0, 4, 2))
    for (const t of [grass, flower]) {
      w.setBrush({ ...t, w: 1, h: 1, turn: 0 })
      w.down(at(0, 0))
      w.up(at(0, 0))
    }
    expect(tilesAt(w.maps.get('a')!, 0, 0)).toEqual([grass, flower])
    w.setTool('picker')
    w.down(at(0, 0))
    w.up(at(0, 0))
    expect([w.brush?.tileset, w.tool]).toEqual(['f', 'pencil'])
    // The eyedropper again on the same cell: the tile under it.
    w.setTool('picker')
    w.down(at(0, 0))
    w.up(at(0, 0))
    expect(w.brush?.tileset).toBe('g')
    w.setTool('eraser')
    w.setEraseLayer(1)
    w.down(at(0, 0))
    w.up(at(0, 0))
    expect(tilesAt(w.maps.get('a')!, 0, 0)).toEqual([grass])
    w.undo()
    w.setEraseLayer(null)
    w.down(at(0, 0))
    w.up(at(0, 0))
    expect(tilesAt(w.maps.get('a')!, 0, 0)).toEqual([])
  })
})

describe('animations on maps', () => {
  it('are saved by name, turned or not, and renamed on the maps', () => {
    const m = newMap('a', 0, 0, 2, 1)
    put(m, 0, { tileset: 't', col: 0, row: 0, anim: 'torch' })
    put(m, 1, { tileset: 't', col: 0, row: 0, anim: 'torch', turn: 4 })
    const text = serializeMap(m)
    expect(text).toContain('    [0, "torch"], [0, "torch", 4]')
    const back = parseMap('a', text)
    expect(tiles(back)).toEqual([{ tileset: 't', col: 0, row: 0, anim: 'torch' }, { tileset: 't', col: 0, row: 0, anim: 'torch', turn: 4 }])
    expect(holdsAnimation(back, 't', 'torch')).toBe(true)
    expect(renameAnimation(back, 't', 'torch', 'flame')).toBe(true)
    expect(serializeMap(back)).toContain('    [0, "flame"], [0, "flame", 4]')
    expect(holdsAnimation(back, 't', 'torch')).toBe(false)
  })

  it('are put down by the pencil, on their first frame\'s layer, and picked by the eyedropper', () => {
    const w = world()
    w.layers = ['ground', 'details']
    w.tileLayer = (_, col) => (col === 3 ? 1 : 0)
    w.animationOf = (_, name) => (name === 'torch' ? { name, fps: 8, frames: [{ column: 3, row: 0 }, { column: 4, row: 0 }] } : null)
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.setBrush({ tileset: 't', col: 0, row: 0, w: 1, h: 1, turn: 0 })
    w.down(at(0, 0))
    w.up(at(0, 0))
    w.setBrush({ tileset: 't', col: 0, row: 0, w: 1, h: 1, turn: 0, anim: 'torch' })
    w.down(at(0, 0))
    w.up(at(0, 0))
    // Over the ground tile: the torch is on the details layer.
    expect(tilesAt(w.maps.get('a')!, 0, 0)).toEqual([{ tileset: 't', col: 0, row: 0 }, { tileset: 't', col: 0, row: 0, anim: 'torch' }])
    w.setBrush(null)
    w.setTool('picker')
    w.down(at(0, 0))
    w.up(at(0, 0))
    expect(w.brush).toEqual({ tileset: 't', col: 0, row: 0, w: 1, h: 1, turn: 0, anim: 'torch' })
  })
})

describe('autotiles on maps', () => {
  it('are saved as their tileset alone', () => {
    const m = newMap('a', 0, 0, 2, 1)
    put(m, 1, { tileset: 'grass', col: 0, row: 0, auto: true })
    expect(serializeMap(m)).toContain('    null, [0]')
    expect(tiles(parseMap('a', serializeMap(m)))).toEqual([null, { tileset: 'grass', col: 0, row: 0, auto: true }])
  })

  it('are put down whole, never turned; the pencil\'s preview counts as one, and the cells outside the maps as the one next to them', () => {
    const w = world()
    w.tilesetFormat = (name) => (name === 'fence' ? 'lines' : null)
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.setBrush({ tileset: 'fence', col: 0, row: 0, w: 1, h: 1, turn: 1, auto: true })
    w.down(at(1, 0))
    w.up(at(1, 0))
    const m = w.maps.get('a')!
    expect(tilesAt(m, 1, 0)).toEqual([{ tileset: 'fence', col: 0, row: 0, auto: true }])
    expect(w.holdsAuto(m, 'fence', 1, 0)).toBe(true)
    // Above the map: the cell next to it.
    expect(w.holdsAuto(m, 'fence', 1, -3)).toBe(true)
    expect(w.holdsAuto(m, 'fence', 2, 0)).toBe(false)
    w.move(at(2, 0))
    expect(w.autoPreview).toEqual({ map: 'a', x: 2, y: 0, tileset: 'fence' })
    expect(w.holdsAuto(m, 'fence', 2, 0)).toBe(true)
  })
})

describe('the Fill tool', () => {
  it('fills the cells joined that hold the same on the pencil\'s layer, keeping the other layers', () => {
    const w = world()
    w.layers = ['ground', 'details']
    w.tileLayer = (tileset) => (tileset === 'f' ? 1 : 0)
    w.addMap(newMap('a', 0, 0, 4, 2))
    const m = () => w.maps.get('a')!
    // A wall of stone down column 2, a flower at (0, 0).
    for (const y of [0, 1]) paintCell(m(), 2, y, { tileset: 's', col: 0, row: 0 }, w.layerOf)
    paintCell(m(), 0, 0, { tileset: 'f', col: 0, row: 0 }, w.layerOf)
    w.setBrush({ tileset: 'g', col: 0, row: 0, w: 1, h: 1, turn: 0 })
    w.setTool('fill')
    w.down(at(1, 1))
    w.up(at(1, 1))
    const g = { tileset: 'g', col: 0, row: 0 }
    expect([0, 1].map((y) => [0, 1, 2, 3].map((x) => tilesAt(m(), x, y)!.map((t) => t.tileset).sort().join('+')))).toEqual([
      ['f+g', 'g', 's', ''],
      ['g', 'g', 's', ''],
    ])
    expect(tilesAt(m(), 1, 0)).toEqual([g])
    w.undo()
    expect(tilesAt(m(), 1, 0)).toEqual([])
  })
})

describe('the Rectangle tool', () => {
  it('paints the cells dragged across inside the map, gives back what it no longer covers, and is one undo', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    const m = () => w.maps.get('a')!
    paintCell(m(), 0, 0, { tileset: 's', col: 0, row: 0 }, w.layerOf)
    w.setBrush({ tileset: 'g', col: 0, row: 0, w: 1, h: 1, turn: 0 })
    w.setTool('rect')
    w.down(at(2, 1))
    w.move(at(0, 0))
    expect(w.paintRect).toEqual({ x: 0, y: 0, w: 3, h: 2 })
    expect(cellAt(m(), 0, 0)).toEqual({ tileset: 'g', col: 0, row: 0 })
    // Smaller, then past the map's edge: the cell it left has its stone back.
    w.move(at(1, 0))
    w.move(at(9, -3))
    expect(w.paintRect).toEqual({ x: 2, y: 0, w: 2, h: 2 })
    w.up(at(9, -3))
    expect([0, 1].map((y) => [0, 1, 2, 3].map((x) => cellAt(m(), x, y)?.tileset ?? null))).toEqual([
      ['s', null, 'g', 'g'],
      [null, null, 'g', 'g'],
    ])
    expect(w.paintRect).toBeNull()
    w.undo()
    expect(cellAt(m(), 2, 0)).toBeNull()
    expect(cellAt(m(), 0, 0)).toEqual({ tileset: 's', col: 0, row: 0 })
  })

  it('repeats a block of tiles from the cell pressed', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.layers = ['ground', 'details']
    w.tileLayer = (tileset) => (tileset === 'flower' ? 1 : 0)
    const m = w.maps.get('a')!
    const flower = { tileset: 'flower', col: 0, row: 0 }
    paintCell(m, 1, 0, flower, w.layerOf)
    w.setBrush({ tileset: 't', col: 0, row: 0, w: 2, h: 1, turn: 0 })
    w.setTool('rect')
    w.down(at(2, 0))
    // The release can reach a different cell before another move event arrives.
    w.up(at(1, 1))
    expect([0, 1].map((y) => [0, 1, 2, 3].map((x) => tilesAt(m, x, y)?.find((tile) => tile.tileset === 't')?.col ?? null))).toEqual([
      [null, 1, 0, null],
      [null, 1, 0, null],
    ])
    expect(tilesAt(m, 1, 0)).toContainEqual(flower)
  })

  it('ends a cancelled pointer at the last preview', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.setBrush({ tileset: 'g', col: 0, row: 0, w: 1, h: 1, turn: 0 })
    w.setTool('rect')
    w.down(at(0, 0))
    w.move(at(1, 0))
    w.up({ ...at(3, 1), cancelled: true })
    expect(tiles(w.maps.get('a')!).map((tile) => tile?.tileset ?? null)).toEqual(['g', 'g', null, null, null, null, null, null])
  })
})

describe('world editor', () => {
  it('stamps the picked block of tiles where the pointer is, then undoes it', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    const edited: string[] = []
    w.onEdit = (n) => edited.push(n)
    w.setBrush({ tileset: 't', col: 2, row: 5, w: 2, h: 1, turn: 0 })
    w.down(at(1, 0))
    w.up(at(1, 0))
    const m = () => w.maps.get('a')!
    expect(tiles(m()).slice(0, 4)).toEqual([null, { tileset: 't', col: 2, row: 5 }, { tileset: 't', col: 3, row: 5 }, null])
    expect(edited).toEqual(['a'])
    w.undo()
    expect(cellsOf(m()).every((c) => c === 0)).toBe(true)
    w.redo()
    expect(cellAt(m(), 2, 0)).toEqual({ tileset: 't', col: 3, row: 5 })
  })

  it('paints every cell along a drag, and erases', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.setBrush({ tileset: 't', col: 0, row: 0, w: 1, h: 1, turn: 0 })
    w.down(at(0, 1))
    w.move(at(3, 1))
    w.up(at(3, 1))
    expect(cellsOf(w.maps.get('a')!).slice(4).every(Boolean)).toBe(true)
    w.setTool('eraser')
    w.down(at(2, 1))
    w.up(at(2, 1))
    expect(cellAt(w.maps.get('a')!, 2, 1)).toBe(null)
  })

  it('repeats a block whole along a drag, on a grid of its size from where it started', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 6, 2))
    w.setBrush({ tileset: 't', col: 1, row: 0, w: 2, h: 1, turn: 0 })
    w.down(at(0, 0))
    w.move(at(4, 0))
    w.up(at(4, 0))
    expect(tiles(w.maps.get('a')!).slice(0, 6).map((c) => c?.col ?? null)).toEqual([1, 2, 1, 2, 1, 2])
  })

  it('stamps a turned block turned as a whole: each tile, and their places', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    // Two tiles side by side, a quarter turn clockwise: the left one goes on top.
    w.setBrush({ tileset: 't', col: 2, row: 5, w: 2, h: 1, turn: 0 })
    w.turnBrush()
    expect(w.brushSize).toEqual({ w: 1, h: 2 })
    w.down(at(1, 0))
    w.up(at(1, 0))
    const m = w.maps.get('a')!
    expect(cellAt(m, 1, 0)).toEqual({ tileset: 't', col: 2, row: 5, turn: 1 })
    expect(cellAt(m, 1, 1)).toEqual({ tileset: 't', col: 3, row: 5, turn: 1 })
    // Mirrored left to right instead: the right one goes on the left.
    w.setBrush({ tileset: 't', col: 2, row: 5, w: 2, h: 1, turn: 0 })
    w.mirrorBrush(false)
    w.down(at(2, 1))
    w.up(at(2, 1))
    expect(cellAt(m, 2, 1)).toEqual({ tileset: 't', col: 3, row: 5, turn: 4 })
    expect(cellAt(m, 3, 1)).toEqual({ tileset: 't', col: 2, row: 5, turn: 4 })
    // Turning a tile in place is a change: undone.
    w.setBrush({ tileset: 't', col: 3, row: 5, w: 1, h: 1, turn: 0 })
    w.down(at(3, 1))
    w.up(at(3, 1))
    expect(cellAt(m, 3, 1)).toEqual({ tileset: 't', col: 3, row: 5 })
    w.undo()
    expect(cellAt(w.maps.get('a')!, 3, 1)).toEqual({ tileset: 't', col: 2, row: 5, turn: 4 })
  })

  it('picks a turned tile with its turn', () => {
    const w = world()
    const m = newMap('a', 0, 0, 4, 2)
    put(m, 0, { tileset: 't', col: 1, row: 1, turn: 3 })
    w.addMap(m)
    w.setTool('picker')
    w.down(at(0, 0))
    w.up(at(0, 0))
    expect(w.brush).toEqual({ tileset: 't', col: 1, row: 1, w: 1, h: 1, turn: 3 })
  })

  it('picks the tile under the pointer with the eyedropper', () => {
    const w = world()
    const m = newMap('a', 0, 0, 4, 2)
    put(m, 5, { tileset: 't', col: 7, row: 1 })
    w.addMap(m)
    w.setTool('picker')
    w.down(at(1, 1))
    w.up(at(1, 1))
    expect(w.brush).toEqual({ tileset: 't', col: 7, row: 1, w: 1, h: 1, turn: 0 })
    expect([w.mode, w.tool]).toEqual(['tiles', 'pencil'])
  })

  it('moves maps in the Maps mode, by whole cells, never onto another one', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.addMap(newMap('b', 10, 0, 4, 2))
    // With Select, a drag inside it only draws a box.
    w.setMode('objects')
    w.setTool('select')
    w.down(at(0, 0))
    w.move(at(2, 0))
    w.up(at(2, 0))
    expect(w.maps.get('a')!.x).toBe(0)
    // In the Maps mode, a press selects the map under it (its corners show) and drags it.
    w.setMode('maps')
    expect(w.tool).toBeNull()
    w.down(at(0, 0))
    expect([w.selectedMap, w.resizable()]).toEqual(['a', ['a']])
    w.move({ x: at(0, 0).x + 37, y: at(0, 0).y })
    w.move({ x: at(0, 0).x + 37, y: at(0, 0).y })
    expect(w.maps.get('a')!.x).toBe(2)
    // Dropped on b: pushed to the closest free place, touching it (just above it).
    w.move({ x: at(0, 0).x + 10 * 16, y: at(0, 0).y })
    expect(w.placeBlocked).toBe(true)
    w.up(at(10, 0))
    const a = w.maps.get('a')!
    expect([a.x, a.y]).toEqual([10, -2])
    w.undo()
    expect(w.maps.get('a')!.x).toBe(0)
    // A press on no map selects nothing.
    w.down(at(30, 30))
    w.up(at(30, 30))
    expect(w.selectedMap).toBeNull()
  })

  it('resizes maps from any corner, never below one screen, the tiles staying in place', () => {
    const w = world()
    const m = newMap('a', 0, 0, 6, 3)
    put(m, 0, { tileset: 't', col: 0, row: 0 })
    w.addMap(m)
    w.selectMap('a')
    // The north-west corner, 2 cells up and left: the map grows that way.
    w.startResize('a', 'nw', { x: 0, y: 0 })
    w.move({ x: -32, y: -32 })
    w.up({ x: -32, y: -32 })
    let a = w.maps.get('a')!
    expect([a.x, a.y, a.width, a.height]).toEqual([-2, -2, 8, 5])
    expect(cellAt(a, 0, 0)).toEqual({ tileset: 't', col: 0, row: 0 })
    // The south-east corner, far in: it stops at one screen (4 × 2 cells).
    w.startResize('a', 'se', { x: 6 * 16, y: 3 * 16 })
    w.move({ x: -500, y: -500 })
    w.up({ x: -500, y: -500 })
    a = w.maps.get('a')!
    expect([a.x, a.y, a.width, a.height]).toEqual([-2, -2, 4, 2])
  })

  it('renames a tileset in every map, and knows which maps use one', () => {
    const w = world()
    const m = newMap('a', 0, 0, 4, 2)
    put(m, 0, { tileset: 'old', col: 0, row: 0 })
    w.addMap(m)
    w.addMap(newMap('b', 10, 0, 4, 2))
    expect(w.mapsUsing('old')).toEqual(['a'])
    expect(w.renameTileset('old', 'new')).toEqual(['a'])
    expect(w.mapsUsing('new')).toEqual(['a'])
    expect(w.mapsUsing('old')).toEqual([])
  })

  it('forgets the oldest strokes on a big map past the undo memory, the newest undone right', () => {
    const w = world()
    const m = newMap('big', 0, 0, 1024, 1024)
    m.tilesets = ['t']
    m.planes[0].fill(tileCode(0, 0, 0))
    w.addMap(m)
    const strokes = 20
    for (let i = 0; i < strokes; i++) {
      w.setBrush({ tileset: 't', col: 0, row: i + 1, w: 1, h: 1, turn: 0 })
      w.down(at(i, 0))
      w.up(at(i, 0))
    }
    let kept = 0
    while (w.canUndo) {
      w.undo()
      kept++
    }
    // Each stroke keeps two copies of a million cells, 8 MB: a few fit, not all.
    expect(kept).toBeGreaterThan(1)
    expect(kept).toBeLessThan(strokes)
    expect(kept * 8e6).toBeLessThan(UNDO_BYTES * 1.1)
    // The strokes forgotten stay; those kept are undone.
    const cell = (i: number) => cellAt(w.maps.get('big')!, i, 0)!.row
    expect(cell(strokes - kept - 1)).toBe(strokes - kept)
    expect(cell(strokes - kept)).toBe(0)
    expect(cell(strokes - 1)).toBe(0)
  })
})

describe('actors on maps', () => {
  it('are saved after the cells, one line each, their own values after their feet, and read back', () => {
    const m = newMap('town', 0, 0, 2, 1)
    m.actors.push(
      { actor: 'villager', x: 8, y: 16, values: { shy: true, lines: ['Nice weather.', 'Bye.'] } },
      { actor: 'chest', x: 24, y: 8, values: {} },
    )
    const text = serializeMap(m)
    expect(text).toContain(
      ['  "cells": [', '    null, null', '  ],', '  "actors": [',
        '    { "actor": "villager", "x": 8, "y": 16, "lines": ["Nice weather.", "Bye."], "shy": true },',
        '    { "actor": "chest", "x": 24, "y": 8 }', '  ]', '}'].join('\n'),
    )
    expect(serializeMap(parseMap('town', text))).toBe(text)
    expect(tiles(parseMap('town', text))).toEqual(tiles(m))
    // A map without actors has no "actors".
    expect(serializeMap(newMap('a', 0, 0, 1, 1))).not.toContain('actors')
  })

  it('leave out broken actors when read', () => {
    const m = parseMap('a', '{ "width": 2, "height": 1, "actors": [{ "actor": "a", "x": 1, "y": 2 }, { "x": 1, "y": 2 }, { "actor": "b", "x": -4, "y": 2 }, null] }')
    expect(m.actors).toEqual([{ actor: 'a', x: 1, y: 2, values: {} }])
  })

  it('keep their own values, set with undo, and each copy its own', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    const v = { actor: 'villager', x: 24, y: 16, values: { lines: ['Hi.'] } as Record<string, unknown> }
    w.maps.get('a')!.actors.push(v)
    w.setMode('objects')
    w.selection = new Set([v])
    w.setValue('lines', ['Hello.'])
    w.setValue('lines', ['Hello.']) // The same value: nothing to undo.
    expect(v.values).toEqual({ lines: ['Hello.'] })
    // Undo brings the value back, and keeps the actor it was set on selected.
    w.undo()
    const back = w.maps.get('a')!.actors
    expect(back.map((t) => t.values)).toEqual([{ lines: ['Hi.'] }])
    expect([...w.selection]).toEqual([back[0]])
    // Cleared: it takes its actor file's value again.
    w.setValue('lines', undefined)
    expect(back[0].values).toEqual({})
    w.setValue('lines', ['Hello.'])
    w.duplicate()
    const copy = w.maps.get('a')!.actors[1]
    expect(copy.values).toEqual({ lines: ['Hello.'] })
    ;(copy.values.lines as string[]).push('More.')
    expect(back[0].values.lines).toEqual(['Hello.'])
  })

  it('follow a text renamed, in the undo too, where they say it and nowhere else', () => {
    const w = world()
    w.textVariables = (actor) => (actor === 'guard' ? ['says'] : [])
    w.addMap(newMap('a', 0, 0, 4, 2))
    const guard = { actor: 'guard', x: 24, y: 16, values: { says: 'halt', mode: 'halt' } }
    w.maps.get('a')!.actors.push(guard, { actor: 'chest', x: 8, y: 16, values: { says: 'halt' } })
    w.setMode('objects')
    w.selection = new Set([guard])
    w.setValue('says', 'bye')
    expect([w.mapsSaying('bye'), w.mapsSaying('halt')]).toEqual([['a'], []])
    expect(w.renameText('halt', 'stop')).toEqual([])
    w.undo()
    expect(w.maps.get('a')!.actors.map((t) => t.values)).toEqual([{ says: 'stop', mode: 'halt' }, { says: 'halt' }])
    expect(w.renameText('stop', 'halt')).toEqual(['a'])
  })

  it('stay in place in the world when a map is reframed, and the ones left outside go', () => {
    const m = newMap('a', 0, 0, 4, 2)
    m.actors.push({ actor: 'A', x: 40, y: 16, values: {} }, { actor: 'B', x: 8, y: 16, values: {} })
    const r = reframe(m, 2, 0, 2, 2, 16)
    expect(r.actors).toEqual([{ actor: 'A', x: 8, y: 16, values: {} }])
  })

  it('are placed on the half tile under the pointer, standing on it', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.addMap(newMap('b', 4, 0, 4, 2))
    const edited: string[] = []
    w.onEdit = (n) => edited.push(n)
    w.setPlacing('Villager')
    expect([w.mode, w.tool]).toEqual(['objects', 'pencil'])
    w.down({ x: 21, y: 3 })
    w.up({ x: 21, y: 3 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([{ actor: 'Villager', x: 24, y: 8, values: {} }])
    // In the second map: from its own top left. The new one is the selection.
    w.down({ x: 70, y: 20 })
    w.up({ x: 70, y: 20 })
    expect(noIds(w.maps.get('b')!.actors)).toEqual([{ actor: 'Villager', x: 8, y: 24, values: {} }])
    expect([...w.selection]).toEqual(w.maps.get('b')!.actors)
    expect(edited).toEqual(['a', 'b'])
    w.undo()
    expect(noIds(w.maps.get('b')!.actors)).toEqual([])
  })

  it('are left alone while painting: the mode says what the eraser works on, and keeps its tool', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    const t = { actor: 'A', x: 8, y: 16, values: {} }
    w.maps.get('a')!.actors.push(t)
    w.setBrush({ tileset: 't', col: 0, row: 0, w: 1, h: 1, turn: 0 })
    expect([w.mode, w.tool, w.painting]).toEqual(['tiles', 'pencil', true])
    // Painted under the actor: it is not grabbed, nor selected.
    w.down(at(0, 0))
    w.up(at(0, 0))
    expect(cellAt(w.maps.get('a')!, 0, 0)).toEqual({ tileset: 't', col: 0, row: 0 })
    expect(w.selection.size).toBe(0)
    // The eraser takes the tile, and leaves the actor.
    w.setTool('eraser')
    w.down(at(0, 0))
    w.up(at(0, 0))
    expect([cellAt(w.maps.get('a')!, 0, 0), w.maps.get('a')!.actors]).toEqual([null, [t]])
    // In the Objects mode, which has its own tool, the eraser takes the actor, and leaves the tiles.
    w.setMode('objects')
    expect([w.tool, w.painting]).toEqual(['select', false])
    w.setTool('eraser')
    w.down({ x: 8, y: 8 })
    w.up({ x: 8, y: 8 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([])
    // Each mode is found with the tool it was left with, and has only its own.
    w.setTool('picker')
    w.setMode('tiles')
    expect(w.tool).toBe('eraser')
    w.setTool('select')
    expect(w.tool).toBe('eraser')
    w.setMode('objects')
    w.setTool('fill')
    expect(w.tool).toBe('picker')
  })

  it('stay selected in the Maps mode, to set their values, and not while painting', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    const t = { actor: 'A', x: 24, y: 16, values: {} }
    w.maps.get('a')!.actors.push(t)
    w.setMode('objects')
    w.selectAll()
    w.setMode('maps')
    expect([...w.selection]).toEqual([t])
    w.setMode('tiles')
    expect(w.hasSelection).toBe(false)
    // Nor can they be selected or pasted there, unseen.
    w.selectAll()
    expect(w.hasSelection).toBe(false)
    // A map stays selected in its mode alone: Delete would take it away from another.
    w.selectMap('a')
    expect([w.mode, w.selectedMap]).toEqual(['maps', 'a'])
    w.setMode('objects')
    expect([w.selectedMap, w.resizable()]).toEqual([null, []])
  })

  it('are grabbed by the pencil holding an actor, a new one held until let go, and selected', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 4))
    w.setPlacing('Cat')
    // Put down and dragged at once: it lands where let go, selected, in one undo.
    w.down({ x: 21, y: 8 })
    w.move({ x: 53, y: 24 })
    w.up({ x: 53, y: 24 })
    const [cat] = w.maps.get('a')!.actors
    expect(noIds(cat)).toEqual({ actor: 'Cat', x: 56, y: 24, values: {} })
    expect([...w.selection]).toEqual([cat])
    // A press on it drags it, rather than putting another down.
    w.down({ x: 56, y: 16 })
    w.move({ x: 24, y: 16 })
    w.up({ x: 24, y: 16 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([{ actor: 'Cat', x: 24, y: 24, values: {} }])
    w.undo()
    w.undo()
    expect(noIds(w.maps.get('a')!.actors)).toEqual([])
  })

  it('never react in the Maps mode, which moves the map under them; a map from the list enters it', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    const t = { actor: 'A', x: 24, y: 16, values: {} }
    w.maps.get('a')!.actors.push(t)
    w.setMode('objects')
    w.setTool('select')
    // A drag on the ground draws a box, it never moves the map.
    w.down(at(3, 0))
    w.move(at(3, 1))
    w.up(at(3, 1))
    expect([w.maps.get('a')!.x, w.maps.get('a')!.y]).toEqual([0, 0])
    // Selected from the list, the Maps mode takes over: a drag, even on the actor, moves it.
    w.select([t])
    w.selectMap('a')
    expect([w.mode, w.selection.size]).toEqual(['maps', 0])
    w.down({ x: 24, y: 16 + 8 })
    w.move({ x: 24 + 32, y: 16 + 8 + 16 })
    w.up({ x: 24 + 32, y: 16 + 8 + 16 })
    expect([w.maps.get('a')!.x, w.maps.get('a')!.y]).toEqual([2, 1])
    expect([w.selectedMap, w.selection.size]).toEqual(['a', 0])
    // With Select, a press on the actor selects it instead.
    w.setMode('objects')
    w.setTool('select')
    w.down({ x: 2 * 16 + 24, y: 16 + 8 })
    w.up({ x: 2 * 16 + 24, y: 16 + 8 })
    expect([w.selectedMap, [...w.selection]]).toEqual([null, [t]])
    w.selectMap('a')
    w.renameMap('a', 'b')
    expect(w.selectedMap).toBe('b')
    w.removeMap('b')
    expect(w.selectedMap).toBeNull()
  })

  it('are dragged together, into another map too, in one undo', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.addMap(newMap('b', 4, 0, 4, 2))
    const a = { actor: 'A', x: 24, y: 16, values: {} }
    const b = { actor: 'B', x: 40, y: 16, values: {} }
    w.maps.get('a')!.actors.push(a, b)
    w.setMode('objects')
    w.setTool('select')
    w.down({ x: 28, y: 10 })
    w.up({ x: 28, y: 10 })
    w.shift = true
    w.down({ x: 42, y: 10 })
    w.up({ x: 42, y: 10 })
    w.shift = false
    expect(w.selection).toEqual(new Set([a, b]))
    // Grabbed by A's picture (a tile above its feet), moved 16 pixels right: still in a.
    w.down({ x: 28, y: 10 })
    w.move({ x: 44, y: 10 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([{ actor: 'A', x: 40, y: 16, values: {} }, { actor: 'B', x: 56, y: 16, values: {} }])
    // 48 pixels right: both cross into b.
    w.move({ x: 76, y: 10 })
    // Further right, B would leave every map: neither moves.
    w.move({ x: 120, y: 10 })
    w.up({ x: 120, y: 10 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([])
    expect(noIds(w.maps.get('b')!.actors)).toEqual([{ actor: 'A', x: 8, y: 16, values: {} }, { actor: 'B', x: 24, y: 16, values: {} }])
    w.undo()
    expect(noIds(w.maps.get('a')!.actors)).toEqual([{ actor: 'A', x: 24, y: 16, values: {} }, { actor: 'B', x: 40, y: 16, values: {} }])
    expect(noIds(w.maps.get('b')!.actors)).toEqual([])
    w.redo()
    expect(w.maps.get('b')!.actors).toHaveLength(2)
  })

  it('are hit by their picture, the one in front first, and deleted', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.actorBounds = (type) => (type === 'Tall' ? { x: -4, y: -30, w: 8, h: 30 } : null)
    const tall = { actor: 'Tall', x: 16, y: 32, values: {} }
    const small = { actor: 'A', x: 16, y: 16, values: {} }
    w.maps.get('a')!.actors.push(tall, small)
    // Where both are, the lower one (Tall's feet are lower) is in front, as in the game.
    expect(w.actorAt({ x: 17, y: 10 })).toBe(tall)
    expect(w.actorAt({ x: 10, y: 10 })).toBe(small)
    expect(w.actorAt({ x: 40, y: 20 })).toBe(null)
    w.setMode('objects')
    w.setTool('select')
    w.down({ x: 17, y: 20 })
    w.up({ x: 17, y: 20 })
    w.deleteSelection()
    expect(noIds(w.maps.get('a')!.actors)).toEqual([small])
    w.undo()
    expect(w.maps.get('a')!.actors).toHaveLength(2)
  })

  it('are selected with a box, Shift adding to the selection', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 2))
    const [a, b, c] = [8, 40, 100].map((x) => ({ actor: 'A', x, y: 16, values: {} }))
    w.maps.get('a')!.actors.push(a, b, c)
    w.setMode('objects')
    w.setTool('select')
    w.down({ x: 0, y: 30 })
    w.move({ x: 34, y: 5 })
    expect(w.selectBox).toEqual({ x: 0, y: 5, w: 34, h: 25 })
    w.up({ x: 34, y: 5 })
    expect(w.selection).toEqual(new Set([a, b]))
    w.shift = true
    w.down({ x: 120, y: 30 })
    w.move({ x: 95, y: 5 })
    w.up({ x: 95, y: 5 })
    expect(w.selection).toEqual(new Set([a, b, c]))
    // A click on the ground clears it.
    w.shift = false
    w.down({ x: 60, y: 30 })
    w.up({ x: 60, y: 30 })
    expect(w.selection.size).toBe(0)
  })

  it('are nudged, copied, pasted and duplicated', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 4))
    w.addMap(newMap('b', 8, 0, 8, 4))
    w.maps.get('a')!.actors.push({ actor: 'A', x: 16, y: 32, values: {} }, { actor: 'B', x: 32, y: 48, values: {} })
    w.setMode('objects')
    w.selectAll()
    w.nudge(8, -8)
    expect(noIds(w.maps.get('a')!.actors)).toEqual([{ actor: 'A', x: 24, y: 24, values: {} }, { actor: 'B', x: 40, y: 40, values: {} }])
    w.copy()
    // At the pointer, in the other map, keeping their places to each other.
    w.move({ x: 160, y: 16 })
    w.paste()
    expect(noIds(w.maps.get('b')!.actors)).toEqual([{ actor: 'A', x: 32, y: 16, values: {} }, { actor: 'B', x: 48, y: 32, values: {} }])
    expect(w.selection).toEqual(new Set(w.maps.get('b')!.actors))
    // Duplicated: one step aside, and selected.
    w.leave()
    w.duplicate()
    expect(noIds(w.maps.get('b')!.actors.slice(2))).toEqual([{ actor: 'A', x: 40, y: 24, values: {} }, { actor: 'B', x: 56, y: 40, values: {} }])
    expect(w.selection.size).toBe(2)
    w.undo()
    expect(w.maps.get('b')!.actors).toHaveLength(2)
  })

  it('are pasted beside where they were copied when the pointer is on no map, one step further each time', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 8))
    // The lower one first: what is copied starts from the highest and the leftmost, two different ones.
    w.maps.get('a')!.actors.push({ actor: 'A', x: 16, y: 48, values: {} }, { actor: 'B', x: 40, y: 32, values: {} })
    w.setMode('objects')
    w.selectAll()
    w.copy()
    w.paste()
    w.paste()
    const at = () => w.maps.get('a')!.actors.slice(2).map((t) => `${t.actor} ${t.x},${t.y}`).sort()
    expect(at()).toEqual(['A 24,56', 'A 32,64', 'B 48,40', 'B 56,48'])
    // Copied again: from the first step again.
    w.undo()
    w.undo()
    w.selectAll()
    w.copy()
    w.paste()
    expect(at()).toEqual(['A 24,56', 'B 48,40'])
  })

  it('are copied, pasted, duplicated and nudged by the hundred thousand', () => {
    // More than a browser takes as arguments to one call (65,536 in Safari): nothing may
    // spread the selection into a call.
    const w = world()
    for (let m = 0; m < 20; m++) {
      const map = newMap(`m${m}`, m * 64, 0, 64, 64)
      for (let i = 0; i < 8000; i++) map.actors.push({ actor: 'A', x: 8 + (i % 120) * 8, y: 8 + Math.floor(i / 120) * 8, values: {} })
      w.addMap(map)
    }
    w.setMode('objects')
    w.selectAll()
    expect(w.selection.size).toBe(160000)
    w.copy()
    w.paste()
    expect(w.selection.size).toBe(160000)
    w.duplicate()
    const count = () => [...w.maps.values()].reduce((n, m) => n + m.actors.length, 0)
    expect(count()).toBe(480000)
    const first = w.maps.get('m0')!.actors[0]
    const x = first.x
    w.selectAll()
    w.nudge(8, 0)
    expect(w.maps.get('m0')!.actors[0].x).toBe(x + 8)
    // The nudge alone is past what undo keeps (UNDO_BYTES): it is kept, the older steps go.
    w.undo()
    expect(w.maps.get('m0')!.actors[0].x).toBe(x)
  }, 60_000)

  it('snap to half tiles by the frame of their sprite, whatever their feet', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 4))
    // A 16 × 16 sprite with its origin at (7, 14): the feet are not on any grid line.
    w.actorFrame = (type) => (type === 'Hero' ? { x: -7, y: -14, w: 16, h: 16 } : type === 'Boss' ? { x: -16, y: -31, w: 32, h: 32 } : null)
    w.actorBounds = w.actorFrame
    w.setPlacing('Hero')
    // The pointer holds the frame by the middle: near a cell's middle, it fills that cell.
    w.down({ x: 40, y: 24 })
    w.up({ x: 40, y: 24 })
    w.down({ x: 74, y: 42 })
    w.up({ x: 74, y: 42 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([{ actor: 'Hero', x: 39, y: 30, values: {} }, { actor: 'Hero', x: 71, y: 46, values: {} }])
    // Its frame on half tiles, wherever the pointer holds it.
    w.setPlacing('Boss')
    w.down({ x: 102, y: 30 })
    w.up({ x: 102, y: 30 })
    expect(noIds(w.maps.get('a')!.actors[2])).toEqual({ actor: 'Boss', x: 104, y: 47, values: {} })
    // Dragged, the actor held snaps by its frame, and the others keep their places to it.
    w.setMode('objects')
    w.setTool('select')
    w.selectAll()
    w.down({ x: 40, y: 25 })
    w.move({ x: 53, y: 22 })
    w.up({ x: 53, y: 22 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([{ actor: 'Hero', x: 55, y: 30, values: {} }, { actor: 'Hero', x: 87, y: 46, values: {} }, { actor: 'Boss', x: 120, y: 47, values: {} }])
    // Pasted: the pointer holds the top one, as when placing it.
    w.select([w.maps.get('a')!.actors[0]])
    w.copy()
    w.move({ x: 10, y: 50 })
    w.paste()
    expect(noIds(w.maps.get('a')!.actors[3])).toEqual({ actor: 'Hero', x: 7, y: 54, values: {} })
  })

  it('are removed by the Eraser, a whole stroke undone at once', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 2))
    w.addMap(newMap('b', 8, 0, 8, 2))
    const [a, b, c] = [8, 40, 100].map((x) => ({ actor: 'A', x, y: 16, values: {} }))
    const d = { actor: 'A', x: 12, y: 16, values: {} } // 140 in the world
    w.maps.get('a')!.actors.push(a, b, c)
    w.maps.get('b')!.actors.push(d)
    w.selectAll()
    w.setMode('objects')
    w.setTool('eraser')
    // A click on the ground removes nothing; a stroke, every actor it crosses, in any map.
    w.down({ x: 60, y: 30 })
    w.up({ x: 60, y: 30 })
    expect(w.canUndo).toBe(false)
    w.down({ x: 8, y: 10 })
    w.move({ x: 140, y: 10 })
    w.up({ x: 140, y: 10 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([])
    expect(noIds(w.maps.get('b')!.actors)).toEqual([])
    expect(w.selection.size).toBe(0)
    w.undo()
    expect(noIds(w.maps.get('a')!.actors)).toEqual([a, b, c])
    expect(noIds(w.maps.get('b')!.actors)).toEqual([d])
  })

  it('go anywhere by the pixel with snapping off', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 4))
    w.actorFrame = (type) => (type === 'Hero' ? { x: -7, y: -14, w: 16, h: 16 } : null)
    w.snap = false
    w.setPlacing('Hero')
    w.down({ x: 33.4, y: 17 })
    w.up({ x: 33.4, y: 17 })
    w.setPlacing('Spawner')
    w.down({ x: 13, y: 17.6 })
    w.up({ x: 13, y: 17.6 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([{ actor: 'Hero', x: 32, y: 23, values: {} }, { actor: 'Spawner', x: 13, y: 18, values: {} }])
    w.setMode('objects')
    w.setTool('select')
    w.down({ x: 34, y: 18 })
    w.move({ x: 37, y: 19 })
    w.up({ x: 37, y: 19 })
    expect(noIds(w.maps.get('a')!.actors[0])).toEqual({ actor: 'Hero', x: 35, y: 24, values: {} })
  })

  it('with no sprite, have their feet on half tiles', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 4))
    w.setPlacing('Spawner')
    w.down({ x: 13, y: 17 })
    w.up({ x: 13, y: 17 })
    expect(noIds(w.maps.get('a')!.actors)).toEqual([{ actor: 'Spawner', x: 16, y: 24, values: {} }])
  })

  it('count by class, and every one of a class can be selected', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.addMap(newMap('b', 4, 0, 4, 2))
    w.maps.get('a')!.actors.push({ actor: 'Chest', x: 8, y: 16, values: {} }, { actor: 'A', x: 24, y: 16, values: {} })
    w.maps.get('b')!.actors.push({ actor: 'Chest', x: 8, y: 16, values: {} })
    expect(w.counts().get('Chest')).toBe(2)
    w.selectAllOf('Chest')
    expect(w.tool).toBe('select')
    expect([...w.selection].map((t) => t.actor)).toEqual(['Chest', 'Chest'])
  })

  it('lead somewhere with a place: an arrow set by dragging its end, kept from the map it leads into', () => {
    const w = world()
    w.addMap(newMap('town', 0, 0, 4, 2))
    w.addMap(newMap('house', 10, 0, 4, 2))
    w.placeVariables = (actor) => (actor === 'door' ? ['to'] : [])
    const a = { actor: 'door', x: 24, y: 16, values: {} as Record<string, unknown> }
    const b = { actor: 'door', x: 40, y: 32, values: {} as Record<string, unknown> }
    w.maps.get('town')!.actors.push(a)
    w.maps.get('house')!.actors.push(b)
    w.setMode('objects')
    w.setTool('select')
    w.select([a])
    w.handleReach = 4
    // Leading nowhere: a handle beside the door, dragged to a spot of the house, snapped.
    const [handle] = w.linkHandles()
    expect(handle.set).toBe(false)
    w.down(handle.at)
    expect(w.linking).toEqual({ placements: [a], name: 'to', kind: 'link' })
    w.move({ x: 187, y: 13 })
    w.up({ x: 187, y: 13 })
    expect(a.values.to).toEqual({ map: 'house', x: 24, y: 16 })
    expect(w.links().map((l) => l.to)).toEqual([{ x: 184, y: 16 }])
    // Its end, dragged onto the other door with ⌥: both lead to each other, in one undo.
    w.down({ x: 184, y: 16 })
    w.up({ x: 200, y: 24, alt: true } as never)
    expect(w.maps.get('town')!.actors[0].values.to).toEqual({ map: 'house', x: 40, y: 32 })
    expect(w.maps.get('house')!.actors[0].values.to).toEqual({ map: 'town', x: 24, y: 16 })
    w.undo()
    expect(w.maps.get('town')!.actors[0].values.to).toEqual({ map: 'house', x: 24, y: 16 })
    expect(w.maps.get('house')!.actors[0].values.to).toBeUndefined()
    w.redo()
    // Renamed, the house keeps the places leading into it, and says which maps to save.
    expect(w.renameMap('house', 'home')).toEqual(['town'])
    expect(w.maps.get('town')!.actors[0].values.to).toEqual({ map: 'home', x: 40, y: 32 })
    w.undo()
    expect(w.maps.get('town')!.actors[0].values.to).toEqual({ map: 'home', x: 24, y: 16 })
    w.redo()
    // Grown from its top left corner, its places stay where they were in the world.
    w.startResize('home', 'nw', { x: 160, y: 0 })
    w.move({ x: 144, y: 0 })
    w.up({ x: 144, y: 0 })
    expect(w.maps.get('home')!.x).toBe(9)
    expect(w.maps.get('town')!.actors[0].values.to).toEqual({ map: 'home', x: 56, y: 32 })
    expect(w.pointOf(w.maps.get('town')!.actors[0].values.to as never)).toEqual({ x: 200, y: 32 })
    // A map that is gone: the link is broken.
    w.removeMap('home')
    expect(w.placeProblem({ map: 'home', x: 0, y: 0 })).toContain('a map that is gone')
  })

  it('copy a map beside it, one cell apart, its own places leading into the copy', () => {
    const w = world()
    const m = newMap('town', 0, 0, 4, 2)
    put(m, 1, { tileset: 't', col: 3, row: 0 })
    m.actors.push(
      { actor: 'door', x: 8, y: 16, values: { to: { map: 'town', x: 40, y: 16 } } },
      { actor: 'door', x: 40, y: 16, values: { to: { map: 'house', x: 8, y: 8 } } },
    )
    w.addMap(m)
    // In the way on the right: the copy goes to the closest free place.
    w.addMap(newMap('house', 5, 0, 4, 2))
    w.placeVariables = (actor) => (actor === 'door' ? ['to'] : [])
    const copy = w.mapCopy('town', 'town-copy')!
    expect(w.maps.has('town-copy')).toBe(false)
    w.addMap(copy)
    const r = w.cellRect('town-copy')!
    expect([r.w, r.h]).toEqual([4, 2])
    for (const other of ['town', 'house']) {
      const o = w.cellRect(other)!
      // Never touching: a cell at least between them.
      const apart = r.x > o.x + o.w || o.x > r.x + r.w || r.y > o.y + o.h || o.y > r.y + r.h
      expect(apart).toBe(true)
    }
    expect(cellAt(copy, copy.x + 1, copy.y)).toEqual({ tileset: 't', col: 3, row: 0 })
    expect(copy.actors.map((t) => t.values.to)).toEqual([{ map: 'town-copy', x: 40, y: 16 }, { map: 'house', x: 8, y: 8 }])
    // The original is left as it was.
    expect(w.maps.get('town')!.actors[0].values.to).toEqual({ map: 'town', x: 40, y: 16 })
    expect(copy.planes[0]).not.toBe(m.planes[0])
  })

  it('pick where a place leads with a click (Pick), for every actor selected, and nowhere outside the maps', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    w.placeVariables = () => ['to']
    const said: string[] = []
    w.onMessage = (t) => said.push(t)
    const d1 = { actor: 'door', x: 8, y: 16, values: {} as Record<string, unknown> }
    const d2 = { actor: 'door', x: 40, y: 16, values: {} as Record<string, unknown> }
    w.maps.get('a')!.actors.push(d1, d2)
    w.select([d1, d2])
    w.aim('to')
    w.down({ x: 300, y: 8 })
    w.up({ x: 300, y: 8 })
    expect(said).toEqual(['A place is on a map: drop it on one'])
    expect(w.aiming).toBeNull()
    w.aim('to')
    w.down({ x: 33, y: 31 })
    w.up({ x: 33, y: 31 })
    expect([d1.values.to, d2.values.to]).toEqual([{ map: 'a', x: 32, y: 32 }, { map: 'a', x: 32, y: 32 }])
    expect(w.placeProblem(d1.values.to as never)).toBeNull()
    w.aim('to')
    w.deselect()
    expect(w.aiming).toBeNull()
  })

  it('go nowhere outside the maps, and need a class picked first', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 4, 2))
    const said: string[] = []
    w.onMessage = (t) => said.push(t)
    w.setMode('objects')
    w.setTool('pencil')
    w.down({ x: 8, y: 8 })
    w.setPlacing('A')
    w.down({ x: 200, y: 8 })
    expect(said).toEqual(['Pick an actor or a sprite first', 'Actors go inside a map'])
    expect(noIds(w.maps.get('a')!.actors)).toEqual([])
  })
})

describe('looking at something from a list', () => {
  /** How much of a 1000 × 800 view (two screen pixels a CSS pixel) it takes, the way it takes most. */
  const share = (w: number, h: number) => {
    const z = openedZoom(w, h, 2000, 1600, 2)
    return { z, share: Math.max((w * z) / 2000, (h * z) / 1600) }
  }

  it('shows a sprite at half of the view, whatever its size', () => {
    for (const size of [24, 32, 48, 64]) {
      expect(share(size, size).share, `${size}`).toBeGreaterThan(0.4)
      expect(share(size, size).share, `${size}`).toBeLessThanOrEqual(0.5)
    }
  })

  it('does not blow up a tiny one', () => {
    expect(share(4, 4).z).toBe(48)
  })

  it('shows a tileset or a map whole, as large as it can', () => {
    for (const [w, h] of [[128, 512], [320, 180], [640, 640]]) {
      const got = share(w, h)
      expect(got.share, `${w} × ${h}`).toBeGreaterThan(0.6)
      expect(got.share, `${w} × ${h}`).toBeLessThanOrEqual(0.85)
    }
    // Larger than the view at the smallest zoom: from its middle, as far out as it goes.
    expect(share(16000, 16000).z).toBe(0.25)
  })

  it('shows one larger than the view whole too, by quarters of the zoom', () => {
    expect(share(1600, 1600).z).toBe(0.75)
    expect(share(2400, 2400).z).toBe(0.5)
  })

  it('zooms by steps that go from one end to the other and back', () => {
    const steps = (z: number, dir: 1 | -1, end: number) => {
      const seen = [z]
      while (z !== end && seen.length < 50) seen.push((z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, steppedZoom(z, dir)))))
      return seen
    }
    expect(steps(MIN_ZOOM, 1, 5)).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 5])
    expect(steps(5, 1, MAX_ZOOM).at(-1)).toBe(MAX_ZOOM)
    expect(steps(5, -1, MIN_ZOOM)).toEqual([5, 3, 2, 1.75, 1.5, 1.25, 1, 0.75, 0.5, 0.25])
  })

  it('looks at an actor or a sprite on a map with one screen of the game around it', () => {
    const w = new World()
    w.tileSize = 16
    w.screen = { columns: 20, rows: 10 }
    w.actorBounds = () => ({ x: -8, y: -16, w: 16, h: 16 })
    w.spriteBounds = () => ({ x: 0, y: 0, w: 32, h: 32 })
    const map = { ...newMap('town', 10, 5, 40, 40) }
    // The map starts at (160, 80); the actor's middle is 8 above its feet.
    expect(w.screenAround(map, { actor: { id: 'a', actor: 'hero', x: 100, y: 200, values: {} } })).toEqual({ x: 100, y: 192, w: 320, h: 160 })
    expect(w.screenAround(map, { sprite: { sprite: 'tree', x: 100, y: 200 } })).toEqual({ x: 116, y: 216, w: 320, h: 160 })
  })

  it('knows what everything selected covers, across the maps', () => {
    const w = new World()
    w.maps.set('town', newMap('town', 0, 0, 20, 12))
    w.maps.set('house', newMap('house', 30, 2, 20, 12))
    expect(w.selectionRect()).toBeNull()
    w.actorBounds = () => ({ x: -8, y: -16, w: 16, h: 16 })
    w.spriteFrame = () => ({ x: 0, y: 0, w: 32, h: 8 })
    const [town, house] = [w.maps.get('town')!, w.maps.get('house')!]
    const hero = { id: 'a', actor: 'hero', x: 40, y: 48, values: {} }
    const rug = { sprite: 'rug', x: 10, y: 20 }
    town.actors.push(hero)
    house.sprites.push(rug)
    w.select([hero], [])
    const a = { x: town.x * w.tileSize + 32, y: town.y * w.tileSize + 32 }
    expect(w.selectionRect()).toEqual({ ...a, w: 16, h: 16 })
    w.select([hero], [rug])
    const b = { x: house.x * w.tileSize + 10, y: house.y * w.tileSize + 20 }
    const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
    expect(w.selectionRect()).toEqual({ x, y, w: Math.max(a.x + 16, b.x + 32) - x, h: Math.max(a.y + 16, b.y + 8) - y })
  })
})

describe('sprites placed on maps', () => {
  /** A 16 × 16 table standing on (8, 15), and a rug with its origin at its top left. */
  const frames = (name: string) => (name === 'table' ? { x: -8, y: -15, w: 16, h: 16 } : name === 'rug' ? { x: 0, y: 0, w: 32, h: 16 } : null)

  it('are saved after the actors, one line each, read back, and none means no "sprites"', () => {
    const m = newMap('room', 0, 0, 2, 1)
    m.actors.push({ actor: 'cat', x: 8, y: 16, values: {} })
    m.sprites.push({ sprite: 'table', x: 8, y: 15 }, { sprite: 'rug', x: 0, y: 0 })
    const text = serializeMap(m)
    expect(text).toContain(
      ['  "actors": [', '    { "actor": "cat", "x": 8, "y": 16 }', '  ],', '  "sprites": [',
        '    { "sprite": "table", "x": 8, "y": 15 },', '    { "sprite": "rug", "x": 0, "y": 0 }', '  ]', '}'].join('\n'),
    )
    expect(serializeMap(parseMap('room', text))).toBe(text)
    // Without actors, right after the cells.
    m.actors = []
    expect(serializeMap(m)).toContain(['    null, null', '  ],', '  "sprites": ['].join('\n'))
    expect(serializeMap(newMap('a', 0, 0, 1, 1))).not.toContain('sprites')
    // Broken ones, and ones outside the map, are left out.
    const read = parseMap('a', '{ "width": 2, "height": 1, "sprites": [{ "sprite": "a", "x": 0, "y": 0 }, { "x": 1, "y": 2 }, { "sprite": "b", "x": -4, "y": 2 }, null] }')
    expect(read.sprites).toEqual([{ sprite: 'a', x: 0, y: 0 }])
  })

  it('stay in place in the world when a map is reframed, and the ones left outside go', () => {
    const m = newMap('a', 0, 0, 4, 2)
    m.sprites.push({ sprite: 'table', x: 8, y: 16 }, { sprite: 'table', x: 56, y: 16 })
    expect(reframe(m, 1, 0, 3, 2, 16).sprites).toEqual([{ sprite: 'table', x: 40, y: 16 }])
  })

  it('are placed by the pencil in the Objects mode, snapped by their frame, selected, and dragged', () => {
    const w = world()
    w.spriteFrame = frames
    w.addMap(newMap('a', 0, 0, 8, 4))
    w.addMap(newMap('b', 8, 0, 8, 4))
    // Nothing picked: nothing placed.
    w.setMode('objects')
    w.down({ x: 40, y: 24 })
    w.up({ x: 40, y: 24 })
    expect(w.maps.get('a')!.sprites).toEqual([])
    w.setSprite('table')
    expect([w.mode, w.tool]).toEqual(['objects', 'pencil'])
    // Held by the middle of its frame: it fills the cell under the pointer.
    w.down({ x: 40, y: 24 })
    w.up({ x: 40, y: 24 })
    expect(w.maps.get('a')!.sprites).toEqual([{ sprite: 'table', x: 40, y: 31 }])
    expect([...w.spriteSelection]).toEqual(w.maps.get('a')!.sprites)
    // A press on one takes it: dragged into the other map, snapped, in one undo.
    w.down({ x: 40, y: 24 })
    w.move({ x: 150, y: 41 })
    w.up({ x: 150, y: 41 })
    expect(w.maps.get('a')!.sprites).toEqual([])
    expect(w.maps.get('b')!.sprites).toEqual([{ sprite: 'table', x: 24, y: 47 }])
    w.undo()
    expect(w.maps.get('a')!.sprites).toEqual([{ sprite: 'table', x: 40, y: 31 }])
    expect(w.maps.get('b')!.sprites).toEqual([])
    // Placed and dragged at once: one undo takes it away.
    w.down({ x: 90, y: 24 })
    w.move({ x: 100, y: 40 })
    w.up({ x: 100, y: 40 })
    expect(w.maps.get('a')!.sprites).toHaveLength(2)
    w.undo()
    expect(w.maps.get('a')!.sprites).toHaveLength(1)
    // Tiles are not painted meanwhile, nor actors touched.
    expect(cellsOf(w.maps.get('a')!).every((c) => c === 0)).toBe(true)
  })

  it('share the Objects mode with the actors: one picked at a time, both grabbed and erased', () => {
    const w = world()
    w.spriteFrame = frames
    const m = newMap('a', 0, 0, 8, 4)
    const villager = { actor: 'A', x: 8, y: 16, values: {} }
    m.actors.push(villager)
    m.sprites.push({ sprite: 'table', x: 40, y: 15 })
    w.addMap(m)
    w.setSprite('table')
    w.setPlacing('A')
    expect([w.placing, w.sprite, w.mode]).toEqual(['A', null, 'objects'])
    w.setSprite('table')
    expect([w.placing, w.sprite]).toEqual([null, 'table'])
    // Holding a sprite, the pencil grabs an actor too: it drags it, puts nothing down.
    w.down({ x: 8, y: 12 })
    w.move({ x: 24, y: 12 })
    w.up({ x: 24, y: 12 })
    expect([m.actors.length, m.sprites.length, villager.x, [...w.selection]]).toEqual([1, 1, 24, [villager]])
    // One stroke of the eraser takes away the actor and the sprite it crosses.
    w.setTool('eraser')
    w.down({ x: 24, y: 12 })
    w.move({ x: 40, y: 12 })
    w.up({ x: 40, y: 12 })
    expect([m.actors.length, m.sprites.length]).toEqual([0, 0])
    w.undo()
    const back = w.maps.get('a')!
    expect([back.actors.length, back.sprites.length]).toEqual([1, 1])
  })

  it('are erased by a stroke in the Objects mode, and picked by the eyedropper there alone', () => {
    const w = world()
    w.spriteFrame = frames
    const m = newMap('a', 0, 0, 8, 4)
    put(m, 2, { tileset: 'floor', col: 1, row: 0 })
    m.sprites.push({ sprite: 'table', x: 8, y: 15 }, { sprite: 'rug', x: 32, y: 0 })
    w.addMap(m)
    // In the Objects mode, the eyedropper picks the sprite in front, and the pencil takes it.
    w.setMode('objects')
    w.setTool('picker')
    w.down({ x: 40, y: 8 })
    w.up({ x: 40, y: 8 })
    expect([w.sprite, w.mode, w.tool]).toEqual(['rug', 'objects', 'pencil'])
    // Where nothing is, nothing is picked.
    w.setTool('picker')
    w.down({ x: 40, y: 40 })
    w.up({ x: 40, y: 40 })
    expect(w.mode).toBe('objects')
    // The floor's cell (2, 0) is under the rug: with the rug erased, the tile is not picked from here.
    w.setTool('eraser')
    w.down({ x: 40, y: 8 })
    w.up({ x: 40, y: 8 })
    expect(w.maps.get('a')!.sprites).toEqual([{ sprite: 'table', x: 8, y: 15 }])
    w.setTool('picker')
    w.down({ x: 40, y: 8 })
    w.up({ x: 40, y: 8 })
    expect([w.brush, w.mode]).toEqual([null, 'objects'])
    w.undo()
    expect(w.maps.get('a')!.sprites).toHaveLength(2)
    // Painting, the eyedropper sees only the tiles: the floor under the rug.
    w.setBrush(null)
    w.setTool('picker')
    w.down({ x: 40, y: 8 })
    w.up({ x: 40, y: 8 })
    expect([w.brush?.tileset, w.mode]).toEqual(['floor', 'tiles'])
    // The eraser in the Objects mode: a stroke takes every sprite it crosses, the tiles stay.
    w.setMode('objects')
    w.setTool('eraser')
    w.down({ x: 2, y: 10 })
    w.move({ x: 50, y: 10 })
    w.up({ x: 50, y: 10 })
    expect(w.maps.get('a')!.sprites).toEqual([])
    expect(tileOf(m, cellsOf(w.maps.get('a')!)[2])).toEqual({ tileset: 'floor', col: 1, row: 0 })
    w.undo()
    expect(w.maps.get('a')!.sprites).toHaveLength(2)
  })

  it('are selected with the actors, by a click or a box, and dragged, copied and deleted with them', () => {
    const w = world()
    w.spriteFrame = frames
    w.addMap(newMap('a', 0, 0, 8, 4))
    w.addMap(newMap('b', 8, 0, 8, 4))
    const table = { sprite: 'table', x: 24, y: 31 }
    const cat = { actor: 'cat', x: 56, y: 32, values: {} }
    w.maps.get('a')!.sprites.push(table)
    w.maps.get('a')!.actors.push(cat)
    w.setMode('objects')
    w.setTool('select')
    // A click takes the sprite; Shift adds the actor.
    w.down({ x: 24, y: 24 })
    w.up({ x: 24, y: 24 })
    expect([[...w.spriteSelection], w.selection.size]).toEqual([[table], 0])
    w.shift = true
    w.down({ x: 56, y: 24 })
    w.up({ x: 56, y: 24 })
    w.shift = false
    expect([w.spriteSelection.size, w.selection.size]).toEqual([1, 1])
    // A box catches both too.
    w.deselect()
    w.down({ x: 0, y: 60 })
    w.move({ x: 60, y: 0 })
    w.up({ x: 60, y: 0 })
    expect([[...w.spriteSelection], [...w.selection]]).toEqual([[table], [cat]])
    // Dragged by the table, into the other map: both go, in one undo.
    w.down({ x: 24, y: 24 })
    w.move({ x: 24 + 128, y: 24 })
    w.up({ x: 24 + 128, y: 24 })
    expect([w.maps.get('a')!.sprites, w.maps.get('a')!.actors]).toEqual([[], []])
    expect([w.maps.get('b')!.sprites, w.maps.get('b')!.actors]).toEqual([[{ sprite: 'table', x: 24, y: 31 }], [{ actor: 'cat', x: 56, y: 32, values: {} }]])
    w.undo()
    expect(w.maps.get('a')!.sprites).toHaveLength(1)
    // Copied and pasted beside, then deleted: the selection is what was pasted.
    w.selectAll()
    w.copy()
    w.leave()
    w.paste()
    expect([w.maps.get('a')!.sprites.length, w.maps.get('a')!.actors.length]).toEqual([2, 2])
    w.deleteSelection()
    expect([w.maps.get('a')!.sprites.length, w.maps.get('a')!.actors.length]).toEqual([1, 1])
    // In front: the actor before a sprite at the same height or above it.
    expect(w.thingAt({ x: 24, y: 24 })).toEqual({ sprite: w.maps.get('a')!.sprites[0] })
  })

  it('keep their turn in the file, only when they have one', () => {
    const m = newMap('room', 0, 0, 2, 1)
    m.sprites.push({ sprite: 'bench', x: 8, y: 15, turn: 5 }, { sprite: 'rug', x: 0, y: 0 })
    const text = serializeMap(m)
    expect(text).toContain(['    { "sprite": "bench", "x": 8, "y": 15, "turn": 5 },', '    { "sprite": "rug", "x": 0, "y": 0 }'].join('\n'))
    expect(parseMap('room', text).sprites).toEqual(m.sprites)
    // A turn that is none, or no turn at all, is left out.
    const odd = parseMap('a', '{ "width": 2, "height": 1, "sprites": [{ "sprite": "a", "x": 0, "y": 0, "turn": 0 }, { "sprite": "a", "x": 0, "y": 0, "turn": 9 }] }')
    expect(odd.sprites).toEqual([{ sprite: 'a', x: 0, y: 0 }, { sprite: 'a', x: 0, y: 0 }])
  })

  it('turn and flip: the pencil\'s sprite, and the ones selected, in their place', () => {
    const w = world()
    // A bench 32 × 16, standing on its bottom left pixel.
    w.spriteFrame = (name) => (name === 'bench' ? { x: 0, y: -15, w: 32, h: 16 } : null)
    w.addMap(newMap('a', 0, 0, 8, 6))
    w.setSprite('bench')
    w.down({ x: 40, y: 40 })
    w.up({ x: 40, y: 40 })
    const bench = w.maps.get('a')!.sprites[0]
    expect(bench).toEqual({ sprite: 'bench', x: 24, y: 47 })
    expect(w.spriteRect(w.placedSprite(bench)!)).toEqual({ x: 24, y: 32, w: 32, h: 16 })
    // Turned a quarter: 16 wide and 32 high, around the same middle (snapped), one undo.
    w.turnSprite()
    expect(w.spriteTurn).toBe(1)
    expect(bench.turn).toBe(1)
    expect(w.spriteRect(w.placedSprite(bench)!)).toEqual({ x: 32, y: 24, w: 16, h: 32 })
    w.undo()
    expect(w.maps.get('a')!.sprites).toEqual([{ sprite: 'bench', x: 24, y: 47 }])
    // The next one is placed turned as the pencil's, held by the middle of its turned frame.
    w.down({ x: 100, y: 48 })
    w.up({ x: 100, y: 48 })
    const next = w.maps.get('a')!.sprites[1]
    expect(next.turn).toBe(1)
    expect(w.spriteRect(w.placedSprite(next)!)).toEqual({ x: 96, y: 32, w: 16, h: 32 })
    // Flipped, then flipped back.
    w.mirrorSprite(false)
    expect(next.turn).toBe(7)
    w.mirrorSprite(false)
    expect(next.turn).toBe(1)
    // Grabbing the first one selects it: it is the one turned; the eyedropper picks a turn.
    w.down({ x: 30, y: 40 })
    w.up({ x: 30, y: 40 })
    w.mirrorSprite(false)
    expect([w.maps.get('a')!.sprites[0].turn, next.turn]).toEqual([4, 1])
    w.setTool('picker')
    w.down({ x: 100, y: 40 })
    w.up({ x: 100, y: 40 })
    expect([w.sprite, w.spriteTurn, w.mode]).toEqual(['bench', 1, 'objects'])
  })

  it('follow a sprite renamed, and say which maps place one', () => {
    const w = world()
    const m = newMap('a', 0, 0, 4, 2)
    m.sprites.push({ sprite: 'table', x: 8, y: 15 })
    w.addMap(m)
    w.addMap(newMap('b', 4, 0, 4, 2))
    expect(w.mapsPlacing('table')).toEqual(['a'])
    expect(w.renameSprite('table', 'desk')).toEqual(['a'])
    expect(w.maps.get('a')!.sprites).toEqual([{ sprite: 'desk', x: 8, y: 15 }])
    expect(w.mapsPlacing('table')).toEqual([])
  })
})

describe('ids of placed actors', () => {
  const ID = /^[0-9a-z]{8}$/

  it('are given to an actor placed, pasted as a copy or duplicated, each new', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 4))
    w.setPlacing('Cat')
    w.down({ x: 21, y: 8 })
    w.up({ x: 21, y: 8 })
    const [cat] = w.maps.get('a')!.actors
    expect(cat.id).toMatch(ID)
    w.select([cat])
    w.duplicate()
    w.copy()
    w.paste()
    const ids = w.maps.get('a')!.actors.map((t) => t.id)
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(3)
    for (const id of ids) expect(id).toMatch(ID)
  })

  it('are kept when an actor moves: dragged, nudged, cut and pasted, into another map', () => {
    const w = world()
    w.addMap(newMap('a', 0, 0, 8, 4))
    w.addMap(newMap('b', 8, 0, 8, 4))
    w.maps.get('a')!.actors.push({ actor: 'A', id: 'aaaaaaaa', x: 16, y: 32, values: {} })
    w.setMode('objects')
    w.selectAll()
    w.nudge(8, 0)
    expect(w.maps.get('a')!.actors[0].id).toBe('aaaaaaaa')
    // Cut: copied, then deleted; the first paste is the same actor, moved.
    w.copy()
    w.deleteSelection()
    w.move({ x: 160, y: 16 })
    w.paste()
    expect(w.maps.get('b')!.actors.map((t) => t.id)).toEqual(['aaaaaaaa'])
    // A second paste is a copy: another id.
    w.paste()
    const second = w.maps.get('b')!.actors[1].id
    expect(second).toMatch(ID)
    expect(second).not.toBe('aaaaaaaa')
  })

  it('are given to a map read without them, and a second actor with the same id gets another', () => {
    const a = newMap('a', 0, 0, 8, 4)
    const b = newMap('b', 8, 0, 8, 4)
    a.actors.push({ actor: 'A', x: 8, y: 16, values: {} }, { actor: 'A', id: 'same0000', x: 24, y: 16, values: {} })
    b.actors.push({ actor: 'A', id: 'same0000', x: 8, y: 16, values: {} })
    expect(repairIds([b, a])).toEqual(['a', 'b'])
    expect(a.actors[0].id).toMatch(ID)
    expect(a.actors[1].id).toBe('same0000')
    expect(b.actors[0].id).not.toBe('same0000')
    expect(repairIds([a, b])).toEqual([])
    // Written in the map file, after the actor's name.
    expect(serializeMap(a)).toContain(`{ "actor": "A", "id": "${a.actors[0].id}", "x": 8, "y": 16 }`)
    expect(parseMap('a', serializeMap(a)).actors[1].id).toBe('same0000')
  })

  it('are new in a copy of a map, its links to actors of the map itself following them', () => {
    const w = world()
    w.linkVariables = (actor) => (actor === 'Lever' ? [{ name: 'door', targets: ['Door'] }] : [])
    const town = newMap('town', 0, 0, 8, 4)
    town.actors.push({ actor: 'Door', id: 'door0001', x: 8, y: 16, values: {} }, { actor: 'Lever', id: 'lever001', x: 24, y: 16, values: { door: 'door0001' } })
    w.addMap(town)
    const copy = w.mapCopy('town', 'town-copy')!
    const [door, lever] = copy.actors
    expect(door.id).not.toBe('door0001')
    expect(lever.id).not.toBe('lever001')
    expect(lever.values.door).toBe(door.id)
  })
})

describe('links between placed actors', () => {
  function linked() {
    const w = world()
    w.linkVariables = (actor) => (actor === 'Lever' ? [{ name: 'door', targets: ['Door'] }] : [])
    w.addMap(newMap('a', 0, 0, 8, 4))
    const door = { actor: 'Door', id: 'door0001', x: 8, y: 16, values: {} }
    const lever = { actor: 'Lever', id: 'lever001', x: 72, y: 48, values: {} as Record<string, unknown> }
    const other = { actor: 'Lever', id: 'lever002', x: 40, y: 16, values: {} }
    w.maps.get('a')!.actors.push(door, lever, other)
    return { w, door, lever, other }
  }

  it('are picked on the maps, only on an actor of the class declared', () => {
    const { w, lever } = linked()
    const said: string[] = []
    w.onMessage = (m) => said.push(m)
    w.setMode('objects')
    w.setTool('select')
    w.select([lever])
    w.aim('door')
    // Another lever: not a door.
    w.down({ x: 40, y: 12 })
    w.up({ x: 40, y: 12 })
    expect(lever.values.door).toBeUndefined()
    expect(said).toEqual(['Click a Door on the maps'])
    w.aim('door')
    w.down({ x: 8, y: 12 })
    w.up({ x: 8, y: 12 })
    expect(lever.values.door).toBe('door0001')
    expect(w.linkTarget(lever.values.door)).toEqual({ actor: 'Door', map: 'a', at: { map: 'a', x: 8, y: 16 } })
  })

  it('show an arrow to their target, red once the target is deleted', () => {
    const { w, door, lever } = linked()
    lever.values.door = 'door0001'
    w.select([lever])
    expect(w.links().map((l) => [l.name, l.to, l.broken])).toEqual([['door', { x: 8, y: 16 }, false]])
    w.select([door])
    w.deleteSelection()
    w.select([lever])
    expect(w.links().map((l) => [l.name, l.to, l.broken])).toEqual([['door', null, true]])
    expect(w.linkTarget('door0001')).toBe(null)
  })
})
