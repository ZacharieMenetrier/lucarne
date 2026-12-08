import { beforeEach, describe, expect, it, vi } from 'vitest'
import './browser'
import { setLayers } from '../runtime/layers'
import { loadGame } from '../runtime/engine'
import { attachScreen, screen, setScreenSize } from '../runtime/screen'
import * as shade from '../runtime/shade'
import { sprite } from '../runtime/sprites'
import { Actor, spawn } from '../runtime/world'
import { drawActorOn, drawWorld } from '../runtime/pictures'

// Reading pixels needs a real canvas: here, the pictures say themselves what they split into.
vi.mock('../runtime/shade', async (actual) => {
  const real = await actual<typeof shade>()
  return {
    ...real,
    gameHasShade: vi.fn(() => false),
    splitOf: vi.fn(() => null),
    darkOf: vi.fn((image: Named) => ({ name: `dark ${image.name}` })),
  }
})

/** Lutin's palette: one ramp, from the darkest color to the lightest. */
const RAMP = ['#0d2b45', '#203c56', '#544e68', '#8d697a', '#d08159', '#ffaa5e', '#ffd4a3', '#ffecd6']

const rgb = (hex: string) => parseInt(hex.slice(1), 16)
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0')

describe('the next darker color', () => {
  it('is the one just below in a ramp; the darkest stays', () => {
    const darker = shade.darkerIn(RAMP)
    expect(RAMP.map((c) => hex(darker(rgb(c))))).toEqual([RAMP[0], ...RAMP.slice(0, -1)])
  })

  it('keeps the hue in a palette of several ramps', () => {
    const darker = shade.darkerIn(['#1a1c2c', '#b13e53', '#ef7d57', '#38b764', '#257179', '#a7f070'])
    expect(hex(darker(rgb('#a7f070')))).toBe('#38b764')
    expect(hex(darker(rgb('#ef7d57')))).toBe('#b13e53')
  })

  it('is half as bright without a palette', () => {
    expect(hex(shade.darkerIn([])(rgb('#80ff40')))).toBe('#407f20')
  })

  it('works on CSS hex colors, and leaves any other as it is', () => {
    shade.setShade(RAMP, {}, [])
    expect(shade.darkCss('#ffd4a3')).toBe('#ffaa5e')
    expect(shade.darkCss('red')).toBe('red')
  })
})

describe("each color's shadow", () => {
  it('is the one chosen in the editor, else the guess', () => {
    const shadows = shade.shadowsOf(RAMP, { '#d08159': '#544e68', '#0d2b45': '#0d2b45' })
    expect(shadows['#d08159']).toBe('#544e68')
    expect(shadows['#ffd4a3']).toBe('#ffaa5e')
    expect(Object.keys(shadows)).toEqual(RAMP)
  })

  it('is guessed when the chosen one is not in the palette, and none for a see-through color', () => {
    const shadows = shade.shadowsOf([...RAMP, '#0d2b4580'], { '#ffd4a3': '#123456', '#0d2b4580': '#0d2b45' })
    expect(shadows['#ffd4a3']).toBe('#ffaa5e')
    expect(shadows['#0d2b4580']).toBeUndefined()
  })

  it('is what the game darkens a color into; other colors are guessed', () => {
    shade.setShade(RAMP, { '#ffd4a3': '#8d697a' }, [])
    expect(shade.darkCss('#ffd4a3')).toBe('#8d697a')
    expect(shade.darkCss('#ffecd6')).toBe('#ffd4a3')
    expect(shade.darkCss('#fff0e0')).toBe('#ffd4a3')
  })
})

describe('splitting a picture', () => {
  it('takes every pixel neither opaque nor empty out of the ink, onto an opaque mask', () => {
    const data = new Uint8ClampedArray([10, 20, 30, 255, 0, 0, 0, 128, 0, 0, 0, 0, 5, 5, 5, 1])
    const mask = shade.splitPixels(data)
    expect([...data]).toEqual([10, 20, 30, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect([...mask!]).toEqual([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 255])
  })

  it('finds no shade in a picture of ink only', () => {
    expect(shade.splitPixels(new Uint8ClampedArray([1, 2, 3, 255, 0, 0, 0, 0]))).toBeNull()
  })
})

interface Named {
  name: string
}

/** What each canvas draws, by its name, in order: [canvas, what, picture or color, blending]. */
let log: unknown[][] = []
/** Names of the canvases made next: the screen's layers, in the order screen.ts makes them. */
let names: string[] = []

class Recording {
  readonly name: string
  readonly ctx: Record<string, unknown>
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    const name = (this.name = names.shift() ?? 'other')
    const ctx: Record<string, unknown> = {
      canvas: this,
      imageSmoothingEnabled: true,
      fillStyle: '',
      globalCompositeOperation: 'source-over',
      clearRect() {},
      fillRect: () => log.push([name, 'rect', ctx.fillStyle]),
      drawImage: (image: Named) => log.push([name, 'image', image.name, ctx.globalCompositeOperation]),
      save() {},
      restore() {},
      translate() {},
      scale() {},
    }
    this.ctx = ctx
  }
  getContext() {
    return this.ctx
  }
}

const tree = { name: 'tree' }
const split = { ink: { name: 'ink' }, shade: { name: 'shade' } } as unknown as ReturnType<typeof shade.splitOf>

class Tree extends Actor {
  draw() {
    screen.sprite(sprite('tree'))
  }
}

describe('shadows', () => {
  beforeEach(() => {
    loadGame({ palette: RAMP, sprites: [{ name: 'tree', frameWidth: 8, frameHeight: 8, durations: [100], sheet: tree as unknown as CanvasImageSource }] })
    vi.stubGlobal('OffscreenCanvas', Recording)
    log = []
    names = ['screen', 'mask', 'dark']
    setScreenSize({ width: 100, height: 100 })
    attachScreen(new Recording(100, 100) as unknown as OffscreenCanvas)
    vi.mocked(shade.gameHasShade).mockReturnValue(true)
    vi.mocked(shade.splitOf).mockImplementation((image) => (image === tree ? split : null))
    return () => vi.unstubAllGlobals()
  })

  it('darken the ground under the shade, never the actors', () => {
    spawn(Tree, { x: 10, y: 10 })
    drawWorld(1, () => screen.clear('#ffd4a3'), () => screen.rect(0, 0, 1, 1, '#fff'))
    expect(log).toEqual([
      ['screen', 'rect', '#ffd4a3'],
      // The tree: its shade on the mask, its ink on the screen.
      ['mask', 'image', 'shade', 'source-over'],
      ['screen', 'image', 'ink', 'source-over'],
      // Its layer drawn: what is drawn so far again, the ground darker and the tree as it is,
      // kept where the mask is, over the screen.
      ['dark', 'rect', '#ffaa5e'],
      ['dark', 'image', 'ink', 'source-over'],
      ['dark', 'image', 'mask', 'destination-in'],
      ['screen', 'image', 'dark', 'source-over'],
      ['screen', 'rect', '#fff'],
    ])
  })

  it('fall on tiles and sprites of the ground, drawn darker', () => {
    drawWorld(1, () => {
      screen.sprite(sprite('tree'))
    })
    expect(log).toEqual([
      ['mask', 'image', 'shade', 'source-over'],
      ['screen', 'image', 'ink', 'source-over'],
      ['dark', 'image', 'dark ink', 'source-over'],
      ['dark', 'image', 'mask', 'destination-in'],
      ['screen', 'image', 'dark', 'source-over'],
    ])
  })

  it('fall layer by layer: a shadow on a higher layer darkens the ground, never an actor under it', () => {
    setLayers({ layers: ['main', 'sky'], defaultLayer: 'main' })
    class Bird extends Actor.with({ layer: 'sky' }) {
      draw() {
        screen.sprite(sprite('tree'))
      }
    }
    vi.mocked(shade.splitOf).mockImplementation((image) => (image === tree ? split : null))
    spawn(Tree, { x: 10, y: 10 })
    spawn(Bird, { x: 10, y: 10 })
    drawWorld(1, () => screen.clear('#ffd4a3'))
    expect(log).toEqual([
      ['screen', 'rect', '#ffd4a3'],
      ['mask', 'image', 'shade', 'source-over'],
      ['screen', 'image', 'ink', 'source-over'],
      ['dark', 'rect', '#ffaa5e'],
      ['dark', 'image', 'ink', 'source-over'],
      ['dark', 'image', 'mask', 'destination-in'],
      ['screen', 'image', 'dark', 'source-over'],
      // The bird, on the sky: its shadow falls on the ground again, and the tree stays lit.
      ['mask', 'image', 'shade', 'source-over'],
      ['screen', 'image', 'ink', 'source-over'],
      ['dark', 'rect', '#ffaa5e'],
      ['dark', 'image', 'ink', 'source-over'],
      ['dark', 'image', 'ink', 'source-over'],
      ['dark', 'image', 'mask', 'destination-in'],
      ['screen', 'image', 'dark', 'source-over'],
    ])
    setLayers({ layers: ['main'], defaultLayer: 'main' })
  })

  it('cost nothing more when nothing casts one on the frame', () => {
    vi.mocked(shade.splitOf).mockReturnValue(null)
    spawn(Tree, { x: 10, y: 10 })
    drawWorld(1, () => screen.clear('#ffd4a3'))
    expect(log).toEqual([
      ['screen', 'rect', '#ffd4a3'],
      ['screen', 'image', 'tree', 'source-over'],
    ])
  })

  it("are not cast in the editor's picture of an actor: its shade shows as saved", () => {
    names = ['picture']
    drawActorOn(spawn(Tree, { x: 0, y: 0 }), new Recording(20, 20) as unknown as OffscreenCanvas, 10, 10)
    expect(log).toEqual([['picture', 'image', 'tree', 'source-over']])
  })

  it('are not cast by a game without shade: the actors are drawn on the screen', () => {
    vi.mocked(shade.gameHasShade).mockReturnValue(false)
    spawn(Tree, { x: 10, y: 10 })
    drawWorld(1)
    expect(log).toEqual([['screen', 'image', 'tree', 'source-over']])
  })
})
