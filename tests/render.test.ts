// The frame and its building blocks (frame.ts), the engine's pipeline (render.ts), colors, and
// the CPU side of the WebGL2 painter (atlas, shader assembly, vertices). What the GPU itself
// draws is checked in a browser, against the 2D canvas.

import { fakeCanvas } from './browser'
import { beforeEach, describe, expect, it } from 'vitest'
import { recordingPainter, type Recording } from './painter'
import { importGame, loadGame, startGame, updateGame } from '../runtime/engine'
import { blameOf, currentPhase } from '../runtime/phase'
import { random } from '../runtime/random'
import { Service, use } from '../runtime/services'
import { setMaps } from '../runtime/maps'
import { tileCode } from '../runtime/tilecodes'
import { tileAt } from '../runtime/tiles'
import { TICK_RATE } from '../runtime/time'
import { DEFAULT_SETTINGS } from '../runtime/game'
import { attachScreen, paintPicture, useRender, writtenText, type Frame } from '../runtime/frame'
import { colorOf } from '../runtime/colors'
import { canvasPainter } from '../runtime/canvas'
import { Atlas } from '../runtime/gpu/atlas'
import { assemble, BASE_SHADERS, VERTEX_FLOATS, shaderNames, shaderSource } from '../runtime/gpu/glsl'
import { compileErrors, quadValues, shaderErrors, webglPainter, writeQuad } from '../runtime/gpu/webgl'
import { gamePalette } from '../runtime/paint'
import { MIRRORED } from '../runtime/tilecodes'
import { drawWorld, pictureOf, recordPictures } from '../runtime/pictures'
import { screen } from '../runtime/screen'
import { shader } from '../runtime/shader'
import { sprite } from '../runtime/sprites'
import { camera } from '../runtime/camera'
import { Actor, find, placeActors, spawn } from '../runtime/world'
import { flag, number, oneOf, text } from '../runtime/values'
import type { Quad } from '../runtime/paint'

const sheet = { width: 8, height: 8 } as unknown as CanvasImageSource

beforeEach(() => {
  loadGame({ settings: { ...DEFAULT_SETTINGS, columns: 10, rows: 5, tileSize: 10, layers: ['main', 'sky'], defaultLayer: 'main' }, sprites: [{ name: 'dot', frameWidth: 2, frameHeight: 2, durations: [100], sheet }] })
})

function painted(scale = 2): Recording {
  const p = recordingPainter(100 * scale, 50 * scale)
  attachScreen(p, scale)
  return p
}

class Dot extends Actor.with({ color: number(0) }) {
  draw() {
    screen.rect(0, 0, 1, 1, ['#100', '#200', '#300'][this.color])
  }
}

describe('the engine\'s pipeline', () => {
  it('clears the screen, then draws the ground, each layer\'s tiles and its things from the top down, then the UI', () => {
    const p = painted()
    spawn(Dot, { x: 5, y: 30, color: 0 })
    spawn(Dot, { x: 6, y: 10, color: 1 })
    spawn(Dot, { x: 7, y: 30, color: 2 })
    drawWorld(1, () => screen.clear('#0a0'), () => screen.rect(1, 1, 2, 2, '#fff'))
    expect(p.ops.map((o) => `${o.op} ${o.into}${o.op === 'quads' ? ` ${o.quads.map((q) => q.color).join(',')}` : ''}`)).toEqual([
      'clear screen',
      'quads screen #0a0',
      // main: its tiles (none here), then its things, the higher first; at the same y, the older first.
      'quads screen ',
      'quads screen #200,#100,#300',
      // sky: nothing on it.
      'quads screen ',
      'quads screen ',
      'quads screen #fff',
    ])
  })

  it('places things through the camera, at display pixels, and the UI on the screen itself', () => {
    const p = painted(3)
    spawn(Dot, { x: 10.5, y: 20 })
    camera.x = 4
    camera.y = 5
    drawWorld(1, undefined, () => screen.rect(1, 1, 2, 2, '#fff'))
    const quads = p.ops.flatMap((o) => (o.op === 'quads' ? o.quads : []))
    expect(quads.map((q) => [q.shader, q.dx, q.dy, q.dw, q.dh])).toEqual([
      ['fill', Math.round((10.5 - 4) * 3), (20 - 5) * 3, 3, 3],
      ['fill', 3, 3, 6, 6],
    ])
  })

  it('notes the text written on the screen, for lucarne.ui()', () => {
    painted()
    expect(() => drawWorld(1, undefined, () => screen.text('hi', 0, 0, '#fff'))).toThrow('No font')
    attachScreen(null)
    drawWorld(1)
    expect(writtenText()).toEqual([])
  })
})

describe('the building blocks', () => {
  /** Renders player 1's last picture through `pipeline`. */
  function renderWith(pipeline: (f: Frame) => void, p = painted()) {
    useRender(pipeline)
    try {
      drawWorld(1)
    } finally {
      useRender(null)
    }
    return p
  }

  it('give the frame its size, scale, camera and clock, and a layer per layer of the game', () => {
    let seen: Frame | null = null
    camera.x = 3
    renderWith((f) => (seen = f))
    expect(seen).toMatchObject({ width: 100, height: 50, scale: 2, camera: { x: 3, y: 0 }, time: 0 })
    expect(seen!.layers.map((l) => l.name)).toEqual(['main', 'sky'])
  })

  it('give the clock of the picture shown, between the last two updates', () => {
    const times: number[] = []
    const at = (alpha: number) => {
      useRender((f) => times.push(f.time))
      try {
        drawWorld(alpha)
      } finally {
        useRender(null)
      }
    }
    painted()
    startGame()
    for (let i = 0; i < 60; i++) updateGame()
    at(1)
    at(0.5)
    at(0)
    expect(times.map((t) => Math.round(t * TICK_RATE * 2) / 2)).toEqual([60, 59.5, 59])
  })

  it('make targets of their density, draw into them with blend and keep, and pass them on', () => {
    loadGame({ settings: { ...DEFAULT_SETTINGS, columns: 10, rows: 5, tileSize: 10 }, shaders: [{ name: 'glow', source: 'uniform sampler2D world;\nuniform float strength = 0.5;\nvec4 draw(vec2 at) { return picture(world, at); }' }] })
    spawn(Dot, { x: 10, y: 10 })
    const p = renderWith((f) => {
      const t = f.target(f.width + 1, f.height + 1, 1)
      t.clear('#00000000')
      t.draw(f.layers[0].things, { offset: { x: 0.5, y: 3 }, blend: 'add', keep: 'opaque' })
      f.screen.pass('glow', { world: t })
    })
    expect(p.ops.slice(1)).toEqual([
      { op: 'clear', into: 'target 1', color: [0, 0, 0, 0] },
      // At density 1, half a game pixel rounds: 10.5 lands on 11 (Math.round).
      { op: 'quads', into: 'target 1', quads: [expect.objectContaining({ shader: 'fill', dx: 11, dy: 13, dw: 1, dh: 1 })], blend: 'add', keep: 'opaque' },
      { op: 'pass', into: 'screen', shader: 'glow', values: expect.any(Float32Array), width: 100, height: 50, inputs: [{ name: 'world', from: 'target 1', density: 1 }] },
    ])
    expect((p.ops[3] as { values: Float32Array }).values[0]).toBe(0.5)
  })

  it('move the tiles and the sprites of the maps with the camera and the offset, as they do things', () => {
    loadGame({
      settings: { ...DEFAULT_SETTINGS, columns: 10, rows: 5, tileSize: 10 },
      sprites: [{ name: 'dot', frameWidth: 2, frameHeight: 2, durations: [100], origin: { x: 1, y: 2 }, sheet }],
    })
    const plane = new Uint32Array(50)
    plane[2 * 10 + 3] = tileCode(0, 0, 0)
    setMaps(10, [{ name: 'rock', sheet: { width: 80, height: 10 } as unknown as CanvasImageSource }], [{ name: 'room', x: 0, y: 0, width: 10, height: 5, tilesets: ['rock'], planes: [plane], actors: [], sprites: [{ sprite: 'dot', x: 40, y: 30 }] }])
    placeActors()
    camera.x = 4
    camera.y = 7
    const at = (p: Recording) => p.ops.flatMap((o) => (o.op === 'quads' ? o.quads.filter((q) => q.shader === 'sprite').map((q) => [q.dx, q.dy]) : []))
    const drawn = (offset: { x: number; y: number }) => at(renderWith((f) => {
      const t = f.target(f.width, f.height, 2)
      t.draw(f.layers[0].tiles, { offset })
      t.draw(f.layers[0].things, { offset })
    }))
    const [tile, dot] = drawn({ x: 0, y: 0 })
    // The sprite stands on its origin.
    expect([tile, dot]).toEqual([[(30 - 4) * 2, (20 - 7) * 2], [(40 - 1 - 4) * 2, (30 - 2 - 7) * 2]])
    expect(drawn({ x: 1, y: 3 })).toEqual([[tile[0] + 2, tile[1] + 6], [dot[0] + 2, dot[1] + 6]])
    camera.x = 6
    camera.y = 8
    expect(drawn({ x: 0, y: 0 })).toEqual([[tile[0] - 4, tile[1] - 2], [dot[0] - 4, dot[1] - 2]])
  })

  it("pass a shader's values given, and refuse a sprite or anything but a target as a pass's input", () => {
    loadGame({ settings: { ...DEFAULT_SETTINGS, columns: 10, rows: 5, tileSize: 10 }, sprites: [{ name: 'dot', frameWidth: 2, frameHeight: 2, durations: [100], sheet }], shaders: [{ name: 'present', source: 'uniform sampler2D world;\nuniform vec2 shift;\nvec4 draw(vec2 at) { return picture(world, at + shift); }' }] })
    // The decision's game-pixel world: one pixel larger, from the camera's whole pixel, placed by its fraction.
    camera.x = 3.25
    const p = renderWith((f) => {
      const fx = f.camera.x - Math.floor(f.camera.x)
      const fy = f.camera.y - Math.floor(f.camera.y)
      const world = f.target(f.width + 1, f.height + 1, 1)
      world.draw(f.layers[0].things, { offset: { x: fx, y: fy } })
      f.screen.pass(shader('present').with({ shift: { x: fx, y: fy } }), { world })
    })
    const pass = p.ops.find((o) => o.op === 'pass') as { values: Float32Array }
    expect([...pass.values.slice(0, 2)]).toEqual([0.25, 0])
    expect(() => renderWith((f) => f.screen.pass(shader('present').with({ world: sprite('dot') }), {}))).toThrow('give it in the inputs')
    expect(() => renderWith((f) => f.screen.pass('present', { world: 3 as never }))).toThrow('an input is a target')
  })

  it('refuse a target without a size, and a color they cannot read', () => {
    expect(() => renderWith((f) => f.target(0, 10, 1))).toThrow('a target has a width, a height and a density above 0')
    expect(() => renderWith((f) => f.screen.clear('red'))).toThrow('not a color')
  })
})

describe('shaders on calls', () => {
  const flash = 'uniform float since;\nuniform vec4 tint = vec4(1.0, 0.5, 0.0, 1.0);\nuniform sampler2D mask;\nvec4 draw(vec2 at) { return tint; }\n'
  const game = () => loadGame({ settings: { ...DEFAULT_SETTINGS, columns: 10, rows: 5, tileSize: 10 }, shaders: [{ name: 'flash', source: flash }], sprites: [{ name: 'dot', frameWidth: 2, frameHeight: 2, durations: [100], sheet }, { name: 'box', frameWidth: 5, frameHeight: 5, durations: [100], sheet }] })

  it('are made by name, never change, and check their values where they are given', () => {
    game()
    const s = shader('flash')
    const t = s.with({ since: 1.5 })
    expect([s.values, t.values, t.with({ tint: '#ff0000' }).values]).toEqual([{}, { since: 1.5 }, { since: 1.5, tint: '#ff0000' }])
    expect(Object.isFrozen(t)).toBe(true)
    expect(() => shader('fog')).toThrow('There is no shader "fog" (there are: sprite, fill, text, flash)')
    expect(() => s.with({ sinse: 1 } as never)).toThrow("shader('flash').with({ sinse: … }): flash.glsl has no value named sinse (it has: since, tint, mask)")
    expect(() => s.with({ since: 'now' } as never)).toThrow('it is a float, so a number; not "now"')
    expect(() => s.with({ tint: 'red' })).toThrow('it is a vec4, so a color')
    expect(() => s.with({ mask: '#fff' } as never)).toThrow('mask is a sampler2D, an input: give it a sprite')
    expect(() => drawWorld(1, () => screen.sprite(sprite('dot'), 'flash' as never))).toThrow("screen.sprite: \"flash\" is not a shader. Give one by name, shader('flash')")
  })

  it('go wherever a color goes, each quad carrying its values, the defaults for the others', () => {
    game()
    const p = painted(2)
    const s = shader('flash').with({ since: 1.5 })
    drawWorld(1, undefined, () => {
      screen.rect(1, 1, 2, 2, s)
      screen.sprite(sprite('dot'), s)
      screen.rect(0, 0, 1, 1, '#fff')
    })
    const ui = p.ops.filter((o) => o.op === 'quads').at(-1)
    expect(ui?.op === 'quads' && ui.quads.map((q) => [q.shader, q.look === s, q.color])).toEqual([['flash', true, ''], ['flash', true, ''], ['fill', false, '#fff']])
    // The sprite's vertices: its values after position, at, size, art and frame; the defaults where none was given.
    expect([...p.vertices.slice(VERTEX_FLOATS * 4 + 10, VERTEX_FLOATS * 4 + 18)]).toEqual([1.5, 0, 0, 0, 1, 0.5, 0, 1])
    expect([...p.vertices.slice(VERTEX_FLOATS * 4 + 4, VERTEX_FLOATS * 4 + 10)]).toEqual([2, 2, 0, 0, 2, 2])
  })

  it('see a panel as one quad: `at` on the box drawn, its frame stretched over it', () => {
    game()
    const p = painted(2)
    drawWorld(1, undefined, () => screen.panel(sprite('box'), 1, 1, 30, 12, shader('flash')))
    const ui = p.ops.filter((o) => o.op === 'quads').at(-1)
    expect(ui?.op === 'quads' && ui.quads.map((q) => [q.sw, q.sh, q.w, q.h, q.dx, q.dy, q.dw, q.dh])).toEqual([[5, 5, 30, 12, 2, 2, 60, 24]])
    expect([...p.vertices.slice(4, 10)]).toEqual([30, 12, 0, 0, 5, 5])
  })

  it('are drawn without their shader on a 2D canvas: the art as saved, nothing for a fill', () => {
    game()
    const calls: unknown[][] = []
    attachScreen(canvasPainter(fakeCanvas(100, 50, calls).canvas), 1)
    drawWorld(1, undefined, () => {
      screen.rect(0, 0, 4, 4, shader('flash'))
      screen.sprite(sprite('dot').at(3, 4), shader('flash'))
    })
    expect(calls).toEqual([['image', 0, 0, 2, 2, 3, 4, 2, 2]])
  })
})

describe('colors', () => {
  it('read hex and rgb()/rgba(), straight, opacity on 8 bits as a canvas keeps it', () => {
    expect(colorOf('#ff000080')).toEqual([1, 0, 0, 128 / 255])
    expect(colorOf('#f00')).toEqual([1, 0, 0, 1])
    expect(colorOf('#1a1c2c')).toEqual([0x1a / 255, 0x1c / 255, 0x2c / 255, 1])
    expect(colorOf('rgba(24, 20, 37, 0.7)')).toEqual([24 / 255, 20 / 255, 37 / 255, 179 / 255])
    expect(colorOf('rgb(255,255,255)')).toEqual([1, 1, 1, 1])
    for (const bad of ['red', '#ff000', 'hsl(0, 50%, 50%)', 'rgba(1, 2)', '']) expect(colorOf(bad)).toBe(null)
  })

  it('are checked where the game draws them', () => {
    painted()
    expect(() => drawWorld(1, () => screen.rect(0, 0, 1, 1, 'red'))).toThrow('screen.rect: "red" is not a color')
  })
})

describe('the atlas', () => {
  it('packs sheets in shelves, growing a page before starting another, a sheet too large on its own', () => {
    const a = new Atlas(64)
    expect(a.place(30, 10)).toEqual({ page: 0, x: 0, y: 0 })
    expect(a.place(20, 8)).toEqual({ page: 0, x: 30, y: 0 })
    expect(a.place(10, 10)).toEqual({ page: 0, x: 50, y: 0 })
    expect(a.place(20, 20)).toEqual({ page: 0, x: 0, y: 10 })
    // A page starts at 256 or less when full pages are smaller: this one is 64, so it is full.
    expect(a.place(64, 64)).toEqual({ page: 1, x: 0, y: 0 })
    expect(a.place(65, 1)).toBe(null)
    const b = new Atlas()
    b.place(256, 256)
    b.place(10, 10)
    // The first page grew to fit the second sheet beside the first.
    expect(b.pages[0].size).toBe(512)
  })
})

describe('shaders', () => {
  it('put the prelude in front and carry their values in the vertices, a vec4 never across two', () => {
    const s = assemble('t', 'uniform float a;\nuniform vec4 color;\nuniform vec2 b;\nuniform bool on;\nuniform sampler2D world;\nvec4 draw(vec2 at) { return color; }\n')
    expect(s.values).toEqual([
      { name: 'a', type: 'float', at: 0, value: [0] },
      { name: 'color', type: 'vec4', at: 4, value: [0, 0, 0, 0] },
      { name: 'b', type: 'vec2', at: 8, value: [0, 0] },
      { name: 'on', type: 'bool', at: 10, value: [0] },
    ])
    expect(s.inputs).toEqual(['world'])
    expect(s.fragment).toMatch(/^#version 300 es\n/)
    expect(s.fragment).toContain('uniform Input world;')
    expect(s.fragment).toContain('  color = lucarne_values[1].xyzw;')
    expect(s.fragment).toContain('  on = lucarne_values[2].z != 0.0;')
    // The file's own lines are numbered from 1 in errors.
    expect(s.fragment).toContain('#line 1\nfloat a;')
    expect(() => assemble('t', 'uniform mat4 m;\nvec4 draw(vec2 at) { return vec4(0.0); }')).toThrow('t.glsl:1:1 A value is a float')
    // Defaults are stripped, every line kept where it was.
    expect(assemble('t', 'uniform float d = 0.5;\nvec4 draw(vec2 at) { return vec4(d); }').fragment).toContain('#line 1\nfloat d;\nvec4 draw')
    expect(Object.keys(BASE_SHADERS).sort()).toEqual(['fill', 'sprite', 'text'])
  })

  it('read an input by its number, its sampler never in a struct nor given to a function', () => {
    const source = 'uniform sampler2D world;\nuniform sampler2D light;\nvec4 soft(Input from, vec2 at) { return picture(from, at / from.size); }\nvec4 draw(vec2 at) { return picture(world, at) + soft(light, at); }\n'
    const { fragment, inputs } = assemble('t', source)
    expect(inputs).toEqual(['world', 'light'])
    expect(fragment).toContain('uniform sampler2D lucarne_input0;\nuniform sampler2D lucarne_input1;\nvec4 lucarne_read(int image, ivec2 at) {\n  if (image == 0) return texelFetch(lucarne_input0, at, 0);\n  return texelFetch(lucarne_input1, at, 0);\n}\n#line 1\nuniform Input world;\nuniform Input light;')
    // Chrome on some Android phones does not compile the others (decisions/drawing.md).
    const code = fragment.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')
    for (const line of code.split('\n')) if (/\bsampler2D\b/.test(line)) expect(line).toMatch(/^(?:precision highp|uniform) sampler2D(?: \w+)?;$/)
    // Without inputs the prelude's function still has a body: GLSL refuses a call to one without.
    expect(assemble('t', 'vec4 draw(vec2 at) { return picture(at); }').fragment).toContain('vec4 lucarne_read(int image, ivec2 at) {\n  return vec4(0.0);\n}')
  })

  it('give a quad\'s corners where a canvas turns it, its art\'s pixels in `at`, and its color as a value', () => {
    const out = new Float32Array(VERTEX_FLOATS * 4)
    const corner = (k: number) => [...out.slice(k * VERTEX_FLOATS, k * VERTEX_FLOATS + 10)]
    // A 4 × 2 frame mirrored, at (10, 20), 8 × 4 display pixels.
    const q: Quad = { shader: 'sprite', look: null, sheet, sx: 4, sy: 0, sw: 4, sh: 2, w: 4, h: 2, dx: 10, dy: 20, dw: 8, dh: 4, turn: MIRRORED, color: '' }
    writeQuad(out, 0, q, { x: 100, y: 50 }, new Float32Array(16))
    // The frame's top left lands on the right: mirrored.
    expect(corner(0)).toEqual([18, 20, 0, 0, 4, 2, 104, 50, 4, 2])
    expect(corner(3)).toEqual([10, 24, 4, 2, 4, 2, 104, 50, 4, 2])
    const fill: Quad = { ...q, shader: 'fill', sheet: null, turn: 0, color: '#ff000080' }
    const { values } = assemble('fill', BASE_SHADERS.fill)
    writeQuad(out, 0, fill, null, quadValues({ values, defaults: new Float32Array(16) }, fill))
    // No art: a frame of nothing, so `picture()` reads transparent.
    expect([...out.slice(8, 14)]).toEqual([0, 0, 1, 0, 0, Math.fround(128 / 255)])
  })

  it("come from the engine and the game, a game's file of the same name replacing the engine's", () => {
    const fill = 'uniform vec4 color;\nuniform float glow = 1.0;\nvec4 draw(vec2 at) { return color * glow; }'
    loadGame({ shaders: [{ name: 'smoke', source: 'vec4 draw(vec2 at) { return vec4(1.0); }' }, { name: 'fill', source: fill }] })
    expect(shaderSource('smoke')).toContain('vec4(1.0)')
    expect(shaderSource('fill')).toBe(fill)
    expect(shaderNames().sort()).toEqual(['fill', 'smoke', 'sprite', 'text'])
    loadGame()
    expect(shaderSource('smoke')).toBe(undefined)
    expect(shaderSource('fill')).toBe(BASE_SHADERS.fill)
  })

  it("refuse a game's copy of an engine's shader that drops or changes a value the engine gives it", () => {
    expect(() => assemble('fill', 'vec4 draw(vec2 at) { return vec4(0.0); }')).toThrow("fill.glsl:1:1 fill.glsl replaces the engine's fill shader, which is given color")
    expect(() => assemble('text', 'uniform vec3 color;\nvec4 draw(vec2 at) { return vec4(color, 1.0); }')).toThrow('whose color is a vec4')
    expect(() => assemble('sprite', 'uniform float extra = 1.0;\nvec4 draw(vec2 at) { return picture(at) * extra; }')).not.toThrow()
  })

  it("give the game's palette to the prelude, each color with its shadow, see-through ones too", () => {
    loadGame({ palette: ['#FFFFFF', '#808080', '#000000', '#00000080', 'red'], shadows: { '#ffffff': '#000000' } })
    expect(gamePalette()).toEqual({
      colors: ['#ffffff', '#808080', '#000000', '#00000080'],
      shadows: { '#ffffff': '#000000', '#808080': '#000000', '#000000': '#000000', '#00000080': '#00000080' },
    })
    expect(assemble('t', 'vec4 draw(vec2 at) { return shadowOf(nearest(palette(0))); }').fragment).toContain('  paletteSize = lucarne_paletteSize;')
  })

  it("are checked before Play: the parser's mistakes, then the compiler's, at the file's lines", () => {
    // Node has no WebGL2: only what reading the file finds.
    expect(shaderErrors([{ name: 'smoke', source: 'uniform mat3 m;\nvec4 draw(vec2 at) { return vec4(1.0); }' }, { name: 'ok', source: 'vec4 draw(vec2 at) { return vec4(1.0); }' }])).toEqual([
      { file: 'shaders/smoke.glsl', line: 1, col: 1, message: expect.stringContaining('not a mat3') },
    ])
    // A line past the file is the engine's main: said at the file's last line.
    expect(compileErrors("ERROR: 0:3: 'x' : undeclared identifier\nERROR: 0:40: 'draw' : no matching overloaded function found\nERROR: 2 compilation errors.", 5)).toEqual([
      { line: 3, col: 1, message: "'x' : undeclared identifier" },
      { line: 5, col: 1, message: "'draw' : no matching overloaded function found" },
    ])
  })

  it('say so where there is no WebGL2: no 2D fallback for the game', () => {
    const canvas = { getContext: () => null, addEventListener() {} } as unknown as HTMLCanvasElement
    expect(() => webglPainter(canvas)).toThrow('This browser cannot show the game: it has no WebGL2.')
  })
})

describe("a game's own render.ts", () => {
  /** A game whose game.js exports `render` (and its `values`), as the build makes it from render.ts. */
  async function gameWith(render: unknown, values?: unknown) {
    await importGame(async () => ({ actors: { dot: Dot }, services: {}, render, values }))
  }

  it('draws in place of the engine\'s, until another game loads', async () => {
    const p = painted()
    spawn(Dot, { x: 5, y: 30 })
    await gameWith((f: Frame) => {
      const world = f.target(f.width, f.height, 1)
      world.draw(f.layers[0].things)
    })
    drawWorld(1)
    expect(p.ops.map((o) => `${o.op} ${o.into}`)).toEqual(['clear screen', 'quads target 1'])
    loadGame()
    const q = painted()
    drawWorld(1)
    expect(q.ops.filter((o) => o.into === 'screen').length).toBeGreaterThan(1)
  })

  it('must be a function', async () => {
    await expect(gameWith(3)).rejects.toThrow('render.ts exports a render that is not a function')
  })

  it('sees the frame, never the world: random(), reading the world, drawing on the screen and changing the game throw, naming render.ts', async () => {
    painted()
    const tries: [string, () => unknown, string][] = [
      ['random', () => random(), 'random() in render.ts'],
      ['find', () => find(Dot), 'find() in render.ts: the pipeline sees the frame, never the world'],
      ['use', () => use(Service), 'use() in render.ts'],
      ['tileAt', () => tileAt(0, 0, 'main'), 'tileAt() in render.ts'],
      ['screen', () => screen.rect(0, 0, 1, 1, '#fff'), 'screen drawing in render.ts'],
      ['spawn', () => spawn(Dot, { x: 0, y: 0 }), 'spawn() in render.ts: the pipeline only places what the frame holds'],
    ]
    for (const [, run, message] of tries) {
      loadGame({ settings: { ...DEFAULT_SETTINGS, columns: 10, rows: 5, tileSize: 10 } })
      painted()
      await gameWith(() => run())
      let caught: unknown = null
      try {
        drawWorld(1)
      } catch (err) {
        caught = err
      }
      expect(String(caught)).toContain(message)
      expect(blameOf(caught)).toBe('render.ts')
    }
    // Outside render.ts, all of it works again.
    expect(currentPhase()).toBe('idle')
  })
})

describe('screen.set: values for render.ts', () => {
  const values = { depth: number(0), glow: flag(false), mood: oneOf('calm', 'storm') }

  /** A game with these values whose pipeline keeps each frame it gets. */
  async function valuedGame(seen: Frame[], declared: unknown = values) {
    await importGame(async () => ({ actors: {}, services: {}, render: (f: Frame) => void seen.push(f), values: declared }))
  }

  class Lamp extends Actor.with({ depth: number(0) }) {
    draw() {
      if (this.depth) screen.set({ depth: this.depth })
      screen.set({ glow: true })
      screen.rect(0, 0, 1, 1, '#fff')
    }
  }

  it("label a thing in an actor's draw(), the frame in the game service's draw() and ui(), over the defaults; the last set wins", async () => {
    painted()
    const seen: Frame[] = []
    await valuedGame(seen)
    spawn(Lamp, { x: 5, y: 10, depth: 3 })
    spawn(Lamp, { x: 6, y: 10 })
    drawWorld(1, () => screen.set({ mood: 'storm', depth: 1 }), () => screen.set({ depth: 2 }))
    const f = seen[0]
    expect(f.values).toEqual({ depth: 2, glow: false, mood: 'storm' })
    expect(f.layers[0].things.map((t) => t.values)).toEqual([
      { depth: 3, glow: true, mood: 'calm' },
      { depth: 0, glow: true, mood: 'calm' },
    ])
    expect(f.layers[0].tiles.values).toEqual({ depth: 0, glow: false, mood: 'calm' })
    // Not set in an update: the defaults again.
    drawWorld(1)
    expect(seen[1].values).toEqual({ depth: 0, glow: false, mood: 'calm' })
  })

  it('are per viewer', async () => {
    painted()
    const seen: Frame[] = []
    await valuedGame(seen)
    const a = { camera }
    const b = { camera }
    let n = 0
    recordPictures([a, b], undefined, () => screen.set({ depth: ++n }))
    paintPicture(pictureOf(b)!, 1)
    paintPicture(pictureOf(a)!, 1)
    expect(seen.map((f) => f.values.depth)).toEqual([2, 1])
  })

  it('fail loudly: without values, a name not declared, a wrong value, outside draw(), in render.ts', async () => {
    painted()
    expect(() => drawWorld(1, () => screen.set({ depth: 1 }))).toThrow('this game has no values for render.ts')
    await valuedGame([])
    expect(() => drawWorld(1, () => screen.set({ night: 1 } as never))).toThrow('render.ts declares no value "night" (its values: depth, glow, mood)')
    expect(() => drawWorld(1, () => screen.set({ mood: 'rain' } as never))).toThrow('mood is one of "calm", "storm", not "rain"')
    expect(() => drawWorld(1, () => screen.set({ glow: 1 } as never))).toThrow('glow is true or false, not 1')
    expect(() => screen.set({ depth: 1 })).toThrow("call it in an actor's draw(), or the game service's draw() or ui()")
    await importGame(async () => ({ actors: {}, services: {}, render: () => screen.set({ depth: 1 }), values }))
    let caught: unknown = null
    try {
      drawWorld(1)
    } catch (err) {
      caught = err
    }
    expect(String(caught)).toContain('screen.set in render.ts: values are set where things are drawn')
    expect(blameOf(caught)).toBe('render.ts')
  })

  it('are numbers, strings, flags or a oneOf, declared once per game', async () => {
    let caught: unknown = null
    try {
      await valuedGame([], { names: text('a') })
    } catch (err) {
      caught = err
    }
    expect(String(caught)).toContain('values.names in render.ts: a value for render.ts is a number(), string(), flag() or oneOf()')
    expect(blameOf(caught)).toBe('render.ts')
    // Another game starts without them.
    loadGame()
    painted()
    expect(() => drawWorld(1, () => screen.set({ depth: 1 }))).toThrow('this game has no values for render.ts')
  })
})
