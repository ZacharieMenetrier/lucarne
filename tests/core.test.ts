import { describe, expect, it, vi } from 'vitest'
import { Bitmap, constrainLine, floodFill, flipH, linePoints, resized, rotateCW } from '../editor/src/bitmap'
import { colorToHex, hexToColor } from '../editor/src/color'
import { Editor } from '../editor/src/pixels/editor'
import { History, UNDO_BYTES } from '../editor/src/history'
import { BOARD_GAP, parseBoard, serializeBoard, shelfLayout } from '../editor/src/board'
import { boundsOf, findFreeSpot, overlaps, resolveOverlaps } from '../editor/src/layout'
import { Project, parsePalette, parsePaletteFile } from '../editor/src/project'
import { openStorage } from '../editor/src/storage'
import { MemoryStorage } from './memory'
import { lospecSlug } from '../editor/src/pixels/lospec'
import { blankFont } from '../editor/src/font'
import { composeSheet, defaultMeta, newSprite, parseMeta, parseTilesetTiles, serializeMeta, serializeTilesetTiles, splitSheet, tileLayerName } from '../editor/src/sprite'

const RED = hexToColor('#ff0000')
const BLUE = hexToColor('#0000ff')
const at = (x: number, y: number) => ({ x, y, shift: false, alt: false })

describe('colors', () => {
  it('converts hex ↔ color', () => {
    expect(colorToHex(hexToColor('#1a1c2c'))).toBe('#1a1c2c')
    expect(hexToColor('#12345600')).toBe(0)
  })
})

describe('bitmap', () => {
  it('draws a continuous line', () => {
    const pts = linePoints(0, 0, 5, 2)
    expect(pts[0]).toEqual({ x: 0, y: 0 })
    expect(pts.at(-1)).toEqual({ x: 5, y: 2 })
    expect(pts).toHaveLength(6)
  })

  it('snaps lines to 0°, 45° and 90°', () => {
    expect(constrainLine(0, 0, 10, 1)).toEqual({ x: 10, y: 0 })
    expect(constrainLine(0, 0, 1, 10)).toEqual({ x: 0, y: 10 })
    expect(constrainLine(0, 0, 6, -5)).toEqual({ x: 6, y: -6 })
  })

  it('fills a closed area without leaking', () => {
    const b = new Bitmap(5, 5)
    for (let i = 0; i < 5; i++) b.set(2, i, BLUE)
    expect(floodFill(b, 0, 0, RED)).toBe(true)
    expect(b.get(1, 4)).toBe(RED)
    expect(b.get(3, 0)).toBe(0)
    expect(floodFill(b, 0, 0, RED)).toBe(false)
  })

  it('flips and resizes', () => {
    const b = new Bitmap(3, 1)
    b.set(0, 0, RED)
    expect(flipH(b).get(2, 0)).toBe(RED)
    const r = resized(b, 5, 2, 1, 1)
    expect(r.get(1, 1)).toBe(RED)
  })

  it('turns a quarter clockwise, four turns back to the start', () => {
    const b = new Bitmap(3, 2)
    b.set(0, 0, RED)
    b.set(2, 1, BLUE)
    const r = rotateCW(b)
    expect([r.width, r.height]).toEqual([2, 3])
    expect(r.get(1, 0)).toBe(RED)
    expect(r.get(0, 2)).toBe(BLUE)
    expect(rotateCW(rotateCW(rotateCW(r))).equals(b)).toBe(true)
  })
})

describe('sprite', () => {
  it('splits and recomposes the sheet', () => {
    const meta = parseMeta(JSON.stringify({ frameWidth: 2, frameHeight: 2, frames: [{ duration: 80 }, {}] }))
    expect(meta.frames[1].duration).toBe(100)
    const sheet = new Bitmap(4, 2)
    sheet.set(3, 1, RED)
    const frames = splitSheet(sheet, meta)
    expect(frames[1].get(1, 1)).toBe(RED)
    expect(composeSheet({ name: 'x', meta, frames }).equals(sheet)).toBe(true)
  })

  it('reads a palette', () => {
    expect(parsePalette('["#ABCDEF", "nope", "123456"]')).toEqual(['#abcdef', '#123456'])
  })

  it("reads each color's shadow, and guesses the ones not given", () => {
    const file = parsePaletteFile('{ "colors": ["#0d2b45", "#d08159", "#ffd4a3"], "shadows": { "#D08159": "#0d2b45", "#0d2b45": "#ffffff" } }')
    expect(file.colors).toEqual(['#0d2b45', '#d08159', '#ffd4a3'])
    expect(file.shadows).toEqual({ '#0d2b45': '#0d2b45', '#d08159': '#0d2b45', '#ffd4a3': '#d08159' })
    expect(parsePaletteFile('["#0d2b45", "#ffd4a3"]').shadows).toEqual({ '#0d2b45': '#0d2b45', '#ffd4a3': '#0d2b45' })
  })
})

describe('editor', () => {
  function setup() {
    const ed = new Editor(['#ff0000', '#0000ff'])
    ed.addSprite(newSprite('test', 8, 8), 0, 0)
    ed.activate('test')
    return ed
  }

  it('resizes a tileset from its bottom right corner only: its columns and rows change, its top left stays', () => {
    const ed = new Editor(['#ff0000'])
    ed.tileSize = 4
    const messages: string[] = []
    ed.onMessage = (m) => messages.push(m)
    ed.addSprite(newSprite('tiles/outdoor', 8 * 4, 8), 0, 0)
    ed.startResize('tiles/outdoor', 'se', { x: 32, y: 8 })
    ed.move(at(60, 17))
    ed.up(at(60, 17))
    expect([ed.bmp!.width, ed.bmp!.height]).toEqual([60, 16])
    // On the top or the left, a column or row would move every tile under the maps that use it.
    for (const corner of ['nw', 'ne', 'sw'] as const) {
      ed.startResize('tiles/outdoor', corner, { x: 0, y: 0 })
      ed.move(at(20, -8))
      ed.up(at(20, -8))
    }
    expect([ed.bmp!.width, ed.bmp!.height]).toEqual([60, 16])
    expect(messages).toEqual(['A tileset adds or removes columns and rows at its bottom right corner', 'A tileset adds or removes columns and rows at its bottom right corner', 'A tileset adds or removes columns and rows at its bottom right corner'])
  })

  it('keeps a tileset between 4 and 32 columns', () => {
    const ed = new Editor(['#ff0000'])
    ed.tileSize = 4
    ed.addSprite(newSprite('tiles/outdoor', 8 * 4, 8), 0, 0)
    ed.startResize('tiles/outdoor', 'se', { x: 32, y: 8 })
    ed.move(at(-40, 8))
    ed.up(at(-40, 8))
    expect(ed.bmp!.width).toBe(4 * 4)
    ed.startResize('tiles/outdoor', 'se', { x: 16, y: 8 })
    ed.move(at(900, 8))
    ed.up(at(900, 8))
    expect(ed.bmp!.width).toBe(32 * 4)
  })

  it('draws, undoes and redoes', () => {
    const ed = setup()
    ed.down(at(0, 0))
    ed.move(at(3, 0))
    ed.up(at(3, 0))
    expect(ed.bmp!.get(2, 0)).toBe(RED)
    ed.undo()
    expect(ed.bmp!.get(2, 0)).toBe(0)
    ed.redo()
    expect(ed.bmp!.get(2, 0)).toBe(RED)
  })

  it('moves a selection and undoes it in one step', () => {
    const ed = setup()
    ed.down(at(0, 0))
    ed.up(at(0, 0))
    ed.setTool('select')
    ed.down(at(0, 0))
    ed.move(at(1, 1))
    ed.up(at(1, 1))
    expect(ed.selection).toEqual({ x: 0, y: 0, w: 2, h: 2 })
    ed.down(at(0, 0))
    ed.move(at(4, 3))
    ed.up(at(4, 3))
    expect(ed.selection).toEqual({ x: 4, y: 3, w: 2, h: 2 })
    // While moving, saving already sees the result.
    expect(ed.snapshot()!.frames[0].get(4, 3)).toBe(RED)
    ed.deselect()
    expect(ed.bmp!.get(4, 3)).toBe(RED)
    expect(ed.bmp!.get(0, 0)).toBe(0)
    ed.undo()
    expect(ed.bmp!.get(0, 0)).toBe(RED)
    expect(ed.bmp!.get(4, 3)).toBe(0)
  })

  it('copies with ⌥ and keeps the original', () => {
    const ed = setup()
    ed.down(at(0, 0))
    ed.up(at(0, 0))
    ed.setTool('select')
    ed.down(at(0, 0))
    ed.move(at(0, 0))
    ed.up(at(0, 0))
    // Click without dragging: no selection
    expect(ed.selection).toBeNull()
    ed.selectAll()
    ed.down({ ...at(0, 0), alt: true })
    ed.move({ ...at(2, 0), alt: true })
    ed.up({ ...at(2, 0), alt: true })
    ed.deselect()
    expect(ed.bmp!.get(0, 0)).toBe(RED)
    expect(ed.bmp!.get(2, 0)).toBe(RED)
  })

  it('rotates a selection around its center, undone in one step', () => {
    const ed = setup()
    ed.down(at(1, 2))
    ed.up(at(1, 2))
    ed.setTool('select')
    ed.down(at(1, 2))
    ed.move(at(2, 6))
    ed.up(at(2, 6))
    expect(ed.selection).toEqual({ x: 1, y: 2, w: 2, h: 5 })
    ed.rotate()
    expect(ed.selection).toEqual({ x: 0, y: 3, w: 5, h: 2 })
    expect(ed.snapshot()!.frames[0].get(4, 3)).toBe(RED)
    expect(ed.bmp!.get(1, 2)).toBe(0)
    // An odd difference (5 - 2) does not drift: four turns land where they started.
    ed.rotate()
    ed.rotate()
    ed.rotate()
    expect(ed.selection).toEqual({ x: 1, y: 2, w: 2, h: 5 })
    ed.rotate()
    ed.deselect()
    expect(ed.bmp!.get(4, 3)).toBe(RED)
    expect(ed.bmp!.get(1, 2)).toBe(0)
    ed.undo()
    expect(ed.bmp!.get(1, 2)).toBe(RED)
    expect(ed.bmp!.get(4, 3)).toBe(0)
  })

  it('rotates a square image in place when nothing is selected', () => {
    const ed = setup()
    ed.down(at(0, 0))
    ed.up(at(0, 0))
    ed.rotate()
    expect(ed.bmp!.get(7, 0)).toBe(RED)
    expect(ed.bmp!.get(0, 0)).toBe(0)
    expect(ed.selection).toBeNull()
    expect(ed.tool).toBe('pencil')
    ed.undo()
    expect(ed.bmp!.get(0, 0)).toBe(RED)
  })

  it('floats a non-square image when nothing is selected, keeping its size', () => {
    const ed = new Editor(['#ff0000'])
    ed.addSprite(newSprite('wide', 4, 2), 0, 0)
    ed.activate('wide')
    ed.rotate()
    expect(ed.tool).toBe('select')
    expect(ed.selection).toEqual({ x: 1, y: -1, w: 2, h: 4 })
    ed.deselect()
    expect([ed.bmp!.width, ed.bmp!.height]).toEqual([4, 2])
  })

  it('draws a rectangle', () => {
    const ed = setup()
    ed.setColor(BLUE)
    ed.setTool('rect')
    ed.down(at(1, 1))
    ed.move(at(4, 3))
    expect(ed.bmp!.get(1, 1)).toBe(0) // preview only
    ed.up(at(4, 3))
    expect(ed.bmp!.get(4, 3)).toBe(BLUE)
    expect(ed.bmp!.get(2, 2)).toBe(0)
  })
})

describe('undo history', () => {
  it('forgets the oldest changes past its memory, never the newest', () => {
    const h = new History<{ id: number; bytes: number }>((c) => c.bytes)
    for (let id = 0; id < 10; id++) h.push({ id, bytes: UNDO_BYTES / 4 })
    const undone: number[] = []
    for (let c; (c = h.undo()); ) undone.push(c.id)
    expect(undone).toEqual([9, 8, 7, 6])
    // Undone, they still count: redo brings them all back.
    for (let i = 0; i < 4; i++) h.redo()
    expect(h.canRedo).toBe(false)
    // One change bigger than the memory is kept, alone.
    h.push({ id: 10, bytes: UNDO_BYTES * 2 })
    expect(h.undo()?.id).toBe(10)
    expect(h.canUndo).toBe(false)
  })
})

describe('board', () => {
  it('saves and reads positions and the board color', () => {
    const placements = new Map([['slime', { x: 24, y: -8 }], ['hero', { x: 0, y: 0 }]])
    const text = serializeBoard({ placements, groups: new Map(), background: null, paletteRows: null })
    expect(text).toContain('"hero": { "x": 0, "y": 0 },\n    "slime"')
    expect(text).not.toContain('background')
    expect(parseBoard(text)).toEqual({ placements: new Map([['hero', { x: 0, y: 0 }], ['slime', { x: 24, y: -8 }]]), groups: new Map(), background: null, paletteRows: null })
    expect(parseBoard('{"sprites": {"bad": {"x": 1.5, "y": 0}}}').placements.size).toBe(0)
    const parsed = parseBoard(serializeBoard({ placements, groups: new Map([['forest', { x: 0, y: -8, w: 40, h: 24 }]]), background: '#2a2a33', paletteRows: 4 }))
    expect(parsed.background).toBe('#2a2a33')
    expect(parsed.paletteRows).toBe(4)
    expect(parseBoard('{"background": "nope"}').background).toBeNull()
  })

  it('finds free space and lays out unplaced sprites', () => {
    const taken = [{ x: 0, y: 0, w: 16, h: 16 }]
    const p = findFreeSpot(16, 16, { x: 0, y: 0 }, taken, BOARD_GAP)
    expect(overlaps({ ...p, w: 16, h: 16 }, taken[0], 8)).toBe(false)
    const layout = shelfLayout([{ name: 'a', w: 16, h: 16 }, { name: 'b', w: 16, h: 16 }], { x: 0, y: 40 })
    expect(layout.get('a')).toEqual({ x: 0, y: 40 })
    expect(layout.get('b')!.x).toBeGreaterThanOrEqual(24)
  })

  function board() {
    const ed = new Editor(['#ff0000', '#0000ff'])
    ed.addSprite(newSprite('hero', 8, 8), 0, 0)
    ed.addSprite(newSprite('slime', 8, 8), 20, 0)
    return ed
  }

  function click(ed: Editor, x: number, y: number) {
    ed.down(at(x, y))
    ed.up(at(x, y))
  }

  it('long press picks from any sprite, or the board color', () => {
    const ed = board()
    const blue = hexToColor('#0000ff')
    const red = hexToColor('#ff0000')
    ed.sprites.get('slime')!.sprite.frames[0].set(1, 1, blue)
    ed.pickAt({ x: 21, y: 1 }, '#ff0000')
    expect(ed.color).toBe(blue)
    expect(ed.active).not.toBe('slime') // picking does not focus
    ed.pickAt({ x: 21, y: 2 }, '#ff0000') // transparent pixel: board color
    expect(ed.color).toBe(red)
    ed.pickAt({ x: 21, y: 1 }, '#ff0000')
    ed.pickAt({ x: 50, y: 50 }, '#123456') // off-palette board color
    expect(ed.color).toBe(blue)
  })

  it('picks a see-through pixel as its own color, a palette color like any other', () => {
    const ed = board()
    const ghost = hexToColor('#ff000080')
    ed.sprites.get('slime')!.sprite.frames[0].set(1, 1, ghost)
    ed.sprites.get('slime')!.sprite.frames[0].set(1, 3, hexToColor('#00000040'))
    expect(ed.pickAt({ x: 21, y: 1 }, '#ff0000').ok).toBe(false)
    ed.setPalette([...ed.palette, '#ff000080'], {})
    ed.pickAt({ x: 21, y: 1 }, '#ff0000')
    expect(ed.color).toBe(ghost)
    // Of another opacity, it is another color, not in the palette.
    expect(ed.pickAt({ x: 21, y: 3 }, '#ff0000').ok).toBe(false)
    expect(ed.color).toBe(ghost)
  })

  it('focuses another sprite on the first press, draws on the next', () => {
    const ed = board()
    click(ed, 21, 2)
    expect(ed.active).toBe('slime')
    expect(ed.sprites.get('slime')!.sprite.frames[0].get(1, 2)).toBe(0)
    click(ed, 21, 2)
    expect(ed.sprites.get('slime')!.sprite.frames[0].get(1, 2)).toBe(RED)
    click(ed, 12, 2) // between the two: nothing
    expect(ed.active).toBe('slime')
    expect(ed.canUndo).toBe(true)
  })

  it('undoes across sprites, in order', () => {
    const ed = board()
    const edits: string[] = []
    ed.onEdit = (n) => edits.push(n)
    click(ed, 1, 1) // focus hero
    click(ed, 1, 1)
    click(ed, 21, 1) // focus slime
    click(ed, 21, 1)
    ed.undo()
    expect(ed.sprites.get('slime')!.sprite.frames[0].get(1, 1)).toBe(0)
    expect(ed.sprites.get('hero')!.sprite.frames[0].get(1, 1)).toBe(RED)
    ed.undo()
    expect(ed.active).toBe('hero')
    expect(ed.sprites.get('hero')!.sprite.frames[0].get(1, 1)).toBe(0)
    expect(edits).toEqual(['hero', 'slime', 'slime', 'hero'])
  })

  it('moves a sprite with the Move tool, undoably', () => {
    const ed = board()
    let moved = 0
    ed.onMoved = () => moved++
    ed.setTool('move')
    ed.down(at(22, 3))
    ed.move(at(30, 13))
    ed.up(at(30, 13))
    expect(ed.rectOf('slime')).toEqual({ x: 28, y: 10, w: 8, h: 8 })
    ed.undo()
    expect(ed.rectOf('slime')).toEqual({ x: 20, y: 0, w: 8, h: 8 })
    expect(moved).toBe(2)
  })

  it('tells the interface a copy can be pasted, with the selection still there', () => {
    const ed = board()
    click(ed, 0, 0) // focus hero
    ed.selectAll()
    const revision = ed.revision
    ed.copy()
    expect(ed.revision).toBeGreaterThan(revision)
    expect(ed.selection).not.toBeNull()
    expect(ed.clipboard).not.toBeNull()
  })

  it('pastes into another sprite', () => {
    const ed = board()
    click(ed, 0, 0) // focus hero
    click(ed, 0, 0)
    ed.copy()
    ed.activate('slime')
    ed.paste()
    ed.deselect()
    expect(ed.sprites.get('slime')!.sprite.frames[0].get(0, 0)).toBe(RED)
  })

  it('changes the palette and replaces a color in every sprite as one undo step', () => {
    const ed = board()
    const palettes: string[][] = []
    ed.onPalette = (p) => palettes.push(p.colors)
    const before = [...ed.palette]
    click(ed, 0, 0) // focus hero
    click(ed, 0, 0)
    click(ed, 20, 0) // focus slime
    click(ed, 20, 0)
    const after = { colors: [colorToHex(BLUE)], shadows: { [colorToHex(BLUE)]: colorToHex(BLUE) }, rows: 2 }
    expect(ed.changePalette(after, new Map([[RED, BLUE]])).sort()).toEqual(['hero', 'slime'])
    expect(ed.palette).toEqual([colorToHex(BLUE)])
    expect(ed.paletteRows).toBe(2)
    ed.undo()
    expect(ed.sprites.get('hero')!.sprite.frames[0].get(0, 0)).toBe(RED)
    expect(ed.sprites.get('slime')!.sprite.frames[0].get(0, 0)).toBe(RED)
    // Undo brings the palette back with the pixels, and says so to save it.
    expect(ed.palette).toEqual(before)
    expect(ed.paletteRows).toBe(null)
    ed.redo()
    expect(ed.palette).toEqual([colorToHex(BLUE)])
    expect(ed.sprites.get('hero')!.sprite.frames[0].get(0, 0)).toBe(BLUE)
    expect(palettes).toEqual([[colorToHex(BLUE)], before, [colorToHex(BLUE)]])
  })

  it('undoes a change of the palette alone, and keeps it through a sprite renamed', () => {
    const ed = board()
    const before = [...ed.palette]
    ed.changePalette({ colors: [...before, '#123456'], shadows: {}, rows: null })
    ed.renameSprite('hero', 'knight')
    ed.undo()
    expect(ed.palette).toEqual(before)
  })

  it('counts the pixels of each color in every image', () => {
    const ed = board()
    click(ed, 0, 0) // focus hero
    click(ed, 0, 0)
    expect(ed.colorUsage().get(RED)).toBe(1)
  })

  it('samples the colors of every image, darkest first, each once', () => {
    const ed = board()
    expect(ed.imageColors()).toEqual([])
    click(ed, 0, 0) // focus hero
    click(ed, 0, 0)
    expect(ed.imageColors()).toEqual([colorToHex(RED)])
    ed.sprites.get('slime')!.sprite.frames[0].set(1, 1, hexToColor('#00000080'))
    ed.sprites.get('slime')!.sprite.frames[0].set(2, 2, hexToColor('#ffffff'))
    ed.sprites.get('slime')!.sprite.frames[0].set(3, 3, RED)
    expect(ed.imageColors()).toEqual([colorToHex(RED), '#ffffff', '#00000080'])
  })

  it('keeps the drawing in place when resizing from the center', () => {
    const ed = board()
    ed.activate('slime')
    ed.resize(10, 10, 1, 1)
    expect(ed.rectOf('slime')).toEqual({ x: 19, y: -1, w: 10, h: 10 })
  })

  it('finds the closest free spot, touching allowed', () => {
    const taken = [{ x: 0, y: 0, w: 16, h: 16 }]
    expect(findFreeSpot(8, 8, { x: 10, y: 2 }, taken, 0)).toEqual({ x: 16, y: 2 })
    expect(resolveOverlaps([], [
      { name: 'a', rect: { x: 0, y: 0, w: 8, h: 8 } },
      { name: 'b', rect: { x: 0, y: 1, w: 8, h: 8 } },
    ])).toEqual(new Map([['b', { x: 0, y: 8 }]]))
  })

  it('pushes a sprite dropped onto another to the closest free spot', () => {
    const ed = board()
    ed.setTool('move')
    ed.down(at(21, 1))
    ed.move(at(5, 2)) // slime now at (4, 1), on top of hero
    expect(ed.placeBlocked).toBe(true)
    ed.up(at(5, 2))
    expect(ed.rectOf('slime')).toEqual({ x: 8, y: 1, w: 8, h: 8 })
    ed.undo()
    expect(ed.rectOf('slime')).toEqual({ x: 20, y: 0, w: 8, h: 8 })
  })

  it('pushes neighbours aside when a sprite grows, in one undo step', () => {
    const ed = board()
    ed.activate('hero')
    ed.resize(24, 8, 0, 0)
    expect(ed.rectOf('hero')).toEqual({ x: 0, y: 0, w: 24, h: 8 })
    expect(overlaps(ed.rectOf('hero')!, ed.rectOf('slime')!)).toBe(false)
    ed.undo()
    expect(ed.rectOf('slime')).toEqual({ x: 20, y: 0, w: 8, h: 8 })
    expect(ed.rectOf('hero')).toEqual({ x: 0, y: 0, w: 8, h: 8 })
  })

  it('separates sprites that overlap when the board is opened', () => {
    const ed = new Editor(['#ff0000'])
    ed.addSprite(newSprite('a', 8, 8), 0, 0)
    ed.addSprite(newSprite('b', 8, 8), 4, 4)
    expect(ed.untangle()).toBe(true)
    expect(overlaps(ed.rectOf('a')!, ed.rectOf('b')!)).toBe(false)
    expect(ed.rectOf('a')).toEqual({ x: 0, y: 0, w: 8, h: 8 })
  })

  it('finds a spot as close as trying every position flush against a sprite', () => {
    type R = { x: number; y: number; w: number; h: number }
    // Every such position, closest first: slow, but plainly right.
    const everySpot = (w: number, h: number, near: { x: number; y: number }, taken: R[], gap: number) => {
      const xs = new Set([near.x, ...taken.flatMap((r) => [r.x - w - gap, r.x + r.w + gap])])
      const ys = new Set([near.y, ...taken.flatMap((r) => [r.y - h - gap, r.y + r.h + gap])])
      const spots = [...xs].flatMap((x) => [...ys].map((y) => ({ x, y })))
      const free = spots.filter((p) => !taken.some((r) => overlaps({ ...p, w, h }, r, gap)))
      return Math.min(...free.map((p) => (p.x - near.x) ** 2 + (p.y - near.y) ** 2))
    }
    let seed = 7
    const rand = (n: number) => (seed = (seed * 16807) % 2147483647) % n
    for (let round = 0; round < 300; round++) {
      const taken = Array.from({ length: 1 + rand(40) }, () => ({ x: rand(120), y: rand(120), w: 1 + rand(30), h: 1 + rand(30) }))
      const [w, h, gap] = [1 + rand(20), 1 + rand(20), rand(3) * 4]
      const near = { x: rand(150) - 15, y: rand(150) - 15 }
      const p = findFreeSpot(w, h, near, taken, gap)
      expect(taken.some((r) => overlaps({ ...p, w, h }, r, gap))).toBe(false)
      expect((p.x - near.x) ** 2 + (p.y - near.y) ** 2).toBe(everySpot(w, h, near, taken, gap))
    }
  })

  it('finds a free spot at once on a board of thousands of sprites', () => {
    // Packed rows of sprites of every size: no room in between, the spot is at the edge.
    const items = Array.from({ length: 3000 }, (_, i) => ({ name: `s${i}`, w: 8 + ((i * 7) % 41), h: 8 + ((i * 13) % 37) }))
    const taken = [...shelfLayout(items, { x: 0, y: 0 })].map(([name, p]) => ({ ...p, w: items[Number(name.slice(1))].w, h: items[Number(name.slice(1))].h }))
    const b = boundsOf(taken)!
    const start = performance.now()
    const p = findFreeSpot(16, 16, { x: b.x + b.w / 2, y: b.y + b.h / 2 }, taken, BOARD_GAP)
    expect(performance.now() - start).toBeLessThan(250)
    expect(taken.some((r) => overlaps({ ...p, w: 16, h: 16 }, r, 8))).toBe(false)
  })

  it('keeps the place of a sprite that could not be read', () => {
    const ed = board()
    ed.unread = new Map([['lost', { x: 40, y: 0 }], ['hero', { x: 99, y: 99 }]])
    const { placements } = ed.boardFile()
    expect(placements.get('lost')).toEqual({ x: 40, y: 0 })
    expect(placements.get('hero')).toEqual({ x: 0, y: 0 })
    expect(placements.size).toBe(3)
  })
})

describe('characters of a font', () => {
  it('adds a cell for each one missing, in rows under the others, as one step of undo', () => {
    const ed = new Editor(['#ff0000'])
    const sheet = blankFont(6, 10)
    sheet.set(1, 1, 0xff0000ff)
    ed.addSprite({ name: 'fonts/tiny', meta: defaultMeta(sheet.width, sheet.height), frames: [sheet] }, 0, 0)
    ed.addSprite(newSprite('hero', 8, 8), 0, sheet.height)
    expect(ed.addCharacters('я')).toBe('Pick a font first.')
    ed.activate('fonts/tiny')
    expect(ed.addCharacters('abc é')).toContain('already')
    expect(ed.addCharacters('Привет, мир')).toBeNull()
    expect(ed.sprite!.meta.characters).toBe('Пвеимрт')
    expect([ed.bmp!.width, ed.bmp!.height]).toEqual([96, 140])
    expect(ed.bmp!.get(1, 1)).toBe(0xff0000ff)
    // What was under it makes room.
    expect(overlaps(ed.rectOf('hero')!, ed.rectOf('fonts/tiny')!)).toBe(false)
    ed.undo()
    expect(ed.sprite!.meta.characters).toBeUndefined()
    expect(ed.bmp!.height).toBe(130)
    expect(ed.rectOf('hero')).toMatchObject({ x: 0, y: 130 })
    ed.redo()
    expect([ed.sprite!.meta.characters, ed.bmp!.height]).toEqual(['Пвеимрт', 140])
    // As high as the editor draws: 51 rows of 10 pixels.
    const kanji = String.fromCodePoint(...Array.from({ length: 700 }, (_, i) => 0x4e00 + i))
    expect(ed.addCharacters(kanji)).toBe('700 characters are missing, and the font has room for 602 more: a font is 512 pixels high at most.')
  })

  it('lists them in a file beside the image, a file of the font', async () => {
    const project = new Project(new MemoryStorage({ 'fonts/tiny.png': 'png', 'fonts/tiny.json': 'own', 'fonts/lost.json': '{}' }))
    const board = await project.readBoard()
    expect([...board.keys()]).toEqual(['fonts/tiny'])
    expect(board.get('fonts/tiny')!.value.json).toBe('own')
    expect(project.kindOf('fonts/tiny.json')).toEqual({ kind: 'item', name: 'fonts/tiny' })
  })
})

describe('reading a whole folder', () => {
  const folder = (files: Record<string, string>) => new MemoryStorage(files)

  it('lists the board as one read per folder: sprites, then tilesets, then fonts', async () => {
    const project = new Project(folder({
      'sprites/slime.json': '{"version":1,"frameWidth":8,"frameHeight":8,"frames":[{"duration":100}]}',
      'sprites/hero.png': 'png',
      'sprites/hero.json': 'meta',
      'sprites/Bad Name.png': 'png',
      'tiles/grass.png': 'png',
      'tiles/water.json': '[]',
      'fonts/tiny.png': 'png',
    }))
    const board = await project.readBoard()
    expect([...board.keys()]).toEqual(['hero', 'slime', 'tiles/grass', 'fonts/tiny'])
    expect(board.get('hero')!.value.json).toBe('meta')
    expect(board.get('slime')!.value.png).toBeNull()
    // A sprite drawn nowhere yet: its JSON alone, blank frames.
    const slime = await project.spriteFrom('slime', board.get('slime')!.value)
    expect(slime.frames[0].width).toBe(8)
  })

  it('reads every map and sound, each one that cannot be read as its error', async () => {
    const project = new Project(folder({
      'maps/town.json': '{"version":1,"x":0,"y":0,"width":2,"height":1,"tilesets":[],"cells":[],"actors":[]}',
      'maps/broken.json': '{',
      'sounds/jump.json': '{"texture":"square","pitch":[40],"volume":[8]}',
    }))
    const maps = await project.maps.loadAll()
    expect([...maps.keys()]).toEqual(['broken', 'town'])
    expect(maps.get('broken')!.value).toBeInstanceOf(Error)
    expect((maps.get('broken')!.value as Error).message).toContain('The map "broken" could not be read')
    expect(maps.get('town')!.value).not.toBeInstanceOf(Error)
    expect([...(await project.sounds.loadAll()).keys()]).toEqual(['jump'])
  })
})

describe('storage', () => {
  it('asks the server for a few files at a time, however many are read at once', async () => {
    let running = 0
    let most = 0
    vi.stubGlobal('location', { search: '' })
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/__lucarne/info') return Response.json({ name: 'game' })
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 1))
      running--
      return new Response(new Uint8Array([1]))
    })
    try {
      const storage = await openStorage()
      const files = await Promise.all(Array.from({ length: 2000 }, (_, i) => storage.read(`sprites/s${i}.png`)))
      expect(files.every((f) => f?.[0] === 1)).toBe(true)
      expect(most).toBeGreaterThan(1)
      expect(most).toBeLessThanOrEqual(16)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('animation frames', () => {
  const RED = hexToColor('#ff0000')
  const setup = () => {
    const ed = new Editor(['#ff0000'])
    ed.addSprite(newSprite('hero', 4, 4), 0, 0)
    ed.activate('hero')
    return ed
  }

  it('adds, edits and removes frames, undoing each step', () => {
    const ed = setup()
    ed.addFrame()
    expect(ed.sprite!.meta.frames).toHaveLength(2)
    expect(ed.frame).toBe(1)
    ed.down({ x: 1, y: 1, shift: false, alt: false })
    ed.up({ x: 1, y: 1, shift: false, alt: false })
    expect(ed.sprite!.frames[1].get(1, 1)).toBe(RED)
    expect(ed.sprite!.frames[0].get(1, 1)).not.toBe(RED)
    ed.duplicateFrame()
    expect(ed.sprite!.frames[2].get(1, 1)).toBe(RED)
    ed.deleteFrame()
    expect(ed.sprite!.meta.frames).toHaveLength(2)
    ed.undo() // delete
    ed.undo() // duplicate
    expect(ed.sprite!.meta.frames).toHaveLength(2)
    ed.undo() // pixel
    expect(ed.sprite!.frames[1].get(1, 1)).not.toBe(RED)
    ed.undo() // add
    expect(ed.sprite!.meta.frames).toHaveLength(1)
  })

  it('reorders frames and keeps one frame at least', () => {
    const ed = setup()
    ed.down({ x: 0, y: 0, shift: false, alt: false })
    ed.up({ x: 0, y: 0, shift: false, alt: false })
    ed.addFrame()
    ed.moveFrame(-1)
    expect(ed.frame).toBe(0)
    expect(ed.sprite!.frames[1].get(0, 0)).toBe(RED)
    ed.deleteFrame()
    ed.deleteFrame()
    expect(ed.sprite!.meta.frames).toHaveLength(1)
  })

  it('take their time and boxes with them: added, moved, deleted', () => {
    const ed = setup()
    const meta = ed.sprite!.meta
    meta.frames = [{ duration: 100, boxes: [{ tag: 0, x: 0, y: 0, width: 1, height: 1 }] }]
    const frames = () => ed.sprite!.meta.frames.map((f) => [f.duration, f.boxes?.[0]?.width])
    ed.addFrame()
    expect(frames()).toEqual([[100, 1], [100, 1]])
    Object.assign(ed.sprite!.meta.frames[1], { duration: 200, boxes: [{ tag: 0, x: 0, y: 0, width: 2, height: 1 }] })
    ed.duplicateFrame()
    expect(frames()).toEqual([[100, 1], [200, 2], [200, 2]])
    Object.assign(ed.sprite!.meta.frames[2], { duration: 300, boxes: [{ tag: 0, x: 0, y: 0, width: 3, height: 1 }] })
    ed.moveFrameTo(2, 0)
    expect([frames(), ed.frame]).toEqual([[[300, 3], [100, 1], [200, 2]], 0])
    // The last one deleted, the one before it is shown.
    ed.setFrameIndex(2)
    ed.deleteFrame()
    expect([frames(), ed.frame]).toEqual([[[300, 3], [100, 1]], 1])
    ed.undo()
    expect(frames()).toEqual([[300, 3], [100, 1], [200, 2]])
  })

  it('sets one fps for the whole animation, undoably', () => {
    const ed = setup()
    ed.addFrame()
    ed.setFps(4)
    expect(ed.sprite!.meta.frames.map((f) => f.duration)).toEqual([250, 250])
    expect(ed.fps).toBe(4)
    ed.undo()
    expect(ed.fps).toBe(10)
    ed.setFps(60) // capped to MAX_FPS
    expect(ed.fps).toBe(24)
    ed.setFps(0) // raised to MIN_FPS
    expect(ed.fps).toBe(2)
  })

  it('resizes every frame', () => {
    const ed = setup()
    ed.addFrame()
    ed.resize(6, 6, 0, 0)
    expect(ed.sprite!.frames.map((b) => b.width)).toEqual([6, 6])
    ed.undo()
    expect(ed.sprite!.frames.map((b) => b.width)).toEqual([4, 4])
  })

  it('plays from the current frame and stops when drawing', () => {
    const ed = setup()
    ed.addFrame()
    ed.setFrameIndex(0)
    ed.play()
    expect(ed.playing).toBe(true)
    expect(ed.playIndex).toBe(0)
    ed.down({ x: 0, y: 0, shift: false, alt: false })
    ed.up({ x: 0, y: 0, shift: false, alt: false })
    expect(ed.playing).toBe(false)
  })
})

describe('lospec', () => {
  it('finds the palette name in a link or a slug', () => {
    expect(lospecSlug('https://lospec.com/palette-list/sweetie-16')).toBe('sweetie-16')
    expect(lospecSlug('lospec.com/palette-list/Sweetie-16.json')).toBe('sweetie-16')
    expect(lospecSlug(' endesga-32 ')).toBe('endesga-32')
    expect(lospecSlug('https://evil.example/palette-list/sweetie-16')).toBeNull()
    expect(lospecSlug('https://lospec.com/other/x')).toBeNull()
    expect(lospecSlug('not a name!')).toBeNull()
    expect(lospecSlug('')).toBeNull()
  })
})

describe('sprite origin', () => {
  it('round-trips through the JSON, and is optional', () => {
    const meta = newSprite('a', 4, 4).meta
    expect(parseMeta(serializeMeta(meta)).origin).toBeUndefined()
    meta.origin = { x: 2, y: 3 }
    expect(parseMeta(serializeMeta(meta)).origin).toEqual({ x: 2, y: 3 })
  })

  it("is always there: the top left until moved, kept inside the sprite, never cleared", () => {
    const ed = new Editor(['#ff0000'])
    ed.addSprite(newSprite('hero', 8, 8), 0, 0)
    ed.activate('hero')
    expect(ed.origin).toEqual({ x: 0, y: 0 })
    ed.setTool('origin')
    const click = (x: number, y: number) => (ed.down(at(x, y)), ed.up(at(x, y)))
    click(3, 7)
    expect(ed.origin).toEqual({ x: 3, y: 7 })
    // A click on it again leaves it there.
    click(3, 7)
    expect(ed.origin).toEqual({ x: 3, y: 7 })
    // Dragged off the sprite: kept on its edge, one undo step.
    ed.down(at(3, 7))
    ed.move(at(20, -4))
    ed.up(at(20, -4))
    expect(ed.origin).toEqual({ x: 7, y: 0 })
    ed.undo()
    expect(ed.origin).toEqual({ x: 3, y: 7 })
    // Back on the top left, the file leaves it out: that is the default.
    click(0, 0)
    expect(ed.sprite!.meta.origin).toBeUndefined()
    expect(ed.origin).toEqual({ x: 0, y: 0 })
  })
})

describe("a sprite's points", () => {
  /** A 3-frame 8 × 8 sprite at (10, 10), active. */
  function hero() {
    const ed = new Editor(['#ff0000'])
    ed.addSprite(newSprite('hero', 8, 8), 10, 10)
    ed.activate('hero')
    ed.addFrame()
    ed.addFrame()
    ed.setFrameIndex(0)
    return ed
  }
  const click = (ed: Editor, x: number, y: number) => (ed.down(at(x, y)), ed.up(at(x, y)))
  const where = (ed: Editor, name: string) => ed.sprite!.meta.frames.map((f) => f.points?.[name] ?? null)

  it('round-trip through the JSON, every name on every frame', () => {
    const meta = parseMeta(`{ "frameWidth": 8, "frameHeight": 8, "frames": [
      { "duration": 100, "points": { "hand": { "x": 1, "y": 2 }, "bad name": { "x": 0, "y": 0 } } },
      { "duration": 100, "points": { "hat": { "x": 4, "y": 0 } } },
      { "duration": 100 }
    ] }`)
    // A frame without a point takes the frame before's, or the first that has it.
    expect(meta.frames.map((f) => f.points)).toEqual([
      { hand: { x: 1, y: 2 }, hat: { x: 4, y: 0 } },
      { hand: { x: 1, y: 2 }, hat: { x: 4, y: 0 } },
      { hand: { x: 1, y: 2 }, hat: { x: 4, y: 0 } },
    ])
    const text = serializeMeta(meta)
    expect(text).toContain('{ "duration": 100, "points": { "hand": { "x": 1, "y": 2 }, "hat": { "x": 4, "y": 0 } } }')
    expect(parseMeta(text)).toEqual(meta)
    expect(parseMeta(serializeMeta(newSprite('a', 4, 4).meta)).frames).toEqual([{ duration: 100 }])
  })

  it('are placed on every frame by their first click, then moved on the frame shown', () => {
    const ed = hero()
    expect(ed.addPoint('bad name')).toMatch(/one word/)
    expect(ed.addPoint('hand')).toBeNull()
    expect([ed.tool, ed.point, ed.pointNames]).toEqual(['point', 'hand', ['hand']])
    expect(where(ed, 'hand')).toEqual([null, null, null])
    click(ed, 13, 14)
    expect(where(ed, 'hand')).toEqual([{ x: 3, y: 4 }, { x: 3, y: 4 }, { x: 3, y: 4 }])
    ed.setFrameIndex(1)
    // Dragged out of the frame, it stays on its edge.
    ed.down(at(12, 15))
    ed.move(at(12, 30))
    ed.up(at(12, 30))
    expect(where(ed, 'hand')).toEqual([{ x: 3, y: 4 }, { x: 2, y: 7 }, { x: 3, y: 4 }])
    expect(ed.addPoint('hand')).toMatch(/already/)
    ed.undo()
    expect(where(ed, 'hand')).toEqual([{ x: 3, y: 4 }, { x: 3, y: 4 }, { x: 3, y: 4 }])
    ed.undo()
    expect(ed.sprite!.meta.frames.every((f) => !f.points)).toBe(true)
  })

  it('follow the frames, and are renamed and deleted on every frame', () => {
    const ed = hero()
    ed.addPoint('hand')
    click(ed, 13, 14)
    ed.setFrameIndex(2)
    click(ed, 11, 11)
    ed.duplicateFrame() // frame 3, a copy of 2
    ed.moveFrameTo(3, 0)
    expect(where(ed, 'hand')).toEqual([{ x: 1, y: 1 }, { x: 3, y: 4 }, { x: 3, y: 4 }, { x: 1, y: 1 }])
    ed.deleteFrame()
    expect(where(ed, 'hand')).toEqual([{ x: 3, y: 4 }, { x: 3, y: 4 }, { x: 1, y: 1 }])
    expect(ed.renamePoint('hand', 'grip')).toBeNull()
    expect([ed.pointNames, ed.point]).toEqual([['grip'], 'grip'])
    ed.resize(10, 10, 1, 2)
    expect(where(ed, 'grip')).toEqual([{ x: 4, y: 6 }, { x: 4, y: 6 }, { x: 2, y: 3 }])
    ed.deletePoint('grip')
    expect([ed.pointNames, ed.tool]).toEqual([[], 'pencil'])
    expect(ed.sprite!.meta.frames.every((f) => !f.points)).toBe(true)
    ed.undo()
    expect(ed.pointNames).toEqual(['grip'])
  })

  it('stay chosen on another sprite that has the point, not on one without', () => {
    const ed = hero()
    ed.addPoint('hand')
    click(ed, 13, 14)
    ed.addSprite(newSprite('idle', 8, 8), 30, 10)
    ed.addSprite(newSprite('coin', 8, 8), 50, 10)
    ed.sprites.get('idle')!.sprite.meta.frames[0].points = { hand: { x: 0, y: 0 } }
    ed.activate('idle')
    expect([ed.tool, ed.point]).toEqual(['point', 'hand'])
    ed.activate('coin')
    expect([ed.tool, ed.point]).toEqual(['pencil', null])
  })
})

describe("a sprite's boxes", () => {
  const at = (x: number, y: number) => ({ x, y, shift: false, alt: false })
  /** An 8 × 8 sprite of 3 frames at (10, 10), active, its solid box chosen. */
  function hero() {
    const ed = new Editor(['#ff0000'])
    const s = newSprite('hero', 8, 8)
    s.frames.push(new Bitmap(8, 8), new Bitmap(8, 8))
    s.meta.frames.push({ duration: 100 }, { duration: 100 })
    ed.addSprite(s, 10, 10)
    ed.activate('hero')
    expect(ed.addBox('solid')).toBe(null)
    return ed
  }
  const click = (ed: Editor, x: number, y: number) => (ed.down(at(x, y)), ed.up(at(x, y)))
  function drag(ed: Editor, from: [number, number], to: [number, number]) {
    ed.down(at(...from))
    ed.move(at(...to))
    ed.up(at(...to))
  }
  const boxes = (ed: Editor) => ed.sprite!.meta.frames.map((f) => f.boxes ?? [])

  it('are drawn from corner to corner, both pixels in, kept inside the frame', () => {
    const ed = hero()
    const edited: string[] = []
    ed.onEdit = (n) => edited.push(n)
    drag(ed, [16, 17], [12, 30])
    expect(ed.spriteBoxes).toEqual([{ tag: 0, x: 2, y: 7, width: 5, height: 1 }])
    // A new drag replaces it.
    drag(ed, [11, 11], [12, 12])
    expect(ed.spriteBoxes).toEqual([{ tag: 0, x: 1, y: 1, width: 2, height: 2 }])
    expect(edited).toEqual(['hero', 'hero'])
  })

  it('go on every frame the first time a box is drawn, then on the frame shown', () => {
    const ed = hero()
    drag(ed, [10, 16], [17, 17])
    expect(boxes(ed)).toEqual([0, 1, 2].map(() => [{ tag: 0, x: 0, y: 6, width: 8, height: 2 }]))
    ed.setFrameIndex(1)
    drag(ed, [10, 15], [17, 17])
    expect(boxes(ed).map((f) => f[0].y)).toEqual([6, 5, 6])
    // A click in it takes it off the frame shown only: a frame of a hit without a hurt box.
    click(ed, 12, 16)
    expect(boxes(ed).map((f) => f.length)).toEqual([1, 0, 1])
    // A click anywhere else changes nothing, and says to drag.
    const said: string[] = []
    ed.onMessage = (m) => said.push(m)
    ed.setFrameIndex(0)
    click(ed, 12, 12)
    ed.setFrameIndex(1)
    click(ed, 12, 12)
    expect(boxes(ed).map((f) => f.length)).toEqual([1, 0, 1])
    expect(said).toEqual(['Drag to draw it again; a click in the box takes it off this frame', 'Drag on the sprite to draw the box'])
  })

  it('are listed in the card as points are: chosen, added by their tag, deleted', () => {
    const ed = new Editor(['#ff0000'])
    ed.addSprite(newSprite('hero', 8, 8), 0, 0)
    ed.addSprite(newSprite('coin', 4, 4), 20, 0)
    ed.activate('hero')
    const saved: string[][] = []
    ed.onTags = (t) => saved.push(t)
    // No box chosen: the tool says where to pick one.
    expect(ed.toolApplies('box')).toBe(false)
    expect(ed.whyNot('box')).toBe("Pick a box in the image's card, or add one")
    // A tag of the game is chosen as it is; a new word becomes a tag of the game.
    expect(ed.addBox('solid')).toBe(null)
    expect([ed.tag, ed.tool, ed.boxList, saved]).toEqual([0, 'box', [0], []])
    expect(ed.addBox('hurt')).toBe(null)
    // Listed while chosen, not drawn yet (solid, never drawn, is forgotten), then for good.
    expect([ed.tag, ed.boxList, saved]).toEqual([1, [1], [['solid', 'hurt']]])
    drag(ed, [1, 1], [3, 3])
    ed.chooseBox(0)
    expect(ed.boxList).toEqual([1, 0])
    expect(ed.addBox('two words')).toBe("A box's tag is one word, as the code writes it: box('hurt')")
    // Another image without that box: not chosen there, and the pencil takes over.
    ed.activate('coin')
    expect([ed.tag, ed.tool, ed.boxList]).toEqual([null, 'pencil', []])
    ed.activate('hero')
    ed.chooseBox(1)
    expect([ed.tag, ed.tool]).toEqual([1, 'box'])
    // Deleted from every frame, as one undo step; the tag stays the game's.
    ed.deleteBox(1)
    expect([ed.tag, ed.tool, ed.boxList, ed.tags]).toEqual([null, 'pencil', [], ['solid', 'hurt']])
    ed.undo()
    expect(ed.spriteBoxes).toEqual([{ tag: 1, x: 1, y: 1, width: 3, height: 3 }])
  })

  it('are one per tag on each frame', () => {
    const ed = hero()
    ed.addBox('hurt')
    drag(ed, [11, 11], [16, 16])
    ed.chooseBox(0)
    drag(ed, [10, 16], [17, 17])
    expect(ed.spriteBoxes.map((b) => b.tag)).toEqual([0, 1])
    expect(ed.spriteBoxTags).toEqual([0, 1])
  })

  it('keep their tag when it is renamed: the art holds its slot, game.json its name', () => {
    const ed = hero()
    const saved: string[][] = []
    ed.onTags = (t) => saved.push(t)
    ed.addBox('hurt')
    drag(ed, [10, 10], [17, 17])
    expect(ed.renameTag(1, 'body')).toBe(null)
    expect(ed.renameTag(1, 'solid')).toBe('There is a tag named solid already')
    expect(ed.tags).toEqual(['solid', 'body'])
    expect(ed.spriteBoxes).toEqual([{ tag: 1, x: 0, y: 0, width: 8, height: 8 }])
    expect(saved).toEqual([['solid', 'hurt'], ['solid', 'body']])
    // A slot named nothing is taken again by the next tag.
    ed.tags = ['solid', '', 'water']
    ed.addBox('lava')
    expect(ed.tags).toEqual(['solid', 'lava', 'water'])
    // A tag unnamed on disk is no longer chosen.
    ed.loadTags(['solid'])
    expect([ed.tag, ed.tool]).toEqual([null, 'pencil'])
  })

  it('undo and redo as one step each', () => {
    const ed = hero()
    drag(ed, [10, 10], [17, 17])
    drag(ed, [10, 16], [17, 17])
    ed.undo()
    expect(ed.spriteBoxes).toEqual([{ tag: 0, x: 0, y: 0, width: 8, height: 8 }])
    ed.undo()
    expect(ed.spriteBoxes).toEqual([])
    ed.redo()
    ed.redo()
    expect(ed.spriteBoxes).toEqual([{ tag: 0, x: 0, y: 6, width: 8, height: 2 }])
  })

  it('follow their frames when frames are added, duplicated, moved or deleted', () => {
    const ed = hero()
    drag(ed, [10, 10], [17, 17])
    ed.setFrameIndex(2)
    click(ed, 12, 12)
    expect(boxes(ed).map((f) => f.length)).toEqual([1, 1, 0])
    ed.moveFrameTo(2, 0)
    expect(boxes(ed).map((f) => f.length)).toEqual([0, 1, 1])
    ed.duplicateFrame()
    expect(boxes(ed).map((f) => f.length)).toEqual([0, 0, 1, 1])
    ed.deleteFrame()
    expect(boxes(ed).map((f) => f.length)).toEqual([0, 1, 1])
  })

  it('stay on their pixels when the sprite is resized, cut to the new frame', () => {
    const ed = hero()
    drag(ed, [12, 14], [15, 17])
    ed.resize(12, 12, 2, 2)
    expect(ed.spriteBoxes).toEqual([{ tag: 0, x: 4, y: 6, width: 4, height: 4 }])
    // Cut down to 6 × 6, the box is outside the frame: it goes.
    ed.resize(6, 6, 0, 0)
    expect(ed.spriteBoxes).toEqual([])
    ed.undo()
    ed.undo()
    expect(ed.spriteBoxes).toEqual([{ tag: 0, x: 2, y: 4, width: 4, height: 4 }])
  })

  it('round-trip through the JSON, in the frame\'s pixels, on their frame, and are optional', () => {
    const meta = newSprite('a', 8, 8).meta
    expect(parseMeta(serializeMeta(meta)).frames[0].boxes).toBeUndefined()
    meta.origin = { x: 4, y: 7 }
    meta.frames = [{ duration: 100, boxes: [{ tag: 0, x: 1, y: 5, width: 6, height: 3 }, { tag: 2, x: 0, y: 0, width: 8, height: 8 }] }, { duration: 100 }]
    const text = serializeMeta(meta)
    expect(text).toContain('    { "duration": 100, "boxes": [{ "tag": 0, "x": 1, "y": 5, "width": 6, "height": 3 }, { "tag": 2, "x": 0, "y": 0, "width": 8, "height": 8 }] },\n    { "duration": 100 }')
    expect(parseMeta(text).frames).toEqual(meta.frames)
    expect(parseMeta('{ "frames": [{ "duration": 100, "boxes": [{ "tag": 0, "x": 0, "y": 0, "width": 0, "height": 2 }, { "tag": 32, "x": 0, "y": 0, "width": 1, "height": 1 }] }] }').frames[0].boxes).toBeUndefined()
  })

  it('read an older sprite\'s single box as the first tag\'s, on every frame', () => {
    const meta = parseMeta('{ "frames": [{ "duration": 100 }, { "duration": 100 }], "box": { "x": 1, "y": 5, "width": 6, "height": 3 } }')
    expect(meta.frames.map((f) => f.boxes)).toEqual([0, 1].map(() => [{ tag: 0, x: 1, y: 5, width: 6, height: 3 }]))
    expect(serializeMeta(meta)).not.toContain('"box"')
  })
})

describe('a sprite placed on maps by itself', () => {
  it('is flagged in its file, one undo, and never a tileset or a font', () => {
    const ed = new Editor(['#ff0000'])
    ed.addSprite(newSprite('table', 4, 4), 0, 0)
    ed.addSprite(newSprite('tiles/floor', 16, 4), 10, 0)
    const edited: string[] = []
    ed.onEdit = (n) => edited.push(n)
    ed.activate('table')
    ed.setPlaceable(true)
    expect([ed.placeable, edited]).toEqual([true, ['table']])
    const json = serializeMeta(ed.sprite!.meta)
    expect(json).toContain('"place": true')
    expect(parseMeta(json).place).toBe(true)
    expect(parseMeta(serializeMeta({ ...ed.sprite!.meta, place: undefined })).place).toBeUndefined()
    ed.undo()
    expect(ed.placeable).toBe(false)
    ed.redo()
    expect(ed.placeable).toBe(true)
    ed.activate('tiles/floor')
    ed.setPlaceable(true)
    expect(ed.placeable).toBe(false)
  })
})

describe('boxes of a tileset', () => {
  const at = (x: number, y: number) => ({ x, y, shift: false, alt: false })
  /** A tileset of 8 × 2 tiles of 4 pixels, active, its solid box chosen. */
  function tileset() {
    const ed = new Editor(['#ff0000'])
    ed.tileSize = 4
    ed.addSprite(newSprite('tiles/outdoor', 8 * 4, 8), 0, 0)
    ed.activate('tiles/outdoor')
    ed.addBox('solid')
    return ed
  }
  const click = (ed: Editor, x: number, y: number) => (ed.down(at(x, y)), ed.up(at(x, y)))
  function drag(ed: Editor, from: [number, number], to: [number, number]) {
    ed.down(at(...from))
    ed.move(at(...to))
    ed.up(at(...to))
  }

  it('belong to tilesets and sprites, not to fonts: there, the pencil takes over', () => {
    const ed = tileset()
    ed.addSprite(newSprite('fonts/small', 4, 4), 100, 0)
    expect(ed.toolApplies('box')).toBe(true)
    expect(ed.toolApplies('origin')).toBe(false)
    // The image's own tools are in its card: on a font, which has none, the pencil takes over.
    ed.activate('fonts/small')
    expect([ed.tool, ed.toolApplies('box')]).toEqual(['pencil', false])
    expect(ed.whyNot('box')).toBe("Pick a box in the image's card, or add one")
    ed.chooseBox(0)
    expect(ed.tag).toBe(null)
    expect(ed.sprite!.meta.boxes).toBeUndefined()
  })

  it('cover a whole tile with a click, and are taken off with a click in them', () => {
    const ed = tileset()
    const edited: string[] = []
    ed.onEdit = (n) => edited.push(n)
    click(ed, 5, 6)
    expect(ed.tileBoxes).toEqual([{ column: 1, row: 1, tag: 0, x: 0, y: 0, width: 4, height: 4 }])
    click(ed, 6, 5)
    expect(ed.tileBoxes).toEqual([])
    expect(ed.sprite!.meta.boxes).toBeUndefined()
    expect(edited).toEqual(['tiles/outdoor', 'tiles/outdoor'])
    // A click beside a tile's half box keeps it.
    drag(ed, [0, 2], [3, 3])
    click(ed, 1, 1)
    expect(ed.tileBoxes).toEqual([{ column: 0, row: 0, tag: 0, x: 0, y: 2, width: 4, height: 2 }])
    // The trash takes the box off every tile.
    click(ed, 9, 1)
    ed.deleteBox(0)
    expect([ed.tileBoxes, ed.tag, ed.tool]).toEqual([[], null, 'pencil'])
  })

  it('are one per tag on a tile, kept inside the tile pressed', () => {
    const ed = tileset()
    drag(ed, [8, 2], [30, 30])
    expect(ed.tileBoxes).toEqual([{ column: 2, row: 0, tag: 0, x: 0, y: 2, width: 4, height: 2 }])
    // A new box of the same tag replaces the old one.
    drag(ed, [9, 0], [9, 1])
    expect(ed.tileBoxes).toEqual([{ column: 2, row: 0, tag: 0, x: 1, y: 0, width: 1, height: 2 }])
    drag(ed, [0, 7], [1, 6])
    expect(ed.tileBoxes.map((b) => [b.column, b.row])).toEqual([[2, 0], [0, 1]])
    // Another tag on the same tile: water under the wall.
    ed.addBox('water')
    click(ed, 9, 1)
    expect(ed.tileBoxes.map((b) => [b.column, b.row, b.tag])).toEqual([[2, 0, 0], [2, 0, 1], [0, 1, 0]])
  })

  it('undo and redo as one step each', () => {
    const ed = tileset()
    click(ed, 0, 0)
    drag(ed, [0, 0], [1, 1])
    ed.undo()
    expect(ed.tileBoxes).toEqual([{ column: 0, row: 0, tag: 0, x: 0, y: 0, width: 4, height: 4 }])
    ed.undo()
    expect(ed.tileBoxes).toEqual([])
    ed.redo()
    ed.redo()
    expect(ed.tileBoxes).toEqual([{ column: 0, row: 0, tag: 0, x: 0, y: 0, width: 2, height: 2 }])
  })

  it('go with the rows cut off', () => {
    const ed = tileset()
    click(ed, 0, 0)
    click(ed, 0, 4)
    ed.resize(32, 4, 0, 0)
    expect(ed.tileBoxes.map((b) => b.row)).toEqual([0])
    ed.undo()
    expect(ed.tileBoxes.map((b) => b.row)).toEqual([0, 1])
  })

  it('go with the columns cut off, a tileset being as wide as its picture', () => {
    const ed = tileset()
    click(ed, 0, 0)
    click(ed, 24, 0)
    ed.resize(16, 8, 0, 0)
    expect(ed.tileBoxes.map((b) => b.column)).toEqual([0])
    ed.undo()
    expect(ed.tileBoxes.map((b) => b.column)).toEqual([0, 6])
  })

  it('are not drawn on a sprite: a sprite has boxes of its own, on its frames', () => {
    const ed = new Editor(['#ff0000'])
    ed.addSprite(newSprite('hero', 8, 8), 0, 0)
    ed.activate('hero')
    ed.addBox('solid')
    drag(ed, [0, 0], [7, 7])
    expect(ed.sprite!.meta.boxes).toBeUndefined()
    expect(ed.spriteBoxes).toEqual([{ tag: 0, x: 0, y: 0, width: 8, height: 8 }])
  })

  it('are saved one line per box, and read back cut to their tile; an older tileset\'s solid tiles are the first tag\'s', () => {
    const boxes = [
      { column: 3, row: 1, tag: 0, x: 0, y: 8, width: 16, height: 8 },
      { column: 0, row: 0, tag: 1, x: 0, y: 0, width: 16, height: 16 },
    ]
    const text = serializeTilesetTiles({ boxes, layers: [] })
    expect(text).toBe(
      [
        '{',
        '  "version": 1,',
        '  "boxes": [',
        '    { "column": 0, "row": 0, "tag": 1, "x": 0, "y": 0, "width": 16, "height": 16 },',
        '    { "column": 3, "row": 1, "tag": 0, "x": 0, "y": 8, "width": 16, "height": 8 }',
        '  ]',
        '}',
        '',
      ].join('\n'),
    )
    expect(parseTilesetTiles(text, 16)).toEqual({ boxes: [boxes[1], boxes[0]], layers: [] })
    const odd = '{ "solid": [{ "column": 1, "row": 0, "x": -2, "y": 4, "width": 30, "height": 4 }, { "column": 32, "row": 0, "x": 0, "y": 0, "width": 1, "height": 1 }, { "column": 2, "row": 0, "x": 0, "y": 0, "width": 0, "height": 4 }] }'
    expect(parseTilesetTiles(odd, 16).boxes).toEqual([{ column: 1, row: 0, tag: 0, x: 0, y: 4, width: 16, height: 4 }])
  })
})

describe('tileset animations', () => {
  const at = (x: number, y: number) => ({ x, y, shift: false, alt: false })
  const click = (ed: Editor, x: number, y: number) => (ed.down(at(x, y)), ed.up(at(x, y)))
  function tileset() {
    const ed = new Editor(['#ff0000'])
    ed.tileSize = 4
    ed.addSprite(newSprite('tiles/house', 8 * 4, 8), 0, 0)
    ed.activate('tiles/house')
    return ed
  }

  it('are made in a tileset\'s card, of any tiles in any order, a click adding the next frame', () => {
    const ed = tileset()
    expect(ed.addAnimation('torch')).toBeNull()
    expect([ed.tool, ed.animation]).toEqual(['animation', 'torch'])
    click(ed, 9, 5)
    click(ed, 1, 1)
    click(ed, 9, 5)
    expect(ed.chosenAnimation).toEqual({ name: 'torch', frames: [{ column: 2, row: 1 }, { column: 0, row: 0 }, { column: 2, row: 1 }], fps: 8 })
    ed.setAnimationFrame(1)
    ed.repeatAnimationFrame()
    expect(ed.chosenAnimation!.frames.map((f) => f.column)).toEqual([2, 0, 0, 2])
    // The last frame moved first, chosen; then deleted.
    ed.moveAnimationFrame(3, 0)
    expect([ed.chosenAnimation!.frames.map((f) => f.column), ed.animationFrame]).toEqual([[2, 2, 0, 0], 0])
    ed.deleteAnimationFrame()
    expect(ed.chosenAnimation!.frames.map((f) => f.column)).toEqual([2, 0, 0])
    ed.setAnimationFps(30)
    expect(ed.chosenAnimation!.fps).toBe(24)
    ed.undo()
    expect(ed.chosenAnimation!.fps).toBe(8)
    expect(ed.addAnimation('torch')).toBe('There is an animation named torch already')
    expect(ed.addAnimation('two words')).toBe("An animation's name is one word, as maps and the code write it: torch, water")
  })

  it('are renamed on every map, and not deleted while a map holds one', () => {
    const ed = tileset()
    const renamed: string[][] = []
    ed.onAnimationRenamed = (...a) => renamed.push(a)
    ed.animationUsers = (t, n) => (t === 'house' && n === 'water' ? ['town'] : [])
    ed.addAnimation('torch')
    expect(ed.renameAnimation('torch', 'water')).toBeNull()
    expect(renamed).toEqual([['house', 'torch', 'water']])
    expect(ed.deleteAnimation('water')).toBe('water is on the map town: erase it there first')
    ed.animationUsers = () => []
    expect(ed.deleteAnimation('water')).toBeNull()
    expect([ed.tileAnimations, ed.tool]).toEqual([[], 'pencil'])
  })

  it('renamed, are no step of undo, as the maps that follow are not: the history follows too', () => {
    const ed = tileset()
    ed.addAnimation('torch')
    click(ed, 1, 1)
    ed.renameAnimation('torch', 'flame')
    ed.undo()
    expect(ed.tileAnimations).toEqual([{ name: 'flame', frames: [], fps: 8 }])
    ed.redo()
    expect(ed.tileAnimations.map((a) => a.name)).toEqual(['flame'])
  })

  it('are saved one line each with the tileset\'s tiles, and read back', () => {
    const animations = [{ name: 'torch', fps: 6, frames: [{ column: 0, row: 3 }, { column: 5, row: 0 }] }]
    const text = serializeTilesetTiles({ boxes: [], layers: [], animations })
    expect(text).toContain('  "animations": [\n    { "name": "torch", "fps": 6, "frames": [[0, 3], [5, 0]] }\n  ]')
    expect(parseTilesetTiles(text, 16).animations).toEqual(animations)
  })
})

describe('autotile tilesets', () => {
  it('are saved with their format and frames, and read back', () => {
    const text = serializeTilesetTiles({ boxes: [], layers: [], format: 'dual', frames: [{ duration: 100 }, { duration: 200 }] })
    expect(text).toBe(['{', '  "version": 1,', '  "format": "dual",', '  "frames": [{ "duration": 100 }, { "duration": 200 }]', '}', ''].join('\n'))
    expect(parseTilesetTiles(text, 16)).toEqual({ boxes: [], layers: [], format: 'dual', frames: [{ duration: 100 }, { duration: 200 }] })
    expect(parseTilesetTiles('{ "format": "blob" }', 16).format).toBeUndefined()
  })

  it('are not resized, and are on one layer, all of their tiles, chosen in their card', () => {
    const ed = new Editor(['#ff0000'])
    ed.tileSize = 4
    ed.layers = ['ground', 'main']
    ed.defaultLayer = 'main'
    const s = newSprite('tiles/grass', 16, 16)
    s.meta.format = 'dual'
    ed.addSprite(s, 0, 0)
    const messages: string[] = []
    ed.onMessage = (m) => messages.push(m)
    ed.startResize('tiles/grass', 'se', { x: 16, y: 16 })
    expect(messages).toEqual(['An autotile tileset is 4 × 4 tiles, as its template: it is not resized'])
    ed.activate('tiles/grass')
    ed.chooseLayer('ground')
    // No tool: the choice is the change, one undo step.
    expect([ed.tool, ed.spriteLayer, ed.tileLayers.length]).toEqual(['pencil', 'ground', 16])
    expect(tileLayerName(ed.sprite!.meta, 3, 3, ed.layers, ed.defaultLayer)).toBe('ground')
    ed.setTool('layer')
    expect(ed.toolApplies('layer')).toBe(false)
    ed.undo()
    expect([ed.spriteLayer, ed.tileLayers.length]).toEqual(['main', 0])
    ed.redo()
    ed.chooseLayer('main')
    expect([ed.spriteLayer, ed.sprite!.meta.layers]).toEqual(['main', undefined])
  })
})

describe('layers', () => {
  const at = (x: number, y: number) => ({ x, y, shift: false, alt: false })
  /** A tileset of 8 × 2 tiles of 4 pixels, active, in a game with the layers ground, main and roofs. */
  function tileset() {
    const ed = new Editor(['#ff0000'])
    ed.tileSize = 4
    ed.layers = ['ground', 'main', 'roofs']
    ed.defaultLayer = 'main'
    ed.addSprite(newSprite('tiles/house', 8 * 4, 8), 0, 0)
    ed.activate('tiles/house')
    ed.chooseLayer('roofs')
    return ed
  }
  const click = (ed: Editor, x: number, y: number) => (ed.down(at(x, y)), ed.up(at(x, y)))

  it('are put on tiles with the Layer tool: a tileset\'s, a layer chosen in its card', () => {
    const ed = tileset()
    expect([ed.tool, ed.layer, ed.toolApplies('layer')]).toEqual(['layer', 'roofs', true])
    ed.addSprite(newSprite('hero', 4, 4), 100, 0)
    ed.activate('hero')
    expect([ed.tool, ed.toolApplies('layer')]).toEqual(['pencil', false])
    expect(ed.whyNot('layer')).toBe("The Layer tool puts a tileset's tiles on a layer. Pick a tileset")
  })

  it('a click puts a tile on the layer chosen, a drag every tile it crosses; the default layer is no entry', () => {
    const ed = tileset()
    const edited: string[] = []
    ed.onEdit = (n) => edited.push(n)
    click(ed, 5, 6)
    expect(ed.tileLayers).toEqual([{ column: 1, row: 1, layer: 'roofs' }])
    expect(tileLayerName(ed.sprite!.meta, 1, 1, ed.layers, ed.defaultLayer)).toBe('roofs')
    expect(tileLayerName(ed.sprite!.meta, 0, 0, ed.layers, ed.defaultLayer)).toBe('main')
    ed.down(at(0, 6))
    ed.move(at(10, 6))
    ed.up(at(10, 6))
    expect(ed.tileLayers.map((c) => c.column)).toEqual([0, 1, 2])
    ed.chooseLayer('main')
    ed.down(at(10, 6))
    ed.move(at(4, 6))
    ed.up(at(4, 6))
    expect(ed.tileLayers).toEqual([{ column: 0, row: 1, layer: 'roofs' }])
    expect(edited).toEqual(['tiles/house', 'tiles/house', 'tiles/house'])
    ed.undo()
    expect(ed.tileLayers.length).toBe(3)
    ed.undo()
    ed.undo()
    expect(ed.sprite!.meta.layers).toBeUndefined()
  })

  it('go with the rows cut off', () => {
    const ed = tileset()
    click(ed, 0, 4)
    ed.resize(32, 4, 0, 0)
    expect(ed.sprite!.meta.layers).toBeUndefined()
  })

  it('are the game\'s: added on top, renamed everywhere, moved, made the default, deleted when nothing is on them', () => {
    const ed = tileset()
    const saved: unknown[] = []
    ed.onLayers = (l) => saved.push(l)
    click(ed, 0, 0)
    expect(ed.addLayer('roofs')).toBe('There is a layer named roofs already')
    expect(ed.addLayer('two words')).toBe("A layer's name is one word, as the code writes it: layer: 'roofs'")
    expect(ed.addLayer('sky')).toBeNull()
    // Added from the Settings page: the layer chosen and the tool stay.
    expect([ed.layers, ed.layer, ed.tool]).toEqual([['ground', 'main', 'roofs', 'sky'], 'roofs', 'layer'])
    expect(ed.renameLayer('roofs', 'top')).toBeNull()
    expect(ed.tileLayers).toEqual([{ column: 0, row: 0, layer: 'top' }])
    ed.moveLayer('top', true)
    expect(ed.layers).toEqual(['ground', 'main', 'sky', 'top'])
    expect(ed.deleteLayer('top')).toBe('house has tiles or a sprite on top: put them on another layer first')
    expect(ed.deleteLayer('main')).toBe('main is the default layer: make another the default first')
    ed.makeDefaultLayer('ground')
    expect(ed.deleteLayer('sky')).toBeNull()
    expect([ed.layers, ed.defaultLayer, ed.layer]).toEqual([['ground', 'main', 'top'], 'ground', 'top'])
    expect(saved.at(-1)).toEqual({ layers: ['ground', 'main', 'top'], defaultLayer: 'ground' })
  })

  it('renamed, are renamed in the history too: undoing a change from before keeps the new name', () => {
    const ed = tileset()
    click(ed, 0, 0)
    click(ed, 5, 0)
    ed.addSprite(newSprite('rug', 4, 4), 100, 0)
    ed.activate('rug')
    ed.chooseLayer('roofs')
    ed.renameLayer('roofs', 'top')
    ed.undo()
    expect(ed.sprite!.meta.layer).toBeUndefined()
    ed.redo()
    expect(ed.sprite!.meta.layer).toBe('top')
    ed.activate('tiles/house')
    ed.undo()
    ed.undo()
    expect(ed.tileLayers).toEqual([{ column: 0, row: 0, layer: 'top' }])
  })

  it('a sprite placed on maps goes on the layer chosen in its card, as one undo step', () => {
    const ed = tileset()
    ed.addSprite(newSprite('rug', 4, 4), 100, 0)
    ed.activate('rug')
    expect(ed.spriteLayer).toBe('main')
    ed.chooseLayer('ground')
    expect([ed.sprite!.meta.layer, ed.spriteLayer, ed.tool]).toEqual(['ground', 'ground', 'pencil'])
    ed.undo()
    expect(ed.sprite!.meta.layer).toBeUndefined()
    expect(parseMeta(serializeMeta({ ...ed.sprite!.meta, layer: 'ground' })).layer).toBe('ground')
  })

  it('the art names that the game lacks become the game\'s, on top (an older tileset\'s tiles above the actors)', () => {
    const ed = tileset()
    ed.sprite!.meta.layers = parseTilesetTiles('{ "above": [{ "column": 1, "row": 0 }] }', 4).layers
    expect(ed.sprite!.meta.layers).toEqual([{ column: 1, row: 0, layer: 'above' }])
    expect(ed.adoptLayers()).toBe(true)
    expect(ed.layers).toEqual(['ground', 'main', 'roofs', 'above'])
    expect(ed.adoptLayers()).toBe(false)
  })

  it('are saved with the tile boxes, each list only when it has some', () => {
    const layers = [{ column: 2, row: 1, layer: 'roofs' }, { column: 0, row: 3, layer: 'water' }]
    const text = serializeTilesetTiles({ boxes: [], layers })
    expect(text).toBe(['{', '  "version": 1,', '  "layers": [', '    { "column": 2, "row": 1, "layer": "roofs" },', '    { "column": 0, "row": 3, "layer": "water" }', '  ]', '}', ''].join('\n'))
    expect(parseTilesetTiles(text, 16)).toEqual({ boxes: [], layers })
    const both = serializeTilesetTiles({ boxes: [{ column: 0, row: 0, tag: 0, x: 0, y: 0, width: 16, height: 16 }], layers: [{ column: 1, row: 0, layer: 'roofs' }] })
    expect(both).toContain('  ],\n  "layers": [')
    expect(parseTilesetTiles('{ "layers": [{ "column": 32, "row": 0, "layer": "a" }, { "column": 1, "row": 0 }, { "column": 1, "row": 0, "layer": "no way" }] }', 16).layers).toEqual([])
  })
})
