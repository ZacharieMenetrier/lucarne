import { sample } from './samples'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeCanvas as makeCanvas } from './browser'
import { loadGame, updateGame } from '../runtime/engine'
import { FONT_CHARACTERS, FONT_COLUMNS, FONT_ROWS, Font, setFonts, type FontData } from '../runtime/fonts'
import { parseSettings, screenSize, serializeSettings, settingsError } from '../runtime/game'
import { input } from '../runtime/input'
import { setLayers } from '../runtime/layers'
import { map as mapRect, mapAt, setMaps, type MapData } from '../runtime/maps'
import { animationCode, autoCode, tileCode, turnMirrored, turnRight, turnedAround, turnedRect } from '../runtime/tilecodes'
import { inPhase } from '../runtime/phase'
import { Runner } from '../runtime/runner'
import { screen, setScreenSize } from '../runtime/screen'
import { attachScreen, paintPicture, writtenText } from '../runtime/frame'
import { MAX_TINTS, canvasPainter, tinted, tintsOf } from '../runtime/canvas'
import { Art, setSprites, sprite } from '../runtime/sprites'
import { setSounds, sound } from '../runtime/sound/sounds'
import { heardSounds } from '../runtime/sound/hearing'
import { emptySound } from '../runtime/sound/sfx'
import { wait, type Script } from '../runtime/scripts'
import { number, string } from '../runtime/values'
import { camera } from '../runtime/camera'
import { Actor, actorsIn, find, pictureActor, placeActors, registerActors, spawn, worldActors } from '../runtime/world'
import { drawPreviewOn, drawWorld, gizmosOf, paintCallsOn } from '../runtime/pictures'

const data = {
  name: 'hero',
  frameWidth: 8,
  frameHeight: 8,
  durations: [100, 50, 100],
  sheet: {} as CanvasImageSource,
}

/** A screen of `w` × `h` game pixels at ×`scale`, recording what is drawn. */
function screenAt(w: number, h: number, scale: number) {
  const fake = fakeCanvas(w * scale, h * scale)
  setScreenSize({ width: w, height: h })
  attachScreen(canvasPainter(fake.canvas), scale)
  return fake.calls
}

function fakeCanvas(width: number, height: number) {
  const calls: unknown[][] = []
  return { ...makeCanvas(width, height, calls), calls }
}

/**
 * A runner for a game of `size` game pixels, on the world as the test set it (its start does
 * not load another game).
 */
function runner(canvas: HTMLCanvasElement, onError: (err: unknown) => void, size = { width: 320, height: 176 }) {
  setScreenSize(size)
  return new Runner(canvas, onError, async () => {}, 1, size)
}

beforeEach(() => loadGame({ sprites: [data] }))

/** One update, as the runner makes it. */
function update() {
  return updateGame()
}

/** An actor whose script calls `each` on every update (not when it is created). */
function every<T extends Actor>(Base: abstract new (...a: any) => T, each: (self: T) => void) {
  abstract class Every extends (Base as unknown as typeof Actor) {
    create() {
      this.start(this.loop())
    }
    *loop(): Script {
      for (;;) {
        yield wait()
        each(this as unknown as T)
      }
    }
  }
  return Every as unknown as abstract new (...a: any) => T
}

describe('settings', () => {
  it('count the screen in tiles: 20 × 11 of 16 pixels unless set', () => {
    const s = parseSettings(null)
    expect(s).toEqual({ columns: 20, rows: 11, tileSize: 16, tags: ['solid'], collide: [[0, 0]], layers: ['main'], defaultLayer: 'main' })
    expect(screenSize(s)).toEqual({ width: 320, height: 176 })
    const mine = { columns: 24, rows: 13, tileSize: 8, tags: ['solid', '', 'water'], collide: [[0, 0], [0, 2]] as [number, number][], layers: ['water', 'main', 'roofs'], defaultLayer: 'main' }
    expect(parseSettings(serializeSettings(mine))).toEqual(mine)
  })

  it('keep wrong values to their default, and the screen within 4096 pixels', () => {
    const tags = { tags: ['solid'], collide: [[0, 0]], layers: ['main'], defaultLayer: 'main' }
    expect(parseSettings('{ "columns": 2.5, "rows": "9", "tileSize": 3 }')).toEqual({ columns: 20, rows: 11, tileSize: 16, ...tags })
    expect(parseSettings('{ "columns": 256, "rows": 256, "tileSize": 64 }')).toEqual({ columns: 64, rows: 64, tileSize: 64, ...tags })
    const sizes = (columns: number, rows: number, tileSize: number) => ({ ...parseSettings(null), columns, rows, tileSize })
    expect(settingsError(sizes(20, 11, 16))).toBe(null)
    expect(settingsError(sizes(0, 11, 16))).toMatch(/^Columns/)
    expect(settingsError(sizes(100, 11, 64))).toMatch(/6400 × 704/)
  })

  it('read tags tolerantly: a name that is no word, or twice, is an unused slot; pairs each once, the lower first', () => {
    const s = parseSettings('{ "tags": ["solid", "two words", "water", "water", 3, ""], "collide": [[2, 0], [0, 2], [0, 0], [40, 1], "x"] }')
    expect(s.tags).toEqual(['solid', '', 'water'])
    expect(s.collide).toEqual([[0, 0], [0, 2]])
    // Layers: words, each once, 16 at most; the default one of them, else the bottom one.
    const l = parseSettings('{ "layers": ["water", "two words", "main", "water", 3], "defaultLayer": "sky" }')
    expect([l.layers, l.defaultLayer]).toEqual([['water', 'main'], 'water'])
    expect(parseSettings('{ "tags": ["", "water"], "collide": [] }')).toMatchObject({ tags: ['solid', 'water'], collide: [] })
  })
})

describe('sprites', () => {
  it('picks the frame for a time, looping', () => {
    const a = new Art(data)
    expect(a.duration).toBe(250)
    expect([0, 99, 100, 149, 150, 249, 250, 350].map((t) => a.frameAt(t))).toEqual([0, 0, 1, 1, 2, 2, 0, 1])
    expect(a.frameAt(-1)).toBe(2)
  })

  it('are one frame at a place, the same value each time, never playing by themselves', () => {
    const s = sprite('hero', 1)
    expect(s).toBe(sprite('hero', 1))
    expect([s.frame, s.x, s.y, s.flipX]).toEqual([1, 0, 0, false])
    const moved = s.at(3, -2, true)
    expect([moved.frame, moved.x, moved.y, moved.flipX]).toEqual([1, 3, -2, true])
    expect([s.x, s.y]).toEqual([0, 0])
    expect(() => sprite('hero', 3)).toThrow("sprite('hero', 3): hero has 3 frames, from 0.")
    expect(() => s.at(NaN, 0)).toThrow('a place is two numbers')
  })

  it('say where their points are on their frame, from their origin, placed and mirrored', () => {
    setSprites([{ ...data, origin: { x: 4, y: 7 }, points: [
      { hand: { x: 6, y: 3 } }, { hand: { x: 7, y: 3 } }, { hand: { x: 6, y: 2 } },
    ] }])
    expect(sprite('hero').point('hand')).toEqual({ x: 2, y: -4 })
    expect(sprite('hero', 2).point('hand')).toEqual({ x: 2, y: -5 })
    expect(sprite('hero').at(10, 20).point('hand')).toEqual({ x: 12, y: 16 })
    expect(sprite('hero').at(10, 20, true).point('hand')).toEqual({ x: 8, y: 16 })
    expect(() => sprite('hero').point('hat')).toThrow('hero has no point named "hat" (it has: hand)')
    setSprites([data])
    expect(() => sprite('hero').point('hand')).toThrow('(it has: none)')
  })

  it('give the box of a tag on their frame, placed and mirrored as the picture, or null without one', () => {
    loadGame({ settings: { ...parseSettings(null), tags: ['solid', 'hurt'] }, sprites: [{ ...data, origin: { x: 4, y: 7 }, boxes: [
      [{ tag: 0, x: 2, y: 6, width: 4, height: 2 }, { tag: 1, x: 1, y: 0, width: 6, height: 8 }],
      [{ tag: 0, x: 2, y: 6, width: 4, height: 2 }],
      [],
    ] }] })
    const solid = sprite('hero').box('solid')!
    expect([solid.x, solid.y, solid.width, solid.height, solid.tag]).toEqual([-2, -1, 4, 2, 'solid'])
    expect(sprite('hero', 1).box('hurt')).toBe(null)
    expect(sprite('hero', 2).box('solid')).toBe(null)
    // Mirrored around the origin pixel: columns 1 to 6 from column 4 become -3 to 2 (mirrored, -2 to 3).
    const hurt = sprite('hero').at(10, 20, true).box('hurt')!
    expect([hurt.x, hurt.y, hurt.width, hurt.height, hurt.tag]).toEqual([8, 13, 6, 8, 'hurt'])
    expect(() => sprite('hero').box('blade')).toThrow(`sprite('hero').box("blade"): there is no tag "blade" (the tags: "solid", "hurt").`)
    // The same rectangle, with another tag.
    const fly = solid.as('hurt')
    expect([fly.x, fly.y, fly.width, fly.height, fly.tag]).toEqual([-2, -1, 4, 2, 'hurt'])
    expect(() => solid.as('blade')).toThrow('box.as("blade"): there is no tag "blade"')
    expect(Object.isFrozen(solid)).toBe(true)
  })

  it('looks sprites up by name', () => {
    expect(sprite('hero').origin).toEqual({ x: 0, y: 0 })
    expect(() => sprite('cat')).toThrow('there are: hero')
  })
})

describe('screen', () => {
  it('keeps game pixels as the unit and scales to the canvas', () => {
    const calls = screenAt(384, 216, 5)
    expect([screen.width, screen.height]).toEqual([384, 216])
    drawWorld(1, () => {
      screen.clear('#000')
      screen.rect(10, 20, 3, 2, '#fff')
    })
    expect(calls).toEqual([
      ['rect', 0, 0, 1920, 1080],
      ['rect', 50, 100, 15, 10],
    ])
  })

  it('places fractions on display pixels, never resampling the art', () => {
    setSprites([{ ...data, origin: { x: 2, y: 7 } }])
    const calls = screenAt(384, 216, 5)
    const s = sprite('hero')
    // 1.5 game pixels at ×5: 7.5 display pixels, rounded to 8; the 8×8 art becomes 40×40.
    drawWorld(1, () => {
      screen.sprite(s.at(11.5, 10))
      screen.sprite(s.at(11.5, 10, true))
    })
    expect(calls).toEqual([
      ['image', 0, 0, 8, 8, 58 - 10, 50 - 35, 40, 40],
      // Mirrored around the middle of where it goes.
      ['transform', -1, -0, -0, 1, 58 - 25 + 20, 50 - 35 + 20],
      ['image', 0, 0, 8, 8, -20, -20, 40, 40],
    ])
  })

  it('can only be drawn on while the world draws', () => {
    expect(() => screen.rect(0, 0, 1, 1, '#fff')).toThrow("can only be drawn on in an actor's draw()")
  })

  it('stretches the middle row and column of a panel, keeping edges and corners', () => {
    setSprites([{ ...data, name: 'panel', frameWidth: 5, frameHeight: 5, durations: [100] }])
    const calls = screenAt(100, 100, 1)
    drawWorld(1, () => screen.panel(sprite('panel'), 10, 20, 30, 12))
    // Source columns 0-1 | 2 | 3-4 (rows the same) onto 10-11 | 12-37 | 38-39.
    expect(calls.map((c) => c.slice(1))).toEqual([
      [0, 0, 2, 2, 10, 20, 2, 2], [2, 0, 1, 2, 12, 20, 26, 2], [3, 0, 2, 2, 38, 20, 2, 2],
      [0, 2, 2, 1, 10, 22, 2, 8], [2, 2, 1, 1, 12, 22, 26, 8], [3, 2, 2, 1, 38, 22, 2, 8],
      [0, 3, 2, 2, 10, 30, 2, 2], [2, 3, 1, 2, 12, 30, 26, 2], [3, 3, 2, 2, 38, 30, 2, 2],
    ])
  })
})

/** An actor that draws a 1×1 rectangle where it is, in its color. */
class Dot extends Actor.with({ name: string('#f4f4f4') }) {
  draw() {
    screen.rect(0, 0, 1, 1, this.name)
  }
}

describe('actors', () => {
  it('are drawn between their last two positions, around themselves', () => {
    const calls = screenAt(100, 100, 10)
    const Mover = every(Dot, (d) => d.move(4, 2))
    spawn(Mover, { x: 10, y: 10 })
    update()
    update()
    drawWorld(0.5)
    // Halfway between (14, 12) and (18, 14), at ×10.
    expect(calls).toEqual([['rect', 160, 130, 10, 10]])
  })

  it('are drawn where they are when new or placed: no in-between', () => {
    const calls = screenAt(100, 100, 10)
    const dot = spawn(Dot, { x: 10, y: 10 })
    drawWorld(0.5)
    update()
    dot.place(50, 50)
    drawWorld(0.5)
    expect(calls).toEqual([
      ['rect', 100, 100, 10, 10],
      ['rect', 500, 500, 10, 10],
    ])
  })

  it('are drawn from the top of the world down, ties in creation order', () => {
    const calls = screenAt(100, 100, 1)
    spawn(Dot, { x: 0, y: 50, name: '#100' })
    spawn(Dot, { x: 1, y: 10, name: '#200' })
    spawn(Dot, { x: 2, y: 50, name: '#300' })
    drawWorld(1)
    expect(calls.map((c) => c[1])).toEqual([1, 0, 2])
  })

  it("are under the game's UI, drawn on the screen itself", () => {
    const calls = screenAt(100, 100, 1)
    spawn(Dot, { x: 10, y: 10 })
    camera.x = 5
    drawWorld(1, undefined, () => screen.rect(2, 3, 1, 1, '#fff'))
    expect(calls).toEqual([
      ['rect', 5, 10, 1, 1],
      ['rect', 2, 3, 1, 1],
    ])
  })
})

describe('camera', () => {
  it('keeps the actor it follows still in the middle while the world scrolls', () => {
    const calls = screenAt(100, 60, 5)
    const Walker = every(Dot, (d) => d.move(1.3, 0))
    const hero = spawn(Walker, { x: 30, y: 30 })
    camera.follow(hero)
    update()
    for (const alpha of [0, 0.3, 0.7, 1]) {
      drawWorld(alpha, () => screen.rect(0, 0, 1, 1, '#3a3'))
    }
    const heroes = calls.filter((_, i) => i % 2 === 1)
    expect(new Set(heroes.map((c) => `${c[1]},${c[2]}`))).toEqual(new Set(['250,150']))
    // The ground moves under it: the camera goes from x = 30 - 50 to 31.3 - 50, at ×5.
    const grounds = calls.filter((_, i) => i % 2 === 0).map((c) => c[1])
    expect(grounds).toEqual([100, 98, 95, 94])
  })

  it('jumps with an actor it follows when the actor is placed', () => {
    const calls = screenAt(100, 60, 1)
    const Teleporter = every(Dot, (d) => d.place(500, 500))
    camera.follow(spawn(Teleporter, { x: 30, y: 30 }))
    update()
    // At once around (500, 500), not halfway from where it was (that would be off screen).
    drawWorld(0.5, () => screen.rect(500, 500, 1, 1, '#3a3'))
    expect(calls[0].slice(1, 3)).toEqual([50, 30])
  })
})

describe('drawing off screen', () => {
  it('hands the canvas only what it shows, whatever is drawn off it', () => {
    const calls = screenAt(100, 60, 2)
    let drawn = 0
    class Far extends Actor {
      draw() {
        drawn++
        screen.rect(-2, -2, 4, 4, '#fff')
      }
    }
    for (const x of [-3, -1, 50, 101, 103]) spawn(Far, { x, y: 30 })
    drawWorld(1)
    expect(drawn).toBe(5)
    // The one at -1 shows its right edge, the one at 101 its left; those at -3 and 103 nothing.
    expect(calls.map((c) => c[1])).toEqual([-6, 96, 198])
  })

  it('draws the actors near the screen on every frame, and the far ones in turn', () => {
    screenAt(100, 60, 1)
    const counts = new Map<Actor, number>()
    class Counted extends Actor {
      draw() {
        counts.set(this, (counts.get(this) ?? 0) + 1)
        screen.rect(0, 0, 1, 1, '#fff')
      }
    }
    const near = spawn(Counted, { x: 50, y: 30 })
    const far = Array.from({ length: 60 }, (_, i) => spawn(Counted, { x: 5000 + i * 100, y: 30 }))
    // The first frame draws every actor; then the far ones, three a frame, each in its turn.
    for (let i = 0; i < 31; i++) drawWorld(1)
    expect(counts.get(near)).toBe(31)
    for (const t of far) expect(counts.get(t)).toBeGreaterThanOrEqual(2)
    for (const t of far) expect(counts.get(t)).toBeLessThanOrEqual(3)
  })

  it('learns how far actors draw from their feet: a long beam from off screen shows', () => {
    const calls = screenAt(100, 60, 1)
    class Beam extends Actor {
      draw() {
        screen.rect(-400, 0, 400, 1, '#f00')
      }
    }
    spawn(Beam, { x: 450, y: 30 })
    for (let i = 0; i < 5; i++) drawWorld(1)
    expect(calls.filter((c) => c[0] === 'rect').length).toBe(5)
  })

  it('finds an actor on screen whose header box is far from its feet', () => {
    const calls = screenAt(100, 60, 1)
    // The grid lists an actor by its box: it is looked for that far around the screen.
    class Lever extends Actor.with({ box: { x: 0, y: -400, width: 8, height: 8 } }) {
      draw() {
        screen.rect(0, 0, 1, 1, '#fff')
      }
    }
    for (let i = 0; i < 40; i++) spawn(Lever, { x: 10 + i, y: 30 })
    for (let i = 0; i < 3; i++) drawWorld(1)
    expect(calls.filter((c) => c[0] === 'rect').length).toBe(120)
  })
})

describe('maps', () => {
  const sheet = { name: 'sheet' } as unknown as CanvasImageSource
  /** A map of w × h cells at cell (x, y), every cell the tile at (1, 2) of "ground". */
  const map = (name: string, x: number, y: number, w: number, h: number): MapData => ({
    name, x, y, width: w, height: h,
    tilesets: ['ground'],
    planes: [new Uint32Array(w * h).fill(tileCode(0, 1, 2))],
    actors: [],
    sprites: [],
  })

  it('draws only the tiles on screen, under the actors, on whole display pixels', () => {
    const calls = screenAt(32, 32, 2)
    setMaps(16, [{ name: 'ground', sheet }], [map('a', 0, 0, 10, 10)])
    spawn(Dot, { x: 16, y: 8 })
    camera.x = 8
    camera.y = 0
    drawWorld(1)
    const tiles = calls.filter((c) => c[0] === 'image')
    // Columns 0 to 2 (x 0 to 48, partly seen), rows 0 to 2.
    expect(tiles.length).toBe(9)
    expect(tiles[0].slice(1)).toEqual([16, 32, 16, 16, -16, 0, 32, 32])
    // The actor is drawn after the tiles.
    expect(calls.findIndex((c) => c[0] !== 'image')).toBe(9)
  })

  it('draws each layer in turn: its tiles, then its actors; a cell holds a tile on each layer', () => {
    const calls = screenAt(32, 16, 1)
    setLayers({ layers: ['main', 'roofs'], defaultLayer: 'main' })
    const m = map('a', 0, 0, 2, 1)
    m.planes[0][1] = tileCode(0, 3, 0)
    // What is drawn, in order: a tile by where it is in its tileset, the actor as 'dot'.
    const drawn = () => calls.flatMap((c) => (c[0] === 'image' ? [`${c[1]},${c[2]}`] : c[0] === 'rect' && c[1] === 8 ? ['dot'] : []))
    setMaps(16, [{ name: 'ground', sheet, layers: [{ column: 3, row: 0, layer: 'roofs' }] }], [m])
    const dot = spawn(Dot, { x: 8, y: 8 })
    drawWorld(1)
    expect(drawn()).toEqual(['16,32', 'dot', '48,0'])
    // On the roofs, the actor is drawn after them.
    dot.layer = 'roofs'
    calls.length = 0
    drawWorld(1)
    expect(drawn()).toEqual(['16,32', '48,0', 'dot'])
    expect(() => (dot.layer = 'sky')).toThrow('there is no layer "sky" (the layers: "main", "roofs")')
    // A second plane: the roof over the ground tile, in one cell.
    m.planes.push(new Uint32Array(2))
    m.planes[1][0] = tileCode(0, 3, 0)
    setMaps(16, [{ name: 'ground', sheet, layers: [{ column: 3, row: 0, layer: 'roofs' }] }], [m])
    dot.layer = 'main'
    calls.length = 0
    drawWorld(1)
    expect(drawn()).toEqual(['16,32', 'dot', '48,0', '48,0'])
    setLayers({ layers: ['main'], defaultLayer: 'main' })
  })

  it('an actor\'s header puts it on a layer, and a placed sprite is on its art\'s', () => {
    setLayers({ layers: ['ground', 'main', 'sky'], defaultLayer: 'main' })
    class Bird extends Actor.with({ layer: 'sky' }) {}
    class Walker extends Actor {}
    expect(spawn(Bird).layer).toBe('sky')
    expect(spawn(Walker).layer).toBe('main')
    expect(() => Actor.with({ layer: 'space' })).toThrow('layer in the header of a class extending Actor: there is no layer "space"')
    setLayers({ layers: ['main'], defaultLayer: 'main' })
  })

  it('plays an animation: its frame by the game\'s clock, its layer and walls its first frame\'s', () => {
    const calls = screenAt(16, 16, 1)
    setLayers({ layers: ['main', 'roofs'], defaultLayer: 'main' })
    // The torch, then grass the walker stands on.
    const m = map('a', 0, 0, 2, 1)
    m.animations = ['torch']
    m.planes[0][0] = animationCode(0, 0)
    const tileset = {
      name: 'ground', sheet,
      animations: [{ name: 'torch', frames: [{ column: 2, row: 0 }, { column: 5, row: 1 }], fps: 4 }],
      boxes: [{ column: 2, row: 0, tag: 0, x: 0, y: 0, width: 16, height: 16 }],
      layers: [{ column: 2, row: 0, layer: 'roofs' }],
    }
    setMaps(16, [tileset], [m])
    const shown = (ms: number) => {
      calls.length = 0
      paintPicture({ update: 0, ms, camera: { x: 0, y: 0, fx: 0, fy: 0 }, ground: [], actors: [], ui: [], world: '{"copies":[],"removed":[]}', cells: new Map() }, 1)
      return calls.filter((c) => c[0] === 'image' && `${c[1]},${c[2]}` !== '16,32').map((c) => `${c[1]},${c[2]}`)
    }
    expect(shown(0)).toEqual(['32,0'])
    expect(shown(250)).toEqual(['80,16'])
    expect(shown(500)).toEqual(['32,0'])
    // Its first frame's box is a wall, whatever frame shows.
    const walker = spawn(Dot, { x: 24, y: 8 })
    walker.box = { x: -2, y: -2, width: 4, height: 4 }
    expect(walker.move(-16, 0)).toBe(false)
    setLayers({ layers: ['main'], defaultLayer: 'main' })
  })

  it('picks a Lines autotile\'s pieces by the neighbours it joins, its walls the piece\'s', () => {
    const calls = screenAt(48, 48, 1)
    // A plus of fences in a 3 × 3 map: the middle joins all four, each arm only the middle.
    const m = map('a', 0, 0, 3, 3)
    m.planes[0].fill(0)
    for (const i of [1, 3, 4, 5, 7]) m.planes[0][i] = autoCode(0)
    setMaps(16, [{ name: 'ground', sheet, format: 'lines', boxes: [{ column: 3, row: 3, tag: 0, x: 6, y: 6, width: 4, height: 4 }] }], [m])
    drawWorld(1)
    const pieces = calls.filter((c) => c[0] === 'image').map((c) => `${(c[1] as number) / 16},${(c[2] as number) / 16}@${(c[5] as number) / 16},${(c[6] as number) / 16}`)
    // Up 1, right 2, down 4, left 8. The middle joins all four (15, at 3, 3). Each arm joins the
    // middle, and the map's edge too, where the cell outside counts as its own: up and down 5
    // (1, 1), left and right 10 (2, 2).
    expect(pieces.sort()).toEqual(['1,1@1,0', '2,2@0,1', '2,2@2,1', '3,3@1,1', '1,1@1,2'].sort())
    // Only the middle piece (mask 15, at 3, 3) has a box: a post in the middle cell.
    const walker = spawn(Dot, { x: 24, y: 40 })
    walker.box = { x: -1, y: -1, width: 2, height: 2 }
    expect(walker.move(0, -20)).toBe(false)
    expect(walker.y).toBe(27)
  })

  it('draws a Dual grid autotile half a tile off the cells, a piece at each corner, cut at the map\'s edges', () => {
    const calls = screenAt(32, 32, 1)
    // One cell of grass in the middle of a 2 × 2 map, at the top left one.
    const m = map('a', 0, 0, 2, 2)
    m.planes[0].fill(0)
    m.planes[0][0] = autoCode(0)
    setMaps(16, [{ name: 'ground', sheet, format: 'dual', boxes: [{ column: 2, row: 1, tag: 0, x: 0, y: 0, width: 16, height: 16 }] }], [m])
    drawWorld(1)
    const images = calls.filter((c) => c[0] === 'image').map((c) => c.slice(1))
    // Corners around the cell: its own is bottom right of the top left corner (8), and so on.
    // The corners on the map's edge count the cell outside as the one next to it: full there.
    expect(images).toEqual([
      // Corner (0, 0): every cell around is the grass cell, clamped: full (2, 1), its bottom right quarter in the map.
      [40, 24, 8, 8, 0, 0, 8, 8],
      // Corner (1, 0): left cells grass (1 + 4): (3, 2), its bottom half in the map.
      [48, 40, 16, 8, 8, 0, 16, 8],
      // Corner (0, 1): top cells grass (1 + 2): (1, 2), its right half in the map.
      [24, 32, 8, 16, 0, 8, 8, 16],
      // Corner (1, 1): only the top left (1): (3, 3).
      [48, 48, 16, 16, 8, 8, 16, 16],
    ])
    // The grass cell is a wall, whole: the full piece's box.
    const walker = spawn(Dot, { x: 24, y: 8 })
    walker.box = { x: -2, y: -2, width: 4, height: 4 }
    expect(walker.move(-12, 0)).toBe(false)
    expect(walker.x).toBe(18)
  })

  it('draws a turned tile turned in its own cell', () => {
    const calls = screenAt(32, 16, 1)
    const m = map('a', 0, 0, 2, 1)
    m.planes[0][1] = tileCode(0, 3, 0, 1)
    setMaps(16, [{ name: 'ground', sheet }], [m])
    drawWorld(1)
    // A quarter turn clockwise, around the middle of the second cell.
    expect(calls.filter((c) => c[0] === 'transform')).toEqual([['transform', 0, 1, -1, 0, 24, 8]])
    expect(calls.filter((c) => c[0] === 'image').map((c) => c.slice(1))).toEqual([
      [16, 32, 16, 16, 0, 0, 16, 16],
      [48, 0, 16, 16, -8, -8, 16, 16],
    ])
  })

  it('leaves empty cells and unknown tilesets undrawn', () => {
    const calls = screenAt(32, 32, 1)
    const m = map('a', 0, 0, 2, 2)
    m.tilesets.push('gone')
    m.planes[0][0] = 0
    m.planes[0][1] = tileCode(1, 0, 0)
    setMaps(16, [{ name: 'ground', sheet }], [m])
    drawWorld(1)
    expect(calls.filter((c) => c[0] === 'image').length).toBe(2)
  })

  it('keep the camera inside the map of the actor it follows', () => {
    screenAt(100, 60, 1)
    setMaps(10, [], [map('a', 0, 0, 30, 20)])
    const hero = spawn(Dot, { x: 20, y: 20 })
    camera.follow(hero)
    expect([camera.x, camera.y]).toEqual([0, 0])
    hero.place(295, 195)
    update()
    expect([camera.x, camera.y]).toEqual([200, 140])
    hero.place(150, 100)
    update()
    expect([camera.x, camera.y]).toEqual([100, 70])
    expect(camera.map).toBe('a')
  })

  it('snap the camera to the next map, with no in-between', () => {
    const calls = screenAt(100, 60, 1)
    setMaps(10, [], [map('a', 0, 0, 30, 20), map('b', 30, 0, 30, 20)])
    const Walker = every(Dot, (d) => d.move(2, 0))
    const hero = spawn(Walker, { x: 299, y: 100 })
    camera.follow(hero)
    expect(camera.x).toBe(200)
    update()
    expect(camera.map).toBe('b')
    expect(camera.x).toBe(300)
    drawWorld(0.5)
    // The hero is drawn halfway (x 300), the camera where it is now, not halfway from the
    // last map: (300 - 300, 100 - 70).
    expect(calls.at(-1)!.slice(1, 3)).toEqual([0, 30])
  })

  it('follow from the start: the screen has its size once the game is loaded', () => {
    loadGame({ settings: { ...parseSettings(null), columns: 10, rows: 6, tileSize: 10 }, maps: [map('a', 0, 0, 30, 20)] })
    camera.follow(spawn(Dot, { x: 20, y: 20 }))
    expect([camera.x, camera.y]).toEqual([0, 0])
    camera.follow(spawn(Dot, { x: 150, y: 100 }))
    expect([camera.x, camera.y]).toEqual([100, 70])
  })

  it('tell the game where a map is, in game pixels', () => {
    setMaps(16, [], [map('a', -5, -5, 20, 12), map('b', 15, -5, 20, 12)])
    expect(mapRect('a')).toEqual({ name: 'a', x: -80, y: -80, width: 320, height: 192 })
    expect(mapAt(250, 0)?.name).toBe('b')
    expect(mapAt(-81, 0)).toBe(null)
    expect(() => mapRect('nowhere')).toThrow('No map named "nowhere"')
  })

  it('find the map under any point among many, as a search of every map would', () => {
    // Maps of every size across chunk edges, on both sides of 0, touching each other.
    const list: MapData[] = []
    let x = -70
    for (let i = 0; i < 40; i++) {
      const w = 3 + ((i * 7) % 41)
      list.push(map(`m${i}`, x, ((i * 13) % 50) - 25, w, 2 + ((i * 5) % 37)))
      x += w
    }
    setMaps(4, [], list)
    for (let k = 0; k < 2000; k++) {
      const px = ((k * 7919) % 3000) - 400
      const py = ((k * 104729) % 600) - 300
      const cx = Math.floor(px / 4)
      const cy = Math.floor(py / 4)
      const found = list.find((m) => cx >= m.x && cy >= m.y && cx < m.x + m.width && cy < m.y + m.height)
      expect(mapAt(px, py)?.name ?? null).toBe(found?.name ?? null)
    }
  })

  it('let the camera look where a function says, read after every script, inside its actor\'s map', () => {
    screenAt(100, 60, 1)
    setMaps(10, [], [map('a', 0, 0, 30, 20), map('b', 30, 0, 30, 20)])
    const Walker = every(Dot, (d) => d.move(10, 0))
    const hero = spawn(Walker, { x: 100, y: 100 })
    // Looking 20 pixels ahead: the point is where the hero ended up this update, plus 20.
    camera.follow(hero, () => ({ x: hero.x + 20, y: hero.y }))
    expect([camera.x, camera.y]).toEqual([70, 70])
    update()
    expect([camera.x, camera.y]).toEqual([80, 70])
    // Looking past the edge of the room: the camera stays in the hero's map.
    hero.place(280, 100)
    update()
    expect([camera.x, camera.map]).toEqual([200, 'a'])
    // It only reads, and gives a point.
    const meddling = () => {
      hero.place(0, 0)
      return { x: 0, y: 0 }
    }
    expect(() => camera.follow(hero, meddling)).toThrow('in the look of camera.follow(actor, look): it only says where to look')
    expect(() => camera.follow(hero, () => ({ x: NaN, y: 0 }))).toThrow('look gives where to look')
    camera.follow(null)
    expect(camera.aim).toBe(null)
  })

  it('move the picture by the camera offset after the map edges, even in a map of one screen', () => {
    const calls = screenAt(100, 60, 1)
    setMaps(10, [], [map('a', 0, 0, 10, 6)])
    camera.follow(spawn(Dot, { x: 50, y: 30 }))
    camera.offset = { x: 3, y: -2 }
    update()
    // Where it looks is still the map's corner; the picture of the world moves, the UI does not.
    expect([camera.x, camera.y]).toEqual([0, 0])
    drawWorld(0.5, () => screen.rect(10, 10, 1, 1, '#3a3'), () => screen.rect(10, 10, 1, 1, '#fff'))
    // The ground, the dot (its own rect at 50, 30), then the UI.
    expect(calls.map((c) => c.slice(1, 3))).toEqual([[7, 12], [47, 32], [10, 10]])
    camera.offset = { x: Infinity, y: 0 }
    expect(() => update()).toThrow('camera.offset is { x, y } in pixels')
  })

  it('let the camera follow freely between maps', () => {
    screenAt(100, 60, 1)
    setMaps(10, [], [map('a', 0, 0, 30, 20)])
    const hero = spawn(Dot, { x: 1000, y: 1000 })
    camera.follow(hero)
    expect([camera.x, camera.y]).toEqual([950, 970])
    expect(camera.map).toBe(null)
  })
})

describe('runner', () => {
  it('picks the largest whole scale that fits, at least 1', () => {
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement
    const r = runner(canvas, () => {}, { width: 384, height: 216 })
    r.fit(3024, 1800)
    expect([r.scale, canvas.width, canvas.height]).toEqual([7, 2688, 1512])
    r.fit(1920, 1080)
    expect([r.scale, canvas.width, canvas.height]).toEqual([5, 1920, 1080])
    r.fit(100, 100)
    expect([r.scale, canvas.width, canvas.height]).toEqual([1, 384, 216])
  })

  it('steps a given number of updates with buttons held, the same way every time', async () => {
    const run = async () => {
      loadGame()
      const Walker = every(Actor, (w) => w.move(input.x * 1.25, input.y))
      const w = spawn(Walker, { x: 10, y: 10 })
      const r = runner(fakeCanvas(100, 100).canvas, (err) => { throw err }, { width: 100, height: 100 })
      await r.start()
      await r.step(60, ['right'])
      await r.step(10, ['down', 'left'])
      expect(r.paused).toBe(true)
      r.stop()
      return [w.x, w.y]
    }
    expect(await run()).toEqual([10 + 75 - 12.5, 20])
    expect(await run()).toEqual(await run())
  })

  it('runs one loop, from when the game has loaded, hidden and shown again meanwhile', async () => {
    const frames: ((time: number) => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (fn: (time: number) => void) => frames.push(fn))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    let loaded = () => {}
    const r = new Runner(fakeCanvas(100, 100).canvas, (err) => { throw err }, () => new Promise<void>((go) => (loaded = go)), 1, { width: 100, height: 100 })
    const starting = r.start()
    r.pause()
    r.resume()
    expect(frames.length).toBe(0)
    loaded()
    await starting
    expect(frames.length).toBe(1)
    r.stop()
    vi.unstubAllGlobals()
  })
})

describe('sounds', () => {
  const drawn = () => {
    const s = emptySound()
    s.instruments = [{ instrument: 'soft', pitch: [12] }]
    return s
  }

  it('are found by name, with the names there are when one is missing', () => {
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'coin', sound: drawn() }])
    expect(sound('jump').name).toBe('jump')
    expect(() => sound('jmup')).toThrow('No sound named "jmup" in sounds/ (there are: jump, coin).')
  })

  it('makes a loop from the samples its drawing plays, here or in the worker', () => {
    setSounds([{ name: 'jump', sound: drawn() }], sample)
    const here = vi.spyOn(sound('jump'), 'loopReady').mockImplementation(() => {})
    sound('jump').hearLoop(1, 0)
    expect(here.mock.calls[0][0]!.data.length).toBeGreaterThan(0)
    const sent: { job: number; samples: ReadonlyMap<string, unknown> }[] = []
    vi.stubGlobal('Worker', class {
      postMessage(m: (typeof sent)[number]) {
        sent.push(m)
      }
    })
    try {
      sound('jump').hearLoop(1, 0)
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
    expect([...sent[0].samples.keys()]).toEqual(['soft'])
  })

  it('are made when the game starts, not when it loads (the World page runs the code too)', async () => {
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'empty', sound: emptySound() }], sample)
    expect(sound('jump').takes.length).toBe(0)
    const r = runner(fakeCanvas(100, 100).canvas, (err) => { throw err })
    await r.start()
    expect(sound('jump').takes.length).toBe(1)
    expect(sound('empty').takes.length).toBe(0)
    r.stop()
  })

  it('are made again at the next game only when their drawing changed', () => {
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'coin', sound: drawn() }])
    const [jump, coin] = [sound('jump'), sound('coin')]
    const louder = drawn()
    louder.instruments[0].pitch[1] = 20
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'coin', sound: louder }])
    expect(sound('jump')).toBe(jump)
    expect(sound('coin')).not.toBe(coin)
  })

  it('are listed, not heard, while a script steps the game', async () => {
    loadGame({ sprites: [data] })
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'empty', sound: emptySound() }])
    const Jumper = every(Actor, () => {
      if (input.pressed('south')) sound('jump').play()
      sound('empty').play()
    })
    spawn(Jumper)
    const r = runner(fakeCanvas(100, 100).canvas, (err) => { throw err }, { width: 100, height: 100 })
    await r.start()
    heardSounds()
    await r.step(1, ['south'])
    await r.step(1, ['south'])
    expect(heardSounds()).toEqual(['jump', 'empty', 'empty'])
    expect(heardSounds()).toEqual([])
    r.stop()
  })
})

describe('runner pacing', () => {
  /** Runs a game on a simulated display; returns how many updates ran on each frame. */
  async function simulate(hz: number, frames: number, jitterMs: number, size?: { width: number; height: number }, canvas?: HTMLCanvasElement) {
    let updates = 0
    spawn(every(Actor, () => updates++))
    canvas ??= fakeCanvas(10, 10).canvas
    const r = runner(canvas, (err) => { throw err }, size)
    r.fit(canvas.width * 100, canvas.height * 100)
    await r.start()
    const inside = r as unknown as { loop: (t: number, generation: number) => void; generation: number }
    let seed = 1
    const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1
    const start = (r as unknown as { last: number }).last
    const perFrame: number[] = []
    // Updates take no time: a busy computer would make some late, and the runner drop them.
    const now = vi.spyOn(performance, 'now').mockReturnValue(start)
    try {
      for (let i = 1; i <= frames; i++) {
        const before = updates
        await inside.loop(start + (i * 1000) / hz + random() * jitterMs, inside.generation)
        perFrame.push(updates - before)
      }
    } finally {
      now.mockRestore()
    }
    r.stop()
    return perFrame
  }

  it('keeps a steady beat at 120 Hz despite jittery frame times', async () => {
    const beat = (await simulate(120, 600, 1)).slice(20).join('')
    expect(beat).toMatch(/^(01)+0?$|^(10)+1?$/)
  })

  it('keeps a steady beat at 180 Hz', async () => {
    const beat = (await simulate(180, 900, 1)).slice(20).join('')
    expect(beat.replace(/^0*1/, '')).toMatch(/^(001)*0{0,2}$/)
  })

  it('does not take a 58.5 Hz display for a 60 Hz one', async () => {
    // Counted as 60 Hz, it would run 60 updates per second of 58.5 frames: 2.5% fast.
    const total = (await simulate(58.5, 585, 0.2)).reduce((a, b) => a + b, 0)
    expect(Math.abs(total - 600)).toBeLessThanOrEqual(1)
  })

  it('runs two updates per frame on a 30 Hz display', async () => {
    const perFrame = await simulate(30, 60, 0)
    expect(perFrame.slice(1).every((n) => n === 2)).toBe(true)
  })

  it('slows the game down when its updates take longer than a frame, rather than stutter', async () => {
    // Each update takes 25 ms: more than the 16.7 ms between two.
    let clock = 1000
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    try {
      let updates = 0
      spawn(every(Actor, () => {
        updates++
        clock += 25
      }))
      const r = runner(fakeCanvas(10, 10).canvas, (err) => { throw err })
      await r.start()
      const inside = r as unknown as { loop: (t: number, generation: number) => void; generation: number }
      const perFrame: number[] = []
      // The first frame comes 17 ms after the start, then each one 1 ms after the frame's updates.
      clock += 17
      for (let i = 0; i < 120; i++) {
        clock += 1
        const before = updates
        await inside.loop(clock, inside.generation)
        perFrame.push(updates - before)
      }
      r.stop()
      // One update on every frame (26 ms each: the game at 64% of its speed). Catching up
      // would end with five per frame, 126 ms each.
      expect(new Set(perFrame)).toEqual(new Set([1]))
    } finally {
      now.mockRestore()
    }
  })

  /** Display pixels a moving actor goes on each frame, at ×100. */
  async function steps(hz: number, jitterMs: number) {
    loadGame({ sprites: [data] })
    // Wide enough that it never leaves the screen.
    const fake = fakeCanvas(1000, 10)
    class Mover extends every(Actor, (m) => m.move(1.5, 0)) {
      draw() {
        screen.rect(0, 0, 1, 1, '#fff')
      }
    }
    spawn(Mover)
    await simulate(hz, 300, jitterMs, { width: 1000, height: 10 }, fake.canvas)
    const xs = fake.calls.map((c) => c[1] as number)
    return { xs, steps: xs.slice(30).map((v, i) => v - xs[29 + i]) }
  }

  it('moves actors evenly on every displayed frame at 144 Hz', async () => {
    // 1.5 pixels × 60 updates / 144 frames = 62.5 display pixels per frame at ×100.
    // Without interpolation, steps would be 0 or 150.
    expect(new Set((await steps(144, 0)).steps)).toEqual(new Set([62, 63]))
    // Jittery timestamps shift each frame a little (no steady beat to lock on at 144 Hz):
    // within ±0.1 game pixel here, under half a display pixel at ×5.
    const jittery = (await steps(144, 0.5)).steps
    expect(Math.min(...jittery)).toBeGreaterThan(62.5 - 15)
    expect(Math.max(...jittery)).toBeLessThan(62.5 + 15)
  })

  it('shows the last update as it is on a 60 Hz display, without a frame of delay', async () => {
    loadGame({ sprites: [data] })
    let x = 0
    class Mover extends every(Actor, (m) => {
      m.move(1.5, 0)
      x = m.x
    }) {
      draw() {
        screen.rect(0, 0, 1, 1, '#fff')
      }
    }
    spawn(Mover)
    const fake = fakeCanvas(1000, 10)
    await simulate(60, 120, 0.5, { width: 1000, height: 10 }, fake.canvas)
    const last = fake.calls[fake.calls.length - 1][1] as number
    expect(last).toBe(Math.round(x * 100))
  })

  it('still runs 60 updates per second at other rates', async () => {
    const total = (await simulate(144, 144 * 5, 1)).reduce((a, b) => a + b, 0)
    expect(Math.abs(total - 300)).toBeLessThanOrEqual(1)
  })
})

/**
 * A font of 6 × 6 cells: "a" is inked on columns 0 to 2 of its cell (the next character
 * starts 4 pixels after it), "b" on 1 to 4 (5 after), "?" on 0 to 2; a space is 3 wide.
 */
function testFontData(name = 'test'): FontData {
  const inked: Record<string, [number, number]> = { a: [0, 2], b: [1, 4], '?': [0, 2] }
  const cells = [...FONT_CHARACTERS]
  return {
    name,
    width: 6 * FONT_COLUMNS,
    height: 6 * FONT_ROWS,
    sheet: {} as CanvasImageSource,
    ink: (x, y) => {
      const [from, to] = inked[cells[Math.floor(y / 6) * FONT_COLUMNS + Math.floor(x / 6)]] ?? [1, 0]
      return x % 6 >= from && x % 6 <= to
    },
  }
}

function testFont() {
  setFonts([testFontData()])
}

describe('text', () => {
  beforeEach(testFont)

  it('measures and wraps between words', () => {
    const f = new Font(testFontData('t'))
    expect(f.lineWidth('ab')).toBe(4 + 5)
    expect(f.lines('ab ab ab', 21)).toEqual(['ab ab', 'ab'])
    expect(f.lines('a\nb')).toEqual(['a', 'b'])
    // A paragraph's first spaces are kept (a menu lined up under "> "); those of a wrap are not.
    expect(f.lines('  ab\n> ab')).toEqual(['  ab', '> ab'])
    expect(f.measure('  ab').width).toBe(f.lineWidth('  ab'))
    expect(f.lines('ab ab  ab', 21)).toEqual(['ab ab', 'ab'])
    expect(f.measure('ab ab ab', 21)).toEqual({ width: 21, height: 12 })
  })

  it('stamps each character on whole pixels, from its cell', () => {
    const calls = screenAt(100, 100, 2)
    drawWorld(1, () => screen.text('ab a\nzb', 10, 20, '#fff'))
    // Cells: "a" column 1 of row 4, "b" column 2, "?" column 15 of row 1, each stamped from
    // its first column of ink. An unknown character draws "?".
    // "a" at 10, "b" at 10 + 4, a space (not drawn) at 19, "a" at 19 + 3, at ×2.
    expect(calls.map((c) => c.slice(1))).toEqual([
      [6, 24, 3, 6, 20, 40, 6, 12],
      [13, 24, 4, 6, 28, 40, 8, 12],
      [6, 24, 3, 6, 44, 40, 6, 12],
      [90, 6, 3, 6, 20, 52, 6, 12],
      [13, 24, 4, 6, 28, 52, 8, 12],
    ])
    expect(writtenText().map((t) => t.text)).toEqual(['ab a\nzb'])
  })

  it('stands on its capitals: the rows above them are drawn above y, and measure leaves them and the descenders out', () => {
    // Capitals on rows 2 to 4 of 6-row cells, a "g" down to row 5, an "É" up from row 0.
    const cells = [...FONT_CHARACTERS]
    const rows: Record<string, [number, number]> = { A: [2, 4], Z: [2, 4], g: [3, 5], É: [0, 4] }
    const data: FontData = {
      ...testFontData('caps'),
      ink: (x, y) => {
        const r = rows[cells[Math.floor(y / 6) * FONT_COLUMNS + Math.floor(x / 6)]]
        return !!r && x % 6 < 3 && y % 6 >= r[0] && y % 6 <= r[1]
      },
    }
    const f = new Font(data)
    expect(f.measure('Ag')).toEqual({ width: 8, height: 3 })
    expect(f.measure('A\nA')).toEqual({ width: 4, height: 6 + 3 })
    setFonts([data])
    const calls = screenAt(100, 100, 1)
    drawWorld(1, () => screen.text('A', 10, 20, '#fff'))
    // The cell's top is 2 rows above y: the capital's ink lands on y.
    expect(calls.map((c) => c.slice(5, 7))).toEqual([[10, 18]])
    expect(new Font(testFontData('t')).measure('a').height).toBe(6)
  })

  it('keeps its sheet tinted, on a 2D canvas, in the colors used last only: a fading text holds no sheet per frame', () => {
    const f = new Font(testFontData('t'))
    const g = f.glyph('a')!
    const first = tinted(f.sheet, '#fff', g.x, g.y, g.width, f.cellHeight)
    for (let i = 0; i < 100; i++) tinted(f.sheet, `rgba(255, 255, 255, ${i / 100})`, g.x, g.y, g.width, f.cellHeight)
    expect(tintsOf(f.sheet).length).toBe(MAX_TINTS)
    expect(tintsOf(f.sheet)).not.toContain('#fff')
    // A canvas let go is used again, for another color.
    expect(tinted(f.sheet, '#000', g.x, g.y, g.width, f.cellHeight)).toBeDefined()
    expect(tintsOf(f.sheet).length).toBe(MAX_TINTS)
    expect(first).toBeDefined()
  })

  it('needs a font in the game folder', () => {
    setFonts([])
    screenAt(10, 10, 1)
    expect(() => drawWorld(1, () => screen.text('a', 0, 0, '#fff'))).toThrow('No font in fonts/')
  })
})

describe('find', () => {
  it('gives the first actor of a class, its subclasses included, or null', () => {
    class Hero extends Actor {}
    class Knight extends Hero {}
    expect(find(Hero)).toBe(null)
    const k = spawn(Knight)
    spawn(Hero)
    expect(find(Hero)).toBe(k)
    k.remove()
    expect(find(Hero)).not.toBe(k)
    update()
    expect(find(Knight)).toBe(null)
  })

  it('finds the first in creation order among a class and those extending it, as they come', () => {
    class Hero extends Actor {}
    class Knight extends Hero {}
    class Mage extends Hero {}
    const h = spawn(Hero)
    expect(find(Hero)).toBe(h)
    // A class new to the world after a find: found too.
    const m = spawn(Mage)
    spawn(Knight)
    expect(find(Mage)).toBe(m)
    h.remove()
    update()
    expect(find(Hero)).toBe(m)
    expect(find(Actor)).toBe(m)
  })
})

describe('turned tiles', () => {
  it('come back after four quarter turns, or two mirrors', () => {
    for (let t = 0; t < 8; t++) {
      expect(turnRight(turnRight(turnRight(turnRight(t))))).toBe(t)
      expect(turnMirrored(turnMirrored(t))).toBe(t)
      expect(turnMirrored(turnMirrored(t, true), true)).toBe(t)
      // Mirrored both ways is half a turn.
      expect(turnMirrored(turnMirrored(t), true)).toBe(turnRight(turnRight(t)))
    }
  })

  it('move a rectangle inside the tile as the tile turns', () => {
    const r = { x: 0, y: 12, width: 16, height: 4 }
    expect(turnedRect(r, 1, 16)).toEqual({ x: 0, y: 0, width: 4, height: 16 })
    expect(turnedRect(r, 2, 16)).toEqual({ x: 0, y: 0, width: 16, height: 4 })
    const post = { x: 2, y: 0, width: 3, height: 16 }
    expect(turnedRect(post, 4, 16)).toEqual({ x: 11, y: 0, width: 3, height: 16 })
    expect(turnedRect(post, 5, 16)).toEqual({ x: 0, y: 11, width: 16, height: 3 })
  })
})

describe('walls', () => {
  const sheet = {} as CanvasImageSource
  /** '#' a solid tile, 'v' a tile solid on its bottom half, '.' a tile that is not solid. */
  const solid = [
    { column: 0, row: 0, tag: 0, x: 0, y: 0, width: 16, height: 16 },
    { column: 1, row: 0, tag: 0, x: 0, y: 8, width: 16, height: 8 },
  ]
  function walls(rows: string[], x = 0, y = 0, name = 'a'): MapData {
    const cells = Uint32Array.from(rows.join('').split(''), (c) => tileCode(0, '#v.'.indexOf(c), 0))
    return { name, x, y, width: rows[0].length, height: rows.length, tilesets: ['ground'], planes: [cells], actors: [], sprites: [] }
  }
  const world = (...maps: MapData[]) => setMaps(16, [{ name: 'ground', sheet, boxes: solid }], maps)

  /** A 10 × 6 box: its feet, centered on x, its bottom on y (a box the code gives it). */
  class Walker extends Actor.with({ box: { x: -5, y: -6, width: 10, height: 6 } }) {}

  it('let actors through when the game has no maps, or when the actor has no box', () => {
    const w = spawn(Walker, { x: 8, y: 8 })
    expect(w.move(100, 0)).toBe(true)
    expect(w.x).toBe(108)
    world(walls(['.#.']))
    const ghost = spawn(Actor, { x: 8, y: 8 })
    expect(ghost.move(16, 0)).toBe(true)
    expect(ghost.x).toBe(24)
  })

  it('stop a box against a solid tile, and say so', () => {
    world(walls(['..#.']))
    const w = spawn(Walker, { x: 8, y: 12 })
    expect(w.move(4, 0)).toBe(true)
    expect(w.move(20, 0)).toBe(false)
    expect(w.x).toBe(27)
    // Stopped against it, it stays there, even by fractions.
    for (let i = 0; i < 10; i++) w.move(0.3, 0)
    expect(w.x).toBe(27)
  })

  it('slide along a wall: what is stopped on one axis, the other keeps', () => {
    world(walls(['..#.', '..#.', '....']))
    const w = spawn(Walker, { x: 20, y: 12 })
    expect(w.move(9, 3)).toBe(false)
    expect([w.x, w.y]).toEqual([27, 15])
  })

  it('collide with the solid part of a tile only', () => {
    world(walls(['....', '.v..', '....']))
    // Above the solid half: free.
    const above = spawn(Walker, { x: 4, y: 24 })
    expect(above.move(40, 0)).toBe(true)
    // In line with it: stopped at its left edge.
    const level = spawn(Walker, { x: 4, y: 30 })
    level.move(40, 0)
    expect(level.x).toBe(11)
    // Coming down onto it.
    const falling = spawn(Walker, { x: 24, y: 16 })
    falling.move(0, 20)
    expect(falling.y).toBe(24)
  })

  it('are everything outside the maps, but not between maps that touch', () => {
    world(walls(['....', '....']), walls(['....', '....'], 4, 0, 'b'))
    const w = spawn(Walker, { x: 20, y: 20 })
    w.move(-50, 0)
    expect(w.x).toBe(5)
    w.move(0, 50)
    expect(w.y).toBe(32)
    expect(w.move(100, 0)).toBe(true)
    expect(w.x).toBe(105)
    w.move(100, 0)
    expect(w.x).toBe(123)
  })

  it('turn with their tile: a bottom half turned a quarter is a left half', () => {
    const m = walls(['....', '.v..', '....'])
    m.planes[0][5] = tileCode(0, 1, 0, 1)
    world(m)
    // From the right, it stops at the middle of the cell (x 24), not its edge (x 32).
    const w = spawn(Walker, { x: 50, y: 30 })
    w.move(-40, 0)
    expect(w.x).toBe(29)
  })

  it('stop any speed, however thin the wall', () => {
    const thin = [{ column: 0, row: 0, tag: 0, x: 7, y: 0, width: 2, height: 16 }]
    setMaps(16, [{ name: 'ground', sheet, boxes: thin }], [walls(['.......', '...#...', '.......'])])
    const w = spawn(Walker, { x: 8, y: 28 })
    w.move(500, 0)
    expect(w.x).toBe(50)
  })

  it('let an actor placed inside a wall walk out of it', () => {
    world(walls(['....', '.#..', '....']))
    const w = spawn(Walker, { x: 24, y: 28 })
    expect(w.move(20, 0)).toBe(true)
    expect(w.x).toBe(44)
  })

  it('nudge an actor around a corner it only clips, at its own speed', () => {
    // A corridor one tile high, between walls, on the right.
    world(walls(['......', '...###', '......', '...###', '......']))
    // The corridor is y 32 to 48; feet from y 44 to 50 clip the wall below it by 2.
    const w = spawn(Walker, { x: 43, y: 50 })
    expect(w.move(1, 0)).toBe(false)
    expect(w.x).toBe(43)
    expect(w.y).toBe(49)
    w.move(1, 0)
    expect(w.y).toBe(48)
    expect(w.move(1, 0)).toBe(true)
    expect(w.x).toBe(44)
  })

  it('nudge across too, walking up into a doorway', () => {
    // A doorway one tile wide (x 16 to 32) in a wall from y 16 to 32.
    world(walls(['....', '#.##', '....']))
    // Feet from x 28 to 38 clip the wall right of the door by 6: past half of 10.
    const far = spawn(Walker, { x: 33, y: 38 })
    far.move(0, -10)
    expect([far.x, far.y]).toEqual([33, 38])
    // From x 25 to 35, by 3: nudged left as it walks.
    const w = spawn(Walker, { x: 30, y: 38 })
    expect(w.move(0, -2)).toBe(false)
    expect([w.x, w.y]).toEqual([28, 38])
    w.move(0, -2)
    expect([w.x, w.y]).toEqual([27, 38])
    expect(w.move(0, -2)).toBe(true)
    expect(w.y).toBe(36)
  })

  it('tell whether an actor could go straight somewhere: its box swept along the line', () => {
    // A wall from x 32 to 48, y 16 to 32, in a map 96 × 48.
    world(walls(['......', '..#...', '......']))
    const w = spawn(Walker, { x: 8, y: 30 })
    expect(w.canReach(88, 30)).toBe(false)
    // Below it, and along its top edge: touching is not entering.
    w.place(8, 44)
    expect(w.canReach(88, 44)).toBe(true)
    w.place(8, 16)
    expect(w.canReach(88, 16)).toBe(true)
    // Outside the maps is a wall.
    expect(w.canReach(120, 16)).toBe(false)
    // Asking moves nothing.
    expect([w.x, w.y]).toEqual([8, 16])
  })

  it('sweep the box: a line the feet clear can be closed to the body', () => {
    world(walls(['......', '..#...', '......']))
    // Passing under the wall's corner, rising: the feet clear it, the box's top does not.
    const w = spawn(Walker, { x: 20, y: 50 })
    expect(w.canReach(60, 30)).toBe(false)
    const feet = spawn(Actor, { x: 20, y: 50 })
    expect(feet.canReach(60, 30)).toBe(true)
  })

  it('look at the walls that never move, not at actors', () => {
    world(walls(['......', '......', '......']))
    class Rock extends Actor.with({ box: { x: -8, y: -8, width: 16, height: 8 } }) {}
    spawn(Rock, { x: 48, y: 30 })
    const w = spawn(Walker, { x: 8, y: 30 })
    expect(w.canReach(88, 30)).toBe(true)
    expect(w.move(80, 0)).toBe(false)
  })

  it('let an actor inside a wall see its way out of it', () => {
    world(walls(['......', '..#...', '......']))
    const w = spawn(Walker, { x: 40, y: 30 })
    expect(w.canReach(88, 30)).toBe(true)
    expect(w.canReach(40, 46)).toBe(true)
  })

  it('find a wall at the far end of a long line', () => {
    // 32 tiles wide: one wall, from x 448 to 464.
    const row = '.'.repeat(32)
    world(walls([row, row.slice(0, 28) + '#' + row.slice(29), row]))
    const w = spawn(Walker, { x: 8, y: 30 })
    expect(w.canReach(500, 30)).toBe(false)
    expect(w.canReach(442, 30)).toBe(true)
    expect(w.canReach(500, 44)).toBe(true)
    expect(() => w.canReach(NaN, 30)).toThrow('canReach(NaN, 30): a place is two numbers')
  })

  it('nudge as far going east as going north: half the largest side of the box', () => {
    world(walls(['......', '...###', '......', '...###', '......']))
    // Feet from y 47 to 53 are 5 pixels into the wall below: half of 10, though the box is
    // only 6 high.
    const w = spawn(Walker, { x: 43, y: 53 })
    expect(w.move(10, 0)).toBe(false)
    expect([w.x, w.y]).toEqual([43, 48])
    // From y 48 to 54, all of it in line with the wall: past half of 10, it stops dead.
    const level = spawn(Walker, { x: 43, y: 54 })
    expect(level.move(10, 0)).toBe(false)
    expect([level.x, level.y]).toEqual([43, 54])
  })
})

describe('boxes', () => {
  class Hero extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 4 } }) {}
  class Rock extends Actor.with({ box: { x: -8, y: -8, width: 16, height: 8 } }) {}
  class Coin extends Actor {}

  it('are offset from the feet as drawn', () => {
    setMaps(16, [], [{ name: 'a', x: 0, y: 0, width: 4, height: 4, tilesets: [], planes: [new Uint32Array(16)], actors: [], sprites: [] }])
    // The box from x - 4 to x + 4: stopped 4 pixels before the right edge of the map.
    const h = spawn(Hero, { x: 32, y: 32 })
    expect(h.move(100, 0)).toBe(false)
    expect(h.x).toBe(60)
  })

  it('stop actors against each other, and slide along them', () => {
    // The rock from x 92 to 108, y 92 to 100.
    spawn(Rock, { x: 100, y: 100 })
    const h = spawn(Hero, { x: 80, y: 99 })
    expect(h.move(20, 0)).toBe(false)
    expect(h.x).toBe(88)
    // Diagonally: x stops, y goes on.
    expect(h.move(5, 3)).toBe(false)
    expect([h.x, h.y]).toEqual([88, 102])
  })

  it('let actors without a box through, and through them', () => {
    const coin = spawn(Coin, { x: 90, y: 99 })
    const h = spawn(Hero, { x: 80, y: 99 })
    expect(h.move(20, 0)).toBe(true)
    expect(coin.move(30, 0)).toBe(true)
  })

  it('ignore removed actors, and let overlapping actors part', () => {
    const rock = spawn(Rock, { x: 100, y: 100 })
    const h = spawn(Hero, { x: 100, y: 100 })
    expect(h.move(0, 20)).toBe(true)
    rock.remove()
    const h2 = spawn(Hero, { x: 80, y: 100 })
    expect(h2.move(40, 0)).toBe(true)
  })

  it('belong to each actor: changing one changes no other', () => {
    const a = spawn(Hero)
    const b = spawn(Hero)
    a.box = { ...a.box!, height: 2 }
    expect(b.box!.height).toBe(4)
  })

  it('are changed by setting a new one: a box is frozen, so walls always know where it is', () => {
    const a = spawn(Hero)
    expect(() => {
      ;(a.box as { height: number }).height = 2
    }).toThrow(TypeError)
    // A crouching hero is lower: the rock above no longer stops it.
    spawn(Rock, { x: 100, y: 100 })
    const h = spawn(Hero, { x: 80, y: 100 })
    expect(h.move(20, 0)).toBe(false)
    h.box = { x: -4, y: 0, width: 8, height: 2 }
    expect(h.move(20, 0)).toBe(true)
  })
})

describe('actorsIn', () => {
  class Hero extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 4 } }) {}
  class Cat extends Actor.with({ box: { x: -4, y: -2, width: 8, height: 3 } }) {}
  class Sign extends Actor {}

  it('finds the actors whose box overlaps the area, and the ones without a box by their feet', () => {
    const cat = spawn(Cat, { x: 100, y: 100 })
    const sign = spawn(Sign, { x: 120, y: 100 })
    spawn(Hero, { x: 300, y: 100 })
    expect(actorsIn({ x: 90, y: 95, width: 40, height: 10 })).toEqual([cat, sign])
    // Edges that only touch do not count: the cat's box ends at x 104.
    expect(actorsIn({ x: 104, y: 95, width: 10, height: 10 })).toEqual([])
    expect(actorsIn({ x: 103, y: 95, width: 10, height: 10 })).toEqual([cat])
  })

  it('keeps only a class when given one, and comes in creation order wherever they are', () => {
    const far = spawn(Cat, { x: 1000, y: 1000 })
    const near = spawn(Cat, { x: 10, y: 10 })
    spawn(Hero, { x: 500, y: 500 })
    // An area over many cells of the grid.
    expect(actorsIn({ x: -2000, y: -2000, width: 4000, height: 4000 }, Cat)).toEqual([far, near])
  })

  it('follows actors however they move: move, place, or setting x and y', () => {
    const cat = spawn(Cat, { x: 0, y: 0 })
    const here = { x: 500, y: 500, width: 10, height: 10 }
    cat.move(505, 505)
    expect(actorsIn(here)).toEqual([cat])
    cat.place(-300, 40)
    expect(actorsIn(here)).toEqual([])
    cat.x = 505
    cat.y = 505
    expect(actorsIn(here)).toEqual([cat])
  })

  it('leaves out removed actors, and actors that are not in the world', () => {
    const cat = spawn(Cat, { x: 0, y: 0 })
    inPhase('picture', () => pictureActor(Cat))
    cat.remove()
    expect(actorsIn({ x: -10, y: -10, width: 20, height: 20 })).toEqual([])
  })

  it('stops movers against actors far from where the world starts, on any side of a cell', () => {
    // A wall of rocks across cell edges (cells are 32 pixels).
    for (let y = -64; y <= 64; y += 8) spawn(Cat, { x: 1028, y })
    const h = spawn(Hero, { x: 1000, y: 63 })
    expect(h.move(100, 0)).toBe(false)
    expect(h.x).toBe(1020)
  })
})

describe('in the editor', () => {
  class Trap extends Actor.with({ range: number(10) }) {
    ready = false
    create() { this.ready = true }
    draw() { screen.rect(0, 0, 99, 99, '#ff0000') }
    preview() { screen.rect(-2, -5, 4, 5, '#00ff00') }
    gizmos() { screen.rect(-this.range, -this.range / 2, this.range * 2, this.range, '#0000ff40') }
  }
  class Plain extends Actor {
    draw() { screen.rect(0, 0, 99, 99, '#ff0000') }
  }
  const built = (Type: typeof Actor, values = {}) => pictureActor(Type, values)

  it('an actor draws its preview(), and never its draw() by itself', () => {
    const calls: unknown[][] = []
    const { canvas } = makeCanvas(256, 256, calls)
    inPhase('picture', () => drawPreviewOn(built(Trap), canvas, 128, 192))
    expect(calls).toEqual([['rect', 126, 187, 4, 5]])
    calls.length = 0
    inPhase('picture', () => drawPreviewOn(built(Plain), canvas, 128, 192))
    expect(calls).toEqual([])
  })

  it('an actor draws its gizmos() with its own values, at the zoom of the maps', () => {
    const g = inPhase('picture', () => gizmosOf(built(Trap, { range: 300 })))
    expect(g.reach).toBe(300)
    const calls: unknown[][] = []
    paintCallsOn(g.calls, makeCanvas(400, 200, calls).canvas, 50, 20, 1.5)
    expect(calls).toEqual([['rect', -400, -205, 900, 450]])
    // Out of the canvas: nothing is painted.
    calls.length = 0
    paintCallsOn(g.calls, makeCanvas(400, 200, calls).canvas, 50, 900, 1.5)
    expect(calls).toEqual([])
    expect(inPhase('picture', () => gizmosOf(built(Plain)))).toEqual({ calls: [], reach: 0 })
  })

  it('neither runs in the game, nor changes it', () => {
    class Bad extends Actor {
      preview() { this.move(1, 0) }
      gizmos() { throw new Error('in the game') }
    }
    registerActors({ bad: Bad })
    const calls: unknown[][] = []
    attachScreen(canvasPainter(makeCanvas(320, 176, calls).canvas))
    spawn(Bad, { x: 5, y: 9 })
    drawWorld(1)
    expect(() => inPhase('picture', () => drawPreviewOn(built(Bad), makeCanvas(9, 9).canvas, 0, 0))).toThrow('while the editor draws actors: preview() and gizmos() only draw')
  })
})

describe('positions', () => {
  it('are numbers: one that is none stops the game, saying which actor', () => {
    const dot = spawn(Dot, { x: 1, y: 1 })
    expect(() => (dot.x = NaN)).toThrow('Dot (spawned).x = NaN: a position is a number.')
    expect(() => dot.place(0, Infinity)).toThrow('Dot (spawned).y = Infinity')
    expect(() => dot.move(0 / 0, 1)).toThrow('Dot (spawned).move(NaN, 1)')
    expect(() => (dot.box = { x: 0, y: 0, width: -1, height: 2 })).toThrow('a box is')
    expect(() => spawn(Dot, { x: NaN })).toThrow('spawn(Dot): x is a number, not NaN.')
    expect([dot.x, dot.y, dot.box]).toEqual([1, 1, null])
  })
})

describe('placed sprites', () => {
  // A bookshelf: 8 × 8, standing on its bottom middle, its box its bottom half.
  const shelf = { ...data, name: 'shelf', durations: [100], origin: { x: 4, y: 8 }, boxes: [[{ tag: 0, x: 0, y: 4, width: 8, height: 4 }]] }
  const rug = { ...data, name: 'rug', durations: [100] }
  const room = (sprites: MapData['sprites'], actors: MapData['actors'] = []): MapData => ({
    name: 'room', x: 0, y: 0, width: 10, height: 10, tilesets: [], planes: [new Uint32Array(100)], actors, sprites,
  })
  class Walker extends Actor.with({ box: { x: -2, y: -2, width: 4, height: 2 } }) {
    draw() {
      screen.rect(0, 0, 1, 1, '#fff')
    }
  }

  it('stand where the map places them, drawn among the actors by y, behind one at the same y', () => {
    loadGame({ sprites: [shelf, rug], maps: [room([{ sprite: 'shelf', x: 40, y: 50 }, { sprite: 'rug', x: 20, y: 20 }])] })
    registerActors({ walker: Walker })
    const calls = screenAt(160, 160, 1)
    spawn(Walker, { x: 0, y: 30 })
    spawn(Walker, { x: 0, y: 50 })
    placeActors()
    drawWorld(1)
    expect(calls.map((c) => (c[0] === 'image' ? `${c[0]} ${c[5]},${c[6]}` : `${c[0]} ${c[2]}`))).toEqual([
      'image 20,20', // the rug, at y 20 (its origin its top left)
      'rect 30',
      'image 36,42', // the shelf, at y 50: its origin (4, 8) on (40, 50)
      'rect 50',
    ])
  })

  it('are no actors: the game does not find them', () => {
    loadGame({ sprites: [shelf], maps: [room([{ sprite: 'shelf', x: 40, y: 50 }])] })
    placeActors()
    expect(worldActors()).toEqual([])
    expect(actorsIn({ x: 0, y: 0, width: 160, height: 160 })).toEqual([])
  })

  it('stop the actors by the box drawn on them; without one, the actors walk through', () => {
    loadGame({ sprites: [shelf, rug], maps: [room([{ sprite: 'shelf', x: 40, y: 50 }, { sprite: 'rug', x: 60, y: 40 }])] })
    placeActors()
    // The shelf's box: x 36 to 44, y 46 to 50. The walker's: 2 pixels each side of its feet.
    const w = spawn(Walker, { x: 20, y: 49 })
    expect(w.move(30, 0)).toBe(false)
    expect(w.x).toBe(34)
    // The rug has no box.
    w.place(50, 30)
    expect(w.move(30, 0)).toBe(true)
  })

  it('turn around their origin as the map says, their box with them', () => {
    // A bench 16 × 8, standing on its bottom left pixel, its box its bottom half.
    const bench = { ...data, name: 'bench', frameWidth: 16, durations: [100], origin: { x: 0, y: 7 }, boxes: [[{ tag: 0, x: 0, y: 4, width: 16, height: 4 }]] }
    loadGame({ sprites: [bench], maps: [room([{ sprite: 'bench', x: 40, y: 50, turn: 1 }])] })
    expect(turnedAround({ x: 0, y: -7, width: 16, height: 8 }, 1)).toEqual({ x: 0, y: 0, width: 8, height: 16 })
    expect(turnedAround({ x: 0, y: -7, width: 16, height: 8 }, 4)).toEqual({ x: -15, y: -7, width: 16, height: 8 })
    placeActors()
    const calls = screenAt(160, 160, 1)
    drawWorld(1)
    // A quarter turn clockwise: it goes down from its origin, 8 wide and 16 high.
    expect(calls).toEqual([
      ['transform', 0, 1, -1, 0, 44, 58],
      ['image', 0, 0, 16, 8, -8, -4, 16, 8],
    ])
    // Its box turned: x 40 to 44, y 50 to 66.
    const w = spawn(Walker, { x: 30, y: 60 })
    expect(w.move(20, 0)).toBe(false)
    expect(w.x).toBe(38)
  })

  it('say which map places a sprite the game does not have', () => {
    loadGame({ sprites: [shelf], maps: [room([{ sprite: 'lamp', x: 40, y: 50 }])] })
    expect(() => placeActors()).toThrow('maps/room.json places the sprite "lamp", but there is no sprites/lamp.png.')
  })
})

describe('tags', () => {
  const sheet = {} as CanvasImageSource
  // A tileset of two tiles: a wall (tag 0, "solid") and water (tag 1).
  const tiles = [{ name: 'ground', sheet, boxes: [
    { column: 0, row: 0, tag: 0, x: 0, y: 0, width: 16, height: 16 },
    { column: 1, row: 0, tag: 1, x: 0, y: 0, width: 16, height: 16 },
  ] }]
  /** '#' a wall, '~' water, '.' nothing. */
  function lake(rows: string[]): MapData {
    const cells = Uint32Array.from(rows.join('').split(''), (c) => tileCode(0, '#~.'.indexOf(c), 0))
    return { name: 'lake', x: 0, y: 0, width: rows[0].length, height: rows.length, tilesets: ['ground'], planes: [cells], actors: [], sprites: [] }
  }
  const settings = { ...parseSettings(null), tags: ['solid', 'water', 'flying', 'ghost'], collide: [[0, 0], [0, 1], [2, 2]] as [number, number][] }
  // A header's tags are read when its class is made, as a game's are once it is loaded.
  loadGame({ settings })
  class Walker extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 4 } }) {}
  class Flyer extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 4, tag: 'flying' } }) {}

  beforeEach(() => loadGame({ settings, tilesets: tiles, maps: [lake(['........', '...~#...', '........'])] }))

  it('decide what blocks a move: water stops walkers, flyers cross it, and a wall too when the matrix says so', () => {
    const w = spawn(Walker, { x: 8, y: 28 })
    expect(w.move(100, 0)).toBe(false)
    expect(w.x).toBe(44)
    const f = spawn(Flyer, { x: 8, y: 40 })
    f.place(8, 28)
    expect(f.move(100, 0)).toBe(true)
    expect(f.x).toBe(108)
  })

  it('change with the box: the same rectangle as another tag', () => {
    const w = spawn(Walker, { x: 8, y: 28 })
    expect(w.box!.tag).toBe('solid')
    w.box = w.box!.as('flying')
    expect(w.move(100, 0)).toBe(true)
    w.box = w.box!.as('solid')
    w.place(8, 28)
    expect(w.move(100, 0)).toBe(false)
  })

  it('decide which actors block each other, whatever touching() says', () => {
    spawn(Walker, { x: 30, y: 8 })
    const ghost = spawn(Walker, { x: 30, y: 8 })
    ghost.box = { x: -4, y: -4, width: 8, height: 4, tag: 'ghost' }
    const w = spawn(Walker, { x: 10, y: 8 })
    expect(w.move(30, 0)).toBe(false)
    expect(w.x).toBe(22)
    // The ghost collides with nothing, and nothing with it: it goes through the rock and the walker.
    ghost.place(60, 8)
    expect(ghost.move(-50, 0)).toBe(true)
    // Overlapping is still touching: the matrix only says what blocks.
    ghost.place(w.x, w.y)
    expect(ghost.touching(Walker)).toEqual([w])
  })

  it('tell canReach which walls count', () => {
    const w = spawn(Walker, { x: 8, y: 28 })
    const f = spawn(Flyer, { x: 8, y: 28 })
    expect(w.canReach(100, 28)).toBe(false)
    expect(f.canReach(56, 28)).toBe(true)
  })

  it('are a hand-written box\'s first tag unless it names one, and fail loudly when the game has no such tag', () => {
    expect(spawn(Walker).box!.tag).toBe('solid')
    expect(() => (spawn(Walker).box = { x: 0, y: 0, width: 1, height: 1, tag: 'lava' })).toThrow('there is no tag "lava" (the tags: "solid", "water", "flying", "ghost")')
  })

  it('make placed sprites walls by their boxes\' tags', () => {
    const pond = { ...data, name: 'pond', durations: [100], origin: { x: 4, y: 8 }, boxes: [[{ tag: 1, x: 0, y: 0, width: 8, height: 8 }]] }
    loadGame({ settings, sprites: [pond], maps: [{ ...lake(['..........', '..........']), sprites: [{ sprite: 'pond', x: 40, y: 20 }] }] })
    placeActors()
    const w = spawn(Walker, { x: 10, y: 16 })
    expect(w.move(40, 0)).toBe(false)
    expect(w.x).toBe(32)
    const f = spawn(Flyer, { x: 10, y: 16 })
    expect(f.move(40, 0)).toBe(true)
  })
})

describe('areas', () => {
  const settings = { ...parseSettings(null), tags: ['solid', 'hurt', 'blade'] }
  beforeEach(() => loadGame({ settings, sprites: [data] }))

  /** Occupies what `each` gives it, every update, from a script; null: nothing. */
  class Body extends Actor {
    hurt: { x: number; y: number; width: number; height: number } | null = { x: -4, y: -4, width: 8, height: 8 }
    blade: { x: number; y: number; width: number; height: number } | null = null
    hits: Actor[] = []
    create() {
      this.start(this.live())
    }
    *live(): Script {
      for (;;) {
        this.occupy('hurt', this.hurt)
        this.occupy('blade', this.blade)
        this.hits = this.touching(Body, 'blade', 'hurt')
        yield wait()
      }
    }
  }

  it('are seen by every actor in the next update, whoever occupied first', () => {
    // The first one checks before the second occupies, and the second after the first: both see each other.
    const a = spawn(Body, { x: 0, y: 0 })
    const b = spawn(Body, { x: 6, y: 0 })
    a.blade = { x: 0, y: -2, width: 10, height: 4 }
    b.blade = { x: -10, y: -2, width: 10, height: 4 }
    update()
    expect([a.hits, b.hits]).toEqual([[], []])
    update()
    expect([a.hits, b.hits]).toEqual([[b], [a]])
  })

  it('live one update: an area occupied once is seen once, and one no longer occupied is gone', () => {
    const a = spawn(Body, { x: 0, y: 0 })
    const b = spawn(Body, { x: 6, y: 0 })
    a.blade = { x: 0, y: -2, width: 10, height: 4 }
    update()
    a.blade = null
    update()
    expect(a.hits).toEqual([b])
    update()
    expect(a.hits).toEqual([])
    // A slime flinching: no hurt box, no hit.
    a.blade = { x: 0, y: -2, width: 10, height: 4 }
    b.hurt = null
    update()
    update()
    expect(a.hits).toEqual([])
  })

  it('are where the actor was when it occupied them, never blocking anything', () => {
    const a = spawn(Body, { x: 0, y: 0 })
    a.hurt = { x: 0, y: 0, width: 100, height: 100 }
    update()
    // Read in the update after.
    update()
    class Walker extends Actor.with({ box: { x: 0, y: 0, width: 4, height: 4 } }) {}
    const w = spawn(Walker, { x: -10, y: 10 })
    expect(w.move(50, 0)).toBe(true)
    expect(actorsIn({ x: 90, y: 90, width: 5, height: 5 }, Body, 'hurt')).toEqual([a])
    expect(actorsIn({ x: 101, y: 90, width: 5, height: 5 }, Body, 'hurt')).toEqual([])
    expect(actorsIn({ x: 90, y: 90, width: 5, height: 5 }, Body)).toEqual([])
  })

  it('leave out removed actors, and the asker itself', () => {
    const a = spawn(Body, { x: 0, y: 0 })
    const b = spawn(Body, { x: 0, y: 0 })
    a.blade = { x: -4, y: -4, width: 8, height: 8 }
    update()
    update()
    expect(a.hits).toEqual([b])
    b.remove()
    update()
    expect(a.hits).toEqual([])
  })

  it('fail loudly: an unknown tag, a bad area, a single tag to touching, or occupying while drawing', () => {
    const a = spawn(Body)
    expect(() => a.occupy('lava', null)).toThrow('Body (spawned).occupy("lava", …): there is no tag "lava"')
    expect(() => a.occupy('hurt', { x: 0, y: 0, width: -1, height: 1 })).toThrow('an area is { x, y, width, height }')
    expect(() => a.touching(Body, 'blade', undefined as never)).toThrow('with tags, give two')
    expect(() => inPhase('draw', () => a.occupy('hurt', null))).toThrow('occupy() during draw')
  })
})
