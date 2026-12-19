import { describe, expect, it } from 'vitest'
import { mergeOrder, simplify, simplifiedShadows } from '../editor/src/pixels/simplify'
import { darkerIn, shadowsOf } from '../runtime/palette'
import { HALF_BLACK, Project } from '../editor/src/project'
import { MemoryStorage } from './memory'

/** Lutin's palette: one ramp, from the darkest color to the lightest. */
const RAMP = ['#0d2b45', '#203c56', '#544e68', '#8d697a', '#d08159', '#ffaa5e', '#ffd4a3', '#ffecd6']

const rgb = (hex: string) => parseInt(hex.slice(1, 7), 16)
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0')

describe('the next darker color', () => {
  it('is the one just below in a ramp; the darkest stays', () => {
    const darker = darkerIn(RAMP)
    expect(RAMP.map((c) => hex(darker(rgb(c))))).toEqual([RAMP[0], ...RAMP.slice(0, -1)])
  })

  it('keeps the hue in a palette of several ramps', () => {
    const darker = darkerIn(['#1a1c2c', '#b13e53', '#ef7d57', '#38b764', '#257179', '#a7f070'])
    expect(hex(darker(rgb('#a7f070')))).toBe('#38b764')
    expect(hex(darker(rgb('#ef7d57')))).toBe('#b13e53')
  })

  it('is a shade darker in its hue, not a gray hardly darker', () => {
    const darker = darkerIn(['#8b9bb4', '#38965a', '#97695a', '#4a5773', '#63b8a6'])
    expect(hex(darker(rgb('#63b8a6')))).toBe('#38965a')
    expect(hex(darker(rgb('#38965a')))).toBe('#4a5773')
  })

  it('is half as bright without a palette', () => {
    expect(hex(darkerIn([])(rgb('#80ff40')))).toBe('#407f20')
  })
})

describe("each color's shadow", () => {
  it('is the one chosen in the editor, else the guess', () => {
    const shadows = shadowsOf(RAMP, { '#d08159': '#544e68', '#0d2b45': '#0d2b45' })
    expect(shadows['#d08159']).toBe('#544e68')
    expect(shadows['#ffd4a3']).toBe('#ffaa5e')
    expect(Object.keys(shadows)).toEqual(RAMP)
  })

  it('is guessed when the chosen one is not in the palette', () => {
    expect(shadowsOf(RAMP, { '#ffd4a3': '#123456' })['#ffd4a3']).toBe('#ffaa5e')
  })

  it('may be any color of the palette, see-through ones too, either way round', () => {
    const palette = [...RAMP, '#0d2b4580', '#ffecd640']
    const shadows = shadowsOf(palette, { '#ffd4a3': '#0d2b4580', '#0d2b4580': '#0d2b45', '#ffecd640': '#0d2b4580' })
    expect(shadows['#ffd4a3']).toBe('#0d2b4580')
    expect(shadows['#0d2b4580']).toBe('#0d2b45')
    expect(shadows['#ffecd640']).toBe('#0d2b4580')
  })

  it("is guessed among the colors of the color's own opacity", () => {
    const shadows = shadowsOf([...RAMP, '#ffecd680', '#544e6880', HALF_BLACK, '#ff000040'])
    // Never an opaque color for a see-through one, nor the other way round.
    expect(shadows['#ffecd680']).toBe('#544e6880')
    expect(shadows['#544e6880']).toBe(HALF_BLACK)
    expect(shadows[HALF_BLACK]).toBe(HALF_BLACK)
    // Alone at its opacity: it is its own.
    expect(shadows['#ff000040']).toBe('#ff000040')
    expect(shadows['#0d2b45']).toBe('#0d2b45')
  })
})

describe('the half black of the old shade ink', () => {
  const palette = (storage: MemoryStorage) => JSON.parse(storage.text()['palette.json'])

  it('is added to the palette once, over palette.json as it is on disk now', async () => {
    const storage = new MemoryStorage({ 'palette.json': JSON.stringify({ colors: RAMP }) })
    const project = new Project(storage)
    await project.load()
    // Another app adds a color meanwhile: it is kept.
    storage.outside('palette.json', JSON.stringify({ colors: [...RAMP, '#ff0000'], shadows: { '#ff0000': '#0d2b45' } }))
    expect(await project.addHalfBlack()).toBe(true)
    expect(palette(storage).colors).toEqual([...RAMP, '#ff0000', HALF_BLACK])
    expect(palette(storage).shadows['#ff0000']).toBe('#0d2b45')
    expect(project.palette).toContain(HALF_BLACK)
    expect(project.shadows[HALF_BLACK]).toBe(HALF_BLACK)
    expect(await project.addHalfBlack()).toBe(false)
    expect(palette(storage).colors.filter((c: string) => c === HALF_BLACK)).toHaveLength(1)
  })
})

describe('simplifying a palette', () => {
  it('of two twins, removes the one no image uses, into the other', () => {
    const palette = ['#000000', '#ffffff', '#ff0000', '#fe0101']
    const order = mergeOrder(palette, { '#000000': 10, '#ffffff': 10, '#fe0101': 5 })
    expect(order[0]).toEqual({ removed: '#ff0000', into: '#fe0101' })
  })

  it('merges twins drawn a lot before colors far apart that no image uses', () => {
    const palette = ['#131313', '#1b1b1b', '#ff0000', '#0000ff']
    const order = mergeOrder(palette, { '#131313': 500, '#1b1b1b': 20 })
    expect(order[0]).toEqual({ removed: '#1b1b1b', into: '#131313' })
  })

  it('moves the colors a color took in with it: no color becomes a hub', () => {
    // Reds and blues around a grey: the reds end in a red, the blues in a blue.
    const palette = ['#808080', '#ff2020', '#e01010', '#c00000', '#2020ff', '#1010e0', '#0000c0']
    const s = simplify(palette, mergeOrder(palette, {}), 3)
    expect(s.colors).toContain('#808080')
    for (const red of ['#ff2020', '#e01010', '#c00000']) expect(['#ff2020', '#e01010', '#c00000']).toContain(s.merged.get(red) ?? red)
    for (const blue of ['#2020ff', '#1010e0', '#0000c0']) expect(['#2020ff', '#1010e0', '#0000c0']).toContain(s.merged.get(blue) ?? blue)
  })

  it('merges twins first, the one with fewer pixels into the other', () => {
    const palette = ['#202020', '#212121', '#ff0000', '#00ff00']
    const usage = { '#202020': 3, '#212121': 50, '#ff0000': 1, '#00ff00': 1 }
    expect(mergeOrder(palette, usage)[0]).toEqual({ removed: '#202020', into: '#212121' })
  })

  it('keeps a highlight far from every other color, however few pixels it has', () => {
    // A ramp of greys drawn a lot, and one white pixel.
    const palette = ['#101010', '#303030', '#505050', '#707070', '#ffffff']
    const usage = { '#101010': 400, '#303030': 400, '#505050': 400, '#707070': 400, '#ffffff': 1 }
    const s = simplify(palette, mergeOrder(palette, usage), 3)
    expect(s.colors).toContain('#ffffff')
    expect(s.colors).toHaveLength(3)
  })

  it('weighs a pair by the pixels that change: of two pairs as close, the one that changes fewer goes', () => {
    // Two pairs of greys a step apart: the second pair's light one has fewer pixels.
    const palette = ['#404040', '#484848', '#c0c0c0', '#c8c8c8']
    const usage = { '#404040': 900, '#484848': 800, '#c0c0c0': 900, '#c8c8c8': 2 }
    expect(mergeOrder(palette, usage)[0].removed).toBe('#c8c8c8')
  })

  it('keeps the order of the colors kept, and ends each color removed at a color kept', () => {
    const palette = ['#000000', '#010101', '#020202', '#ff0000']
    const order = mergeOrder(palette, { '#000000': 1, '#010101': 5, '#020202': 50, '#ff0000': 1 })
    const s = simplify(palette, order, 2)
    expect(s.colors).toEqual(['#020202', '#ff0000'])
    // #000000 may have turned into #010101 first: it ends where #010101 ended.
    expect(s.merged.get('#000000')).toBe('#020202')
    expect(s.merged.get('#010101')).toBe('#020202')
  })

  it('is the same at any count: each count is a step further along one order', () => {
    const palette = ['#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179', '#29366f', '#3b5dc9']
    const order = mergeOrder(palette, {})
    expect(order).toHaveLength(palette.length - 1)
    const six = simplify(palette, order, 6)
    const four = simplify(palette, order, 4)
    for (const c of four.colors) expect(six.colors).toContain(c)
  })

  it('leaves see-through colors as they are', () => {
    const palette = ['#000000', '#00000080', '#010101']
    const order = mergeOrder(palette, {})
    expect(order).toEqual([{ removed: '#010101', into: '#000000' }])
  })

  it('moves the shadows that were removed', () => {
    const shadows = { '#000000': '#000000', '#101010': '#000000', '#808080': '#101010', '#ffffff': '#808080' }
    const s = { colors: ['#000000', '#808080', '#ffffff'], merged: new Map([['#101010', '#000000']]) }
    expect(simplifiedShadows(shadows, s)).toEqual({ '#000000': '#000000', '#808080': '#000000', '#ffffff': '#808080' })
  })

  it('follows the ramp down when a shadow turned into the color itself', () => {
    const shadows = { '#000000': '#000000', '#101010': '#000000', '#808080': '#101010', '#ffffff': '#808080' }
    // #101010 into #808080: #808080 shades to #101010's shadow.
    const s = { colors: ['#000000', '#808080', '#ffffff'], merged: new Map([['#101010', '#808080']]) }
    expect(simplifiedShadows(shadows, s)).toEqual({ '#000000': '#000000', '#808080': '#000000', '#ffffff': '#808080' })
    // A ramp that ends in the color itself: none chosen, the guess.
    const loop = { '#000000': '#000000', '#808080': '#101010', '#101010': '#808080' }
    expect(simplifiedShadows(loop, s)).toEqual({ '#000000': '#000000' })
  })
})
