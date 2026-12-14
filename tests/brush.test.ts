import { describe, expect, it } from 'vitest'
import { Bitmap, brushOffsets, drawEllipse } from '../editor/src/bitmap'
import { hexToColor } from '../editor/src/color'
import { Editor } from '../editor/src/pixels/editor'
import { TILESET_COLUMNS, newSprite } from '../editor/src/sprite'
import { shadowsOf } from '../runtime/palette'

const RED = hexToColor('#ff0000')
const BLUE = hexToColor('#0000ff')
const at = (x: number, y: number, mods: { shift?: boolean; alt?: boolean } = {}) => ({ x, y, shift: false, alt: false, ...mods })

function setup(w = 8, h = 8, name = 'test') {
  const ed = new Editor(['#ff0000', '#0000ff'])
  ed.addSprite(newSprite(name, w, h), 0, 0)
  ed.activate(name)
  ed.setColor(RED)
  return ed
}

/** The image as rows of '#' (a pixel) and '.' (none). */
function rows(b: Bitmap) {
  const out: string[] = []
  for (let y = 0; y < b.height; y++) {
    let s = ''
    for (let x = 0; x < b.width; x++) s += b.get(x, y) ? '#' : '.'
    out.push(s)
  }
  return out
}

function drag(ed: Editor, points: [number, number][], mods: { alt?: boolean } = {}) {
  const [first, ...rest] = points
  ed.down(at(...first, mods))
  for (const p of rest) ed.move(at(...p, mods))
  ed.up(at(...points[points.length - 1], mods))
}

describe('brush', () => {
  it('is a disc: 2 a square, 3 a plus, 4 a square without its corners', () => {
    expect(brushOffsets(1)).toEqual([{ x: 0, y: 0 }])
    expect(brushOffsets(2)).toHaveLength(4)
    expect(brushOffsets(3)).toEqual([{ x: 0, y: -1 }, { x: -1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }])
    expect(brushOffsets(4)).toHaveLength(12)
  })

  it('keeps a size for the pencil and one for the eraser', () => {
    const ed = setup()
    ed.setBrushSize(3)
    ed.setTool('eraser')
    expect(ed.brushSize).toBe(1)
    ed.stepBrushSize(1)
    expect(ed.brushSize).toBe(2)
    ed.setTool('pencil')
    expect(ed.brushSize).toBe(3)
    ed.stepBrushSize(1)
    ed.stepBrushSize(1)
    expect(ed.brushSize).toBe(4)
    // Other tools draw one pixel, and have no size to change.
    ed.setTool('line')
    expect(ed.brushSize).toBe(1)
    ed.setBrushSize(3)
    expect(ed.brush).toEqual({ pencil: 4, eraser: 2 })
  })

  it('draws its whole disc, and the eraser erases it', () => {
    const ed = setup(5, 5)
    ed.setBrushSize(3)
    drag(ed, [[2, 2]])
    expect(rows(ed.bmp!)).toEqual(['.....', '..#..', '.###.', '..#..', '.....'])
    ed.setTool('eraser')
    drag(ed, [[2, 1]])
    expect(rows(ed.bmp!)).toEqual(['.....', '.....', '.###.', '..#..', '.....'])
    ed.setBrushSize(3)
    drag(ed, [[2, 2]])
    expect(rows(ed.bmp!)).toEqual(['.....', '.....', '.....', '.....', '.....'])
  })
})

describe('pixel-perfect pencil', () => {
  it('takes back the corner of a stroke that turns, never a straight line', () => {
    const ed = setup(6, 4)
    drag(ed, [[0, 0], [1, 0], [1, 1], [2, 1], [3, 1], [3, 2], [4, 2]])
    expect(rows(ed.bmp!)).toEqual(['#.....', '.##...', '...##.', '......'])
  })

  it('gives the corner back its color from before the stroke', () => {
    const ed = setup(4, 4)
    ed.setColor(BLUE)
    drag(ed, [[1, 0]])
    ed.setColor(RED)
    drag(ed, [[0, 0], [1, 0], [1, 1]])
    expect(ed.bmp!.get(1, 0)).toBe(BLUE)
    expect(ed.bmp!.get(1, 1)).toBe(RED)
  })

  it('keeps a corner another part of the stroke drew', () => {
    const ed = setup(4, 4)
    // (1,0) is drawn, then gone over again and turned at: the first time keeps it.
    drag(ed, [[1, 0], [0, 0], [1, 0], [1, 1]])
    expect(ed.bmp!.get(1, 0)).toBe(RED)
  })

  it('is the pencil at 1 pixel only: a wide pencil and the eraser keep their corners', () => {
    const ed = setup(6, 6)
    ed.setBrushSize(2)
    drag(ed, [[0, 0], [1, 0], [1, 1]])
    expect(ed.bmp!.get(2, 0)).toBe(RED)
    ed.setTool('eraser')
    drag(ed, [[0, 0], [1, 0], [1, 1]])
    expect(ed.bmp!.get(1, 0)).toBe(0)
  })
})

describe('symmetry', () => {
  it("mirrors the pencil across the middle of a sprite's frame, in one undo", () => {
    const ed = setup(8, 2)
    ed.setSymmetry(true)
    drag(ed, [[1, 0], [2, 1]])
    expect(rows(ed.bmp!)).toEqual(['.#....#.', '..#..#..'])
    ed.undo()
    expect(rows(ed.bmp!)).toEqual(['........', '........'])
  })

  it('draws the middle column of an odd width once', () => {
    const ed = setup(7, 1)
    ed.setSymmetry(true)
    ed.setBrushSize(3)
    drag(ed, [[3, 0]])
    expect(rows(ed.bmp!)).toEqual(['..###..'])
  })

  it('mirrors in each tile of a tileset', () => {
    const ed = new Editor(['#ff0000'])
    ed.tileSize = 4
    ed.addSprite(newSprite('tiles/outdoor', TILESET_COLUMNS * 4, 4), 0, 0)
    ed.activate('tiles/outdoor')
    ed.setColor(RED)
    ed.setSymmetry(true)
    drag(ed, [[5, 1]])
    expect(rows(ed.bmp!)[1].slice(0, 8)).toBe('.....##.')
  })

  it('mirrors the eraser, never the other tools', () => {
    const ed = setup(6, 1)
    ed.setSymmetry(true)
    ed.setTool('line')
    drag(ed, [[0, 0], [1, 0]])
    expect(rows(ed.bmp!)).toEqual(['##....'])
    ed.setTool('eraser')
    drag(ed, [[4, 0]])
    expect(rows(ed.bmp!)).toEqual(['#.....'])
  })

  it('previews the brush and its mirror under the pointer', () => {
    const ed = setup(8, 8)
    ed.setTool('eraser')
    ed.setBrushSize(2)
    ed.setSymmetry(true)
    ed.move(at(1, 1))
    expect(ed.brushPreview()).toHaveLength(8)
    expect(ed.brushPreview().every((p) => p.color === 0)).toBe(true)
    ed.down(at(1, 1))
    expect(ed.brushPreview()).toEqual([])
  })
})

describe('the pencil shading', () => {
  const palette = ['#ff8080', '#ff0000', '#800000', '#400000']

  function shaded() {
    const ed = new Editor(palette)
    ed.setPalette(palette, shadowsOf(palette))
    ed.addSprite(newSprite('test', 4, 1), 0, 0)
    ed.activate('test')
    for (const [x, hex] of ['#ff0000', '#800000', '#400000'].entries()) {
      ed.setColor(hexToColor(hex))
      drag(ed, [[x, 0]])
    }
    ed.setShading('darker')
    return ed
  }

  const hexes = (ed: Editor) => [0, 1, 2, 3].map((x) => ed.bmp!.get(x, 0)).map((c) => (c ? '#' + [c & 255, (c >>> 8) & 255, (c >>> 16) & 255].map((v) => v.toString(16).padStart(2, '0')).join('') : '-'))

  it("turns each color into its shadow, once a stroke however often it is gone over", () => {
    const ed = shaded()
    drag(ed, [[0, 0], [1, 0], [2, 0], [3, 0], [2, 0], [1, 0], [0, 0]])
    // The darkest stays, the empty pixel too.
    expect(hexes(ed)).toEqual(['#800000', '#400000', '#400000', '-'])
    drag(ed, [[0, 0]])
    expect(hexes(ed)[0]).toBe('#400000')
  })

  it('makes colors lighter, the other way, or with ⌥ for one stroke', () => {
    const ed = shaded()
    drag(ed, [[0, 0], [1, 0], [2, 0]], { alt: true })
    expect(hexes(ed)).toEqual(['#ff8080', '#ff0000', '#800000', '-'])
    ed.setShading('lighter')
    drag(ed, [[2, 0]])
    expect(hexes(ed)[2]).toBe('#ff0000')
    drag(ed, [[2, 0]], { alt: true })
    expect(hexes(ed)[2]).toBe('#800000')
  })

  it('previews the color the pixel will take', () => {
    const ed = shaded()
    ed.move(at(1, 0))
    expect(ed.brushPreview()).toEqual([{ x: 1, y: 0, color: hexToColor('#400000') }])
  })

  it('puts the color down again when a color is picked', () => {
    const ed = shaded()
    ed.setColor(RED)
    expect([ed.tool, ed.shading]).toEqual(['pencil', null])
  })

  it("shades at the pencil's size, mirrored with symmetry", () => {
    const ed = shaded()
    ed.setBrushSize(2)
    drag(ed, [[0, 0]])
    expect(hexes(ed)).toEqual(['#800000', '#400000', '#400000', '-'])
    ed.setSymmetry(true)
    ed.setBrushSize(1)
    drag(ed, [[3, 0]])
    // (3,0) is empty and stays so; its mirror (0,0) is shaded.
    expect(hexes(ed)).toEqual(['#400000', '#400000', '#400000', '-'])
  })

  it('shades see-through pixels by their shadows too', () => {
    const glass = [...palette, '#ff000080', '#80000080']
    const ed = new Editor(glass)
    ed.setPalette(glass, shadowsOf(glass, { '#ff000080': '#80000080', '#80000080': '#800000' }))
    ed.addSprite(newSprite('test', 2, 1), 0, 0)
    ed.activate('test')
    ed.setColor(hexToColor('#ff000080'))
    drag(ed, [[0, 0]])
    ed.setShading('darker')
    drag(ed, [[0, 0], [1, 0]])
    expect(ed.bmp!.get(0, 0)).toBe(hexToColor('#80000080'))
    expect(ed.bmp!.get(1, 0)).toBe(0)
    drag(ed, [[0, 0]])
    expect(ed.bmp!.get(0, 0)).toBe(hexToColor('#800000'))
    ed.setShading('lighter')
    drag(ed, [[0, 0]])
    expect(ed.bmp!.get(0, 0)).toBe(hexToColor('#80000080'))
  })

  it('takes the pencil, and leaves the eraser erasing', () => {
    const ed = shaded()
    ed.setTool('eraser')
    drag(ed, [[0, 0]])
    expect(hexes(ed)[0]).toBe('-')
    ed.setShading('lighter')
    expect(ed.tool).toBe('pencil')
  })
})

describe('rectangle and ellipse', () => {
  it('fills both, or draws their outline', () => {
    const ed = setup(5, 5)
    ed.setTool('ellipse')
    ed.down(at(0, 0))
    ed.move(at(4, 4))
    expect(ed.shapeSize).toEqual({ w: 5, h: 5 })
    ed.up(at(4, 4))
    expect(ed.shapeSize).toBeNull()
    expect(rows(ed.bmp!)).toEqual(['.###.', '#...#', '#...#', '#...#', '.###.'])
    ed.setFilled(true)
    ed.setTool('rect')
    drag(ed, [[1, 1], [3, 3]])
    expect(rows(ed.bmp!)).toEqual(['.###.', '#####', '#####', '#####', '.###.'])
  })

  it('makes a circle with ⇧', () => {
    const ed = setup(8, 8)
    ed.setTool('ellipse')
    ed.down(at(0, 0))
    ed.move(at(6, 2, { shift: true }))
    expect(ed.shapeSize).toEqual({ w: 7, h: 7 })
  })

  it('draws an ellipse of any size: on its four sides, symmetric, with no gap', () => {
    const bad: string[] = []
    for (let w = 1; w <= 24; w++) {
      for (let h = 1; h <= 24; h++) {
        const b = new Bitmap(w + 2, h + 2)
        drawEllipse(b, { x: 1, y: 1, w, h }, 1, false)
        let ok = true
        for (let y = 0; y < h + 2; y++) {
          for (let x = 0; x < w + 2; x++) {
            const on = !!b.get(x, y)
            if (on && (x === 0 || y === 0 || x === w + 1 || y === h + 1)) ok = false
            if (on !== !!b.get(w + 1 - x, y) || on !== !!b.get(x, h + 1 - y)) ok = false
          }
        }
        const rowHas = (y: number) => Array.from({ length: w }, (_, i) => b.get(i + 1, y)).some(Boolean)
        const colHas = (x: number) => Array.from({ length: h }, (_, i) => b.get(x, i + 1)).some(Boolean)
        for (let y = 1; y <= h; y++) if (!rowHas(y)) ok = false
        if (!colHas(1) || !colHas(w)) ok = false
        if (!ok) bad.push(`${w}×${h}`)
      }
    }
    expect(bad).toEqual([])
  })
})
