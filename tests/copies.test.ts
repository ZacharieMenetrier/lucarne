import { describe, expect, it } from 'vitest'
import { Bitmap } from '../editor/src/bitmap'
import { hexToColor } from '../editor/src/color'
import { MIN_LINK_PIXELS, findCopies, whyNotLinkable } from '../editor/src/pixels/copies'
import { Editor } from '../editor/src/pixels/editor'
import { newSprite } from '../editor/src/sprite'

const RED = hexToColor('#ff0000')
const BLUE = hexToColor('#0000ff')
const GREEN = hexToColor('#00ff00')
const at = (x: number, y: number) => ({ x, y, shift: false, alt: false })

/** A 4 × 4 hat: a red brim, a blue band, an empty corner (transparent pixels count). */
const HAT = ['.RR.', '.RR.', 'BBBB', 'RRRR']
function stamp(bmp: Bitmap, x: number, y: number) {
  HAT.forEach((row, j) => [...row].forEach((ch, i) => bmp.set(x + i, y + j, ch === 'R' ? RED : ch === 'B' ? BLUE : 0)))
}

/**
 * hero (16 × 8, two frames) at (0, 0): the hat at (2, 2) in frame 0 and (6, 1) in frame 1.
 * goblin (16 × 8) at (0, 20): the hat at (9, 3). The hero is being edited, frame 0.
 */
function setup() {
  const ed = new Editor(['#ff0000', '#0000ff', '#00ff00'])
  const hero = newSprite('hero', 16, 8)
  hero.frames.push(new Bitmap(16, 8))
  hero.meta.frames.push({ duration: 100 })
  stamp(hero.frames[0], 2, 2)
  stamp(hero.frames[1], 6, 1)
  const goblin = newSprite('goblin', 16, 8)
  stamp(goblin.frames[0], 9, 3)
  ed.addSprite(hero, 0, 0)
  ed.addSprite(goblin, 0, 20)
  ed.activate('hero')
  return ed
}

/** Selects a rectangle of the hero with Select, from corner to corner. */
function select(ed: Editor, x0: number, y0: number, x1: number, y1: number) {
  ed.deselect()
  ed.setTool('select')
  ed.down(at(x0, y0))
  ed.move(at(x1, y1))
  ed.up(at(x1, y1))
}

const frame = (ed: Editor, name: string, f = 0) => ed.sprites.get(name)!.sprite.frames[f]

describe('finding copies', () => {
  it('finds every exact copy, transparent pixels included, never overlapping', () => {
    const pattern = new Bitmap(4, 4)
    stamp(pattern, 0, 0)
    const b = new Bitmap(20, 8)
    stamp(b, 1, 1)
    stamp(b, 10, 2)
    // Almost a hat: one pixel drawn where the hat is empty.
    stamp(b, 15, 0)
    b.set(15, 0, GREEN)
    expect(findCopies(b, pattern)).toEqual([{ x: 1, y: 1, w: 4, h: 4 }, { x: 10, y: 2, w: 4, h: 4 }])
    expect(findCopies(b, pattern, [{ x: 0, y: 0, w: 3, h: 3 }])).toEqual([{ x: 10, y: 2, w: 4, h: 4 }])
    // A repeating pattern: copies side by side, never on top of each other.
    const stripes = new Bitmap(8, 4)
    for (let x = 0; x < 8; x++) for (let y = 0; y < 4; y++) stripes.set(x, y, x % 2 ? RED : BLUE)
    expect(findCopies(stripes, extractOf(stripes, 4, 4)).map((r) => r.x)).toEqual([0, 4])
  })

  it('links at least 16 pixels of more than one color', () => {
    expect(MIN_LINK_PIXELS).toBe(16)
    const small = new Bitmap(3, 5)
    small.set(0, 0, RED)
    expect(whyNotLinkable(small)).toMatch(/16 pixels/)
    expect(whyNotLinkable(new Bitmap(4, 4))).toMatch(/more than one color/)
    const flat = new Bitmap(4, 4)
    flat.data.fill(RED)
    expect(whyNotLinkable(flat)).toMatch(/more than one color/)
    flat.set(3, 3, BLUE)
    expect(whyNotLinkable(flat)).toBeNull()
  })
})

function extractOf(b: Bitmap, w: number, h: number) {
  const out = new Bitmap(w, h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set(x, y, b.get(x, y))
  return out
}

describe('linked copies', () => {
  it('finds the copies of a selection in every frame of every image', () => {
    const ed = setup()
    select(ed, 2, 2, 5, 5)
    const { copies, why } = ed.copiesOfSelection()
    expect(why).toBeNull()
    expect(copies.map((c) => [c.name, c.f, c.x, c.y])).toEqual([
      ['hero', 0, 2, 2],
      ['goblin', 0, 9, 3],
      ['hero', 1, 6, 1],
    ])
    // Too small, or alone: nothing to link.
    select(ed, 2, 2, 4, 4)
    expect(ed.copiesOfSelection().why).toMatch(/16 pixels/)
    // An empty margin is part of the copies: the other hats have one too.
    select(ed, 1, 1, 5, 5)
    expect(ed.copiesOfSelection().copies).toHaveLength(3)
    // A pixel only this frame has, and the hat is alone.
    frame(ed, 'hero').set(1, 1, GREEN)
    ed.deselect()
    select(ed, 1, 1, 5, 5)
    expect(ed.copiesOfSelection().why).toMatch(/nowhere else/)
  })

  it('draws in every copy at once, nowhere outside them, undone in one step', () => {
    const ed = setup()
    select(ed, 2, 2, 5, 5)
    ed.linkCopies()
    expect(ed.link?.copies).toHaveLength(3)
    expect(ed.selection).toBeNull()
    // The link stays with the drawing tools.
    ed.setTool('pencil')
    ed.setColor(GREEN)
    expect(ed.link).not.toBeNull()
    ed.down(at(2, 2))
    ed.move(at(3, 2))
    ed.up(at(3, 2))
    // The empty corner and the brim's first pixel, in every copy.
    expect(frame(ed, 'hero').get(2, 2)).toBe(GREEN)
    expect(frame(ed, 'hero').get(3, 2)).toBe(GREEN)
    expect(frame(ed, 'hero', 1).get(6, 1)).toBe(GREEN)
    expect(frame(ed, 'hero', 1).get(7, 1)).toBe(GREEN)
    expect(frame(ed, 'goblin').get(9, 3)).toBe(GREEN)
    expect(frame(ed, 'goblin').get(10, 3)).toBe(GREEN)
    // Outside a copy, nothing is drawn.
    ed.down(at(12, 6))
    ed.up(at(12, 6))
    expect(frame(ed, 'hero').get(12, 6)).toBe(0)
    // A stroke that goes out of the copy stops at its edge.
    ed.down(at(5, 4))
    ed.move(at(9, 4))
    ed.up(at(9, 4))
    expect(frame(ed, 'hero').get(5, 4)).toBe(GREEN)
    expect(frame(ed, 'hero').get(6, 4)).toBe(0)
    expect(frame(ed, 'goblin').get(12, 5)).toBe(GREEN)
    ed.undo()
    expect(frame(ed, 'goblin').get(12, 5)).toBe(BLUE)
    expect(frame(ed, 'goblin').get(10, 3)).toBe(GREEN)
    ed.undo()
    expect(frame(ed, 'hero').get(3, 2)).toBe(RED)
    expect(frame(ed, 'hero', 1).get(6, 1)).toBe(0)
    expect(frame(ed, 'goblin').get(10, 3)).toBe(RED)
  })

  it('draws in a copy of another image, which becomes the one edited', () => {
    const ed = setup()
    select(ed, 2, 2, 5, 5)
    ed.linkCopies()
    ed.setTool('fill')
    ed.setColor(GREEN)
    // The goblin's band, on the board: (9, 3) in the goblin, at (0, 20).
    ed.down(at(10, 25))
    ed.up(at(10, 25))
    expect(ed.active).toBe('goblin')
    expect(frame(ed, 'goblin').get(12, 5)).toBe(GREEN)
    expect(frame(ed, 'hero').get(5, 4)).toBe(GREEN)
    expect(frame(ed, 'hero', 1).get(6, 3)).toBe(GREEN)
    // The fill stays inside the copy: the empty pixels around it are untouched.
    ed.down(at(9, 23))
    ed.up(at(9, 23))
    expect(frame(ed, 'goblin').get(9, 3)).toBe(GREEN)
    expect(frame(ed, 'goblin').get(8, 3)).toBe(0)
    expect(frame(ed, 'hero').get(1, 2)).toBe(0)
  })

  it('leaves out a copy clicked with Select, and brings it back', () => {
    const ed = setup()
    select(ed, 2, 2, 5, 5)
    ed.linkCopies()
    // Still Select: a click on the goblin's copy leaves it out.
    ed.down(at(10, 24))
    ed.up(at(10, 24))
    expect(ed.link!.copies.find((c) => c.name === 'goblin')!.on).toBe(false)
    ed.setTool('pencil')
    ed.setColor(GREEN)
    ed.down(at(3, 2))
    ed.up(at(3, 2))
    expect(frame(ed, 'hero', 1).get(7, 1)).toBe(GREEN)
    expect(frame(ed, 'goblin').get(10, 3)).toBe(RED)
    ed.setTool('select')
    ed.down(at(10, 24))
    ed.up(at(10, 24))
    expect(ed.link!.copies.every((c) => c.on)).toBe(true)
    // A click outside every copy ends the link.
    ed.down(at(14, 7))
    ed.up(at(14, 7))
    expect(ed.link).toBeNull()
  })

  it('a new stroke draws over the last one in every copy', () => {
    const ed = setup()
    select(ed, 2, 2, 5, 5)
    ed.linkCopies()
    ed.setTool('pencil')
    ed.setColor(GREEN)
    ed.down(at(3, 2))
    // The copies follow while the stroke goes on, before the release.
    expect(frame(ed, 'goblin').get(10, 3)).toBe(GREEN)
    ed.up(at(3, 2))
    ed.setColor(RED)
    ed.down(at(3, 2))
    ed.up(at(3, 2))
    expect(frame(ed, 'goblin').get(10, 3)).toBe(RED)
    expect(frame(ed, 'hero', 1).get(7, 1)).toBe(RED)
  })

  it('clears every copy, ends with Done, and ends when frames move', () => {
    const ed = setup()
    select(ed, 2, 2, 5, 5)
    ed.linkCopies()
    ed.deleteSelection()
    expect(frame(ed, 'goblin').get(10, 3)).toBe(0)
    expect(frame(ed, 'hero', 1).get(6, 4)).toBe(0)
    ed.undo()
    expect(frame(ed, 'goblin').get(10, 3)).toBe(RED)
    ed.deselect()
    expect(ed.link).toBeNull()
    select(ed, 2, 2, 5, 5)
    ed.linkCopies()
    ed.moveFrameTo(0, 1)
    expect(ed.link).toBeNull()
  })
})
