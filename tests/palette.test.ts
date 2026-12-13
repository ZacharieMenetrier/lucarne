import { describe, expect, it } from 'vitest'
import { mergeOrder, simplify, simplifiedShadows } from '../editor/src/pixels/simplify'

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
