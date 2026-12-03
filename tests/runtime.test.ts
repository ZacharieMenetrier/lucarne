import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeCanvas as makeCanvas } from './browser'
import { loadGame } from '../runtime/engine'
import { FONT_CHARACTERS, FONT_COLUMNS, FONT_ROWS, Font, setFonts, type FontData } from '../runtime/fonts'
import { game, parseSettings, screenSize, serializeSettings, settingsError, type GameConfig } from '../runtime/game'
import { input } from '../runtime/input'
import { map as mapRect, mapAt, setMaps, tileCode, turnMirrored, turnRight, turnedAround, turnedRect, type MapData } from '../runtime/maps'
import { Runner } from '../runtime/runner'
import { attachScreen, screen, setScreenSize, writtenText } from '../runtime/screen'
import { Sprite, setSprites, sprite } from '../runtime/sprites'
import { heardSounds, setSounds, sound } from '../runtime/sounds'
import { emptySound } from '../runtime/sfx'
import { time } from '../runtime/time'
import { press, wait, waitingScripts, wakeScripts } from '../runtime/scripts'
import type { Box } from '../runtime/collision'
import { place } from '../runtime/values'
import { Actor, actorClasses, actorsIn, actorVariables, camera, cameraMapName, drawWorld, find, placeActors, probe, registerActors, resetActorClasses, resetWorld, spawn, startUpdate, updateWorld, worldActors } from '../runtime/world'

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
  attachScreen(fake.canvas, scale)
  return fake.calls
}

function fakeCanvas(width: number, height: number) {
  const calls: unknown[][] = []
  return { ...makeCanvas(width, height, calls), calls }
}

/** A runner for a game of `size` game pixels. */
function runner(config: GameConfig, canvas: HTMLCanvasElement, onError: (err: unknown) => void, size = { width: 320, height: 176 }) {
  setScreenSize(size)
  return new Runner(config, canvas, onError)
}

beforeEach(() => loadGame({ sprites: [data] }))

/** One update without scripts, as the runner makes it (see `startUpdate`). */
function update() {
  startUpdate()
  return updateWorld()
}

describe('settings', () => {
  it('count the screen in tiles: 20 × 11 of 16 pixels unless set', () => {
    const s = parseSettings(null)
    expect(s).toEqual({ columns: 20, rows: 11, tileSize: 16 })
    expect(screenSize(s)).toEqual({ width: 320, height: 176 })
    expect(parseSettings(serializeSettings({ columns: 24, rows: 13, tileSize: 8 }))).toEqual({ columns: 24, rows: 13, tileSize: 8 })
  })

  it('keep wrong values to their default, and the screen within 4096 pixels', () => {
    expect(parseSettings('{ "columns": 2.5, "rows": "9", "tileSize": 3 }')).toEqual({ columns: 20, rows: 11, tileSize: 16 })
    expect(parseSettings('{ "columns": 256, "rows": 256, "tileSize": 64 }')).toEqual({ columns: 64, rows: 64, tileSize: 64 })
    expect(settingsError({ columns: 20, rows: 11, tileSize: 16 })).toBe(null)
    expect(settingsError({ columns: 0, rows: 11, tileSize: 16 })).toMatch(/^Columns/)
    expect(settingsError({ columns: 100, rows: 11, tileSize: 64 })).toMatch(/6400 × 704/)
  })
})

describe('sprites', () => {
  it('picks the frame for a time, looping', () => {
    const s = new Sprite(data)
    expect(s.duration).toBe(250)
    expect([0, 99, 100, 149, 150, 249, 250, 350].map((t) => s.frameAt(t))).toEqual([0, 0, 1, 1, 2, 2, 0, 1])
    expect(s.frameAt(-1)).toBe(2)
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
      screen.sprite(s, 11.5, 10, { frame: 0 })
      screen.sprite(s, 11.5, 10, { frame: 0, flipX: true })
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

/** An actor that records its updates and draws a 1×1 rectangle where it is. */
class Dot extends Actor {
  updates = 0
  log: string[] = []
  name = 'dot'

  update() {
    this.updates++
    this.log.push(this.name)
  }
  draw() {
    screen.rect(0, 0, 1, 1, this.name)
  }
}

describe('actors', () => {
  it('update in the order they were created; one created meanwhile waits for the next update', () => {
    const log: string[] = []
    class Spawner extends Dot {
      update() {
        super.update()
        if (this.updates === 1) spawn(Dot, { x: 0, y: 0, log, name: 'child' })
      }
    }
    spawn(Dot, { x: 0, y: 0, log, name: 'a' })
    spawn(Spawner, { x: 0, y: 0, log, name: 'spawner' })
    spawn(Dot, { x: 0, y: 0, log, name: 'b' })
    update()
    expect(log).toEqual(['a', 'spawner', 'b'])
    update()
    expect(log.slice(3)).toEqual(['a', 'spawner', 'b', 'child'])
  })

  it('leave the world at the end of the update that removes them', () => {
    const log: string[] = []
    const a = spawn(Dot, { x: 0, y: 0, log, name: 'a' })
    class Remover extends Dot {
      update() {
        super.update()
        a.remove()
      }
    }
    spawn(Remover, { x: 0, y: 0, log, name: 'remover' })
    update()
    expect(log).toEqual(['a', 'remover'])
    expect(worldActors().map((t) => (t as Dot).name)).toEqual(['remover'])
    expect(a.removed).toBe(true)
  })

  it('are drawn between their last two positions, around themselves', () => {
    const calls = screenAt(100, 100, 10)
    class Mover extends Dot {
      update() {
        this.move(4, 2)
      }
    }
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
    spawn(Dot, { x: 0, y: 50, log: [], name: 'low' })
    spawn(Dot, { x: 1, y: 10, log: [], name: 'high' })
    spawn(Dot, { x: 2, y: 50, log: [], name: 'low too' })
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
    class Walker extends Dot {
      update() {
        this.move(1.3, 0)
      }
    }
    const hero = spawn(Walker, { x: 30, y: 30 })
    camera.follow(hero)
    update()
    for (const alpha of [0, 0.3, 0.7, 1]) {
      drawWorld(alpha, () => screen.rect(0, 0, 1, 1, 'ground'))
    }
    const heroes = calls.filter((_, i) => i % 2 === 1)
    expect(new Set(heroes.map((c) => `${c[1]},${c[2]}`))).toEqual(new Set(['250,150']))
    // The ground moves under it: the camera goes from x = 30 - 50 to 31.3 - 50, at ×5.
    const grounds = calls.filter((_, i) => i % 2 === 0).map((c) => c[1])
    expect(grounds).toEqual([100, 98, 95, 94])
  })

  it('jumps with an actor it follows when the actor is placed', () => {
    const calls = screenAt(100, 60, 1)
    class Teleporter extends Dot {
      update() {
        this.place(500, 500)
      }
    }
    camera.follow(spawn(Teleporter, { x: 30, y: 30 }))
    update()
    // At once around (500, 500), not halfway from where it was (that would be off screen).
    drawWorld(0.5, () => screen.rect(500, 500, 1, 1, 'ground'))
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
})

describe('maps', () => {
  const sheet = { name: 'sheet' } as unknown as CanvasImageSource
  /** A map of w × h cells at cell (x, y), every cell the tile at (1, 2) of "ground". */
  const map = (name: string, x: number, y: number, w: number, h: number): MapData => ({
    name, x, y, width: w, height: h,
    tilesets: ['ground'],
    cells: new Uint32Array(w * h).fill(tileCode(0, 1, 2)),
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

  it('draws the tiles above the actors after them, and the others under', () => {
    const calls = screenAt(32, 16, 1)
    const m = map('a', 0, 0, 2, 1)
    m.cells[1] = tileCode(0, 3, 0)
    // What is drawn, in order: a tile by where it is in its tileset, the actor as 'dot'.
    const drawn = () => calls.flatMap((c) => (c[0] === 'image' ? [`${c[1]},${c[2]}`] : c[0] === 'rect' && c[1] === 8 ? ['dot'] : []))
    setMaps(16, [{ name: 'ground', sheet, above: [{ column: 3, row: 0 }] }], [m])
    spawn(Dot, { x: 8, y: 8 })
    drawWorld(1)
    expect(drawn()).toEqual(['16,32', 'dot', '48,0'])
    setMaps(16, [{ name: 'ground', sheet }], [m])
    calls.length = 0
    drawWorld(1)
    expect(drawn()).toEqual(['16,32', '48,0', 'dot'])
  })

  it('draws a turned tile turned in its own cell', () => {
    const calls = screenAt(32, 16, 1)
    const m = map('a', 0, 0, 2, 1)
    m.cells[1] = tileCode(0, 3, 0, 1)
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
    m.cells[0] = 0
    m.cells[1] = tileCode(1, 0, 0)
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
    expect(cameraMapName()).toBe('a')
  })

  it('snap the camera to the next map, with no in-between', () => {
    const calls = screenAt(100, 60, 1)
    setMaps(10, [], [map('a', 0, 0, 30, 20), map('b', 30, 0, 30, 20)])
    class Walker extends Dot {
      update() {
        this.move(2, 0)
      }
    }
    const hero = spawn(Walker, { x: 299, y: 100 })
    camera.follow(hero)
    expect(camera.x).toBe(200)
    update()
    expect(cameraMapName()).toBe('b')
    expect(camera.x).toBe(300)
    drawWorld(0.5)
    // The hero is drawn halfway (x 300), the camera where it is now, not halfway from the
    // last map: (300 - 300, 100 - 70).
    expect(calls.at(-1)!.slice(1, 3)).toEqual([0, 30])
  })

  it('follow from the top level of the game\'s code: the screen has its size from the start', () => {
    loadGame({ settings: { columns: 10, rows: 6, tileSize: 10 }, maps: [map('a', 0, 0, 30, 20)] })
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

  it('let the camera follow freely between maps', () => {
    screenAt(100, 60, 1)
    setMaps(10, [], [map('a', 0, 0, 30, 20)])
    const hero = spawn(Dot, { x: 1000, y: 1000 })
    camera.follow(hero)
    expect([camera.x, camera.y]).toEqual([950, 970])
    expect(cameraMapName()).toBe(null)
  })
})

describe('game.paused', () => {
  it('stops the actors and the world clock, not the UI clock', async () => {
    const log: string[] = []
    spawn(Dot, { x: 0, y: 0, log, name: 'world' })
    game.paused = true
    expect(update()).toBe(false)
    expect(log).toEqual([])
    game.paused = false
    expect(update()).toBe(true)
    expect(log).toEqual(['world'])

    loadGame()
    const r = runner({}, fakeCanvas(100, 100).canvas, (err) => { throw err }, { width: 100, height: 100 })
    r.start()
    await r.step(6)
    game.paused = true
    await r.step(6)
    game.paused = false
    await r.step(6)
    expect([time.ms, time.uiMs]).toEqual([200, 300])
    r.stop()
  })

  it('is false again when a game starts', () => {
    game.paused = true
    resetWorld()
    expect(game.paused).toBe(false)
  })
})

describe('runner', () => {
  it('picks the largest whole scale that fits, at least 1', () => {
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement
    const r = runner({}, canvas, () => {}, { width: 384, height: 216 })
    r.fit(3024, 1800)
    expect([r.scale, canvas.width, canvas.height]).toEqual([7, 2688, 1512])
    r.fit(1920, 1080)
    expect([r.scale, canvas.width, canvas.height]).toEqual([5, 1920, 1080])
    r.fit(100, 100)
    expect([r.scale, canvas.width, canvas.height]).toEqual([1, 384, 216])
  })

  it('steps a given number of updates with buttons held, the same way every time', async () => {
    const run = async () => {
      resetWorld()
      class Walker extends Actor {
        update() {
          this.move(input.x * 1.25, input.y)
        }
      }
      const w = spawn(Walker, { x: 10, y: 10 })
      const r = runner({}, fakeCanvas(100, 100).canvas, (err) => { throw err }, { width: 100, height: 100 })
      r.start()
      await r.step(60, ['right'])
      await r.step(10, ['down', 'left'])
      expect(r.paused).toBe(true)
      r.stop()
      return [w.x, w.y]
    }
    expect(await run()).toEqual([10 + 75 - 12.5, 20])
    expect(await run()).toEqual(await run())
  })
})

describe('sounds', () => {
  const drawn = () => {
    const s = emptySound()
    s.pitch[0] = 12
    return s
  }

  it('are found by name, with the names there are when one is missing', () => {
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'coin', sound: drawn() }])
    expect(sound('jump').name).toBe('jump')
    expect(() => sound('jmup')).toThrow('No sound named "jmup" in sounds/ (there are: jump, coin).')
  })

  it('are made when the game starts, not when it loads (the World page runs the code too)', () => {
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'empty', sound: emptySound() }])
    expect(sound('jump').takes.length).toBe(0)
    const r = runner({}, fakeCanvas(100, 100).canvas, (err) => { throw err })
    r.start()
    expect(sound('jump').takes.length).toBe(1)
    expect(sound('empty').takes.length).toBe(0)
    r.stop()
  })

  it('are made again at the next game only when their drawing changed', () => {
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'coin', sound: drawn() }])
    const [jump, coin] = [sound('jump'), sound('coin')]
    const louder = drawn()
    louder.pitch[1] = 20
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'coin', sound: louder }])
    expect(sound('jump')).toBe(jump)
    expect(sound('coin')).not.toBe(coin)
  })

  it('are listed, not heard, while a script steps the game', async () => {
    resetWorld()
    setSounds([{ name: 'jump', sound: drawn() }, { name: 'empty', sound: emptySound() }])
    class Jumper extends Actor {
      update() {
        if (input.pressed('action')) sound('jump').play()
        sound('empty').play()
      }
    }
    spawn(Jumper)
    const r = runner({}, fakeCanvas(100, 100).canvas, (err) => { throw err }, { width: 100, height: 100 })
    r.start()
    heardSounds()
    await r.step(1, ['action'])
    await r.step(1, ['action'])
    expect(heardSounds()).toEqual(['jump', 'empty', 'empty'])
    expect(heardSounds()).toEqual([])
    r.stop()
  })
})

describe('runner pacing', () => {
  /** Runs a game on a simulated display; returns how many updates ran on each frame. */
  async function simulate(hz: number, frames: number, jitterMs: number, size?: { width: number; height: number }, canvas?: HTMLCanvasElement) {
    let updates = 0
    class Counter extends Actor {
      update() {
        updates++
      }
    }
    spawn(Counter)
    canvas ??= fakeCanvas(10, 10).canvas
    const r = runner({}, canvas, (err) => { throw err }, size)
    r.fit(canvas.width * 100, canvas.height * 100)
    r.start()
    const inside = r as unknown as { loop: (t: number, generation: number) => Promise<void>; generation: number }
    let seed = 1
    const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1
    const start = (r as unknown as { last: number }).last
    const perFrame: number[] = []
    for (let i = 1; i <= frames; i++) {
      const before = updates
      await inside.loop(start + (i * 1000) / hz + random() * jitterMs, inside.generation)
      perFrame.push(updates - before)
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
      class Slow extends Actor {
        update() {
          updates++
          clock += 25
        }
      }
      spawn(Slow)
      const r = runner({}, fakeCanvas(10, 10).canvas, (err) => { throw err })
      r.start()
      const inside = r as unknown as { loop: (t: number, generation: number) => Promise<void>; generation: number }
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
    resetWorld()
    // Wide enough that it never leaves the screen.
    const fake = fakeCanvas(1000, 10)
    class Mover extends Actor {
      update() {
        this.move(1.5, 0)
      }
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
    resetWorld()
    let x = 0
    class Mover extends Actor {
      update() {
        this.move(1.5, 0)
        x = this.x
      }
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

  it('keeps its sheet tinted in the colors used last only: a fading text holds no sheet per frame', () => {
    const f = new Font(testFontData('t'))
    const tints = () => (f as unknown as { tints: Map<string, unknown> }).tints
    const first = f.tinted('#fff', f.glyph('a')!)
    for (let i = 0; i < 100; i++) f.tinted(`rgba(255, 255, 255, ${i / 100})`, f.glyph('a')!)
    expect(tints().size).toBe(16)
    expect(tints().has('#fff')).toBe(false)
    // A canvas let go is used again, for another color.
    expect(f.tinted('#000', f.glyph('a')!)).toBeDefined()
    expect(tints().size).toBe(16)
    expect(first).toBeDefined()
  })

  it('needs a font in the game folder', () => {
    setFonts([])
    screenAt(10, 10, 1)
    expect(() => drawWorld(1, () => screen.text('a', 0, 0, '#fff'))).toThrow('No font in fonts/')
  })
})

describe('scripts', () => {
  beforeEach(testFont)

  function play(ui?: () => void) {
    const r = runner({ ui }, fakeCanvas(200, 100).canvas, (err) => { throw err }, { width: 200, height: 100 })
    r.start()
    return r
  }

  it('wait a number of updates, at least one', async () => {
    const r = play()
    const log: number[] = []
    void (async () => {
      await wait(3)
      log.push(time.ticks)
      await wait(0)
      log.push(time.ticks)
      await wait()
      log.push(time.ticks)
    })()
    // A wait ends at the start of an update, before the actors (time.ticks counts after).
    await r.step(10)
    expect(log).toEqual([2, 3, 4])
    r.stop()
  })

  it('move an actor in the update they wake in: drawn on the way, as the actors move', async () => {
    const calls = screenAt(100, 60, 10)
    class Walker extends Dot {
      update() {
        this.move(1, 0)
      }
    }
    const npc = spawn(Dot, { x: 10, y: 10, name: 'npc' })
    spawn(Walker, { x: 10, y: 20, name: 'walker' })
    void (async () => {
      for (;;) {
        await wait()
        npc.move(1, 0)
      }
    })()
    for (let i = 0; i < 3; i++) {
      startUpdate()
      await wakeScripts()
      updateWorld()
    }
    calls.length = 0
    drawWorld(0.5)
    // Both went from 12 to 13 in the last update: halfway, both at 12.5 (×10).
    expect(calls.map((c) => c[1])).toEqual([125, 125])
  })

  it('place the actor the camera follows in the update they wake in: the camera jumps with it', async () => {
    const calls = screenAt(100, 60, 1)
    const hero = spawn(Dot, { x: 30, y: 30 })
    camera.follow(hero)
    update()
    void (async () => {
      await wait()
      hero.place(500, 500)
    })()
    startUpdate()
    await wakeScripts()
    updateWorld()
    calls.length = 0
    // At once around (500, 500), not halfway from where it was (that would be off screen).
    drawWorld(0.5, () => screen.rect(500, 500, 1, 1, 'ground'))
    expect(calls[0].slice(1, 3)).toEqual([50, 30])
  })

  it('stop a step at the update one of them throws in, which the step rejects with', async () => {
    // Node reports a promise nobody awaits as the browser does, in a task of its own.
    const listeners: ((e: { reason: unknown; preventDefault(): void }) => void)[] = []
    type Listen = (type: string, fn: (typeof listeners)[number]) => void
    const w = window as unknown as { addEventListener: Listen; removeEventListener: Listen }
    const { addEventListener, removeEventListener } = w
    w.addEventListener = (type, fn) => void (type === 'unhandledrejection' && listeners.push(fn))
    w.removeEventListener = (_, fn) => void (listeners.includes(fn) && listeners.splice(listeners.indexOf(fn), 1))
    const forward = (reason: unknown) => listeners.forEach((fn) => fn({ reason, preventDefault() {} }))
    const node = (globalThis as unknown as { process: { on(e: string, f: typeof forward): void; off(e: string, f: typeof forward): void } }).process
    node.on('unhandledRejection', forward)
    try {
      const failed: unknown[] = []
      const r = runner({}, fakeCanvas(200, 100).canvas, (err) => failed.push(err), { width: 200, height: 100 })
      r.start()
      let after = 0
      let thrown = false
      class Bomb extends Actor {
        update() {
          if (thrown) after++
        }
      }
      spawn(Bomb)
      // A value thrown that is no Error: only a game's code throws those (see `isGameError`).
      void (async () => {
        await wait(5)
        thrown = true
        throw 'boom'
      })()
      await expect(r.step(100)).rejects.toBe('boom')
      // The actors updated once after the script threw, in its own update, and never again.
      expect(after).toBe(1)
      expect(failed).toEqual(['boom'])
      await expect(r.step(1)).rejects.toBe('boom')
    } finally {
      node.off('unhandledRejection', forward)
      Object.assign(w, { addEventListener, removeEventListener })
    }
  })

  it('say a wait of no number, which would never end', () => {
    expect(() => wait(NaN)).toThrow('wait(NaN)')
  })

  it('run through nested async functions to their next wait before the actors update', async () => {
    const r = play()
    let said = ''
    const seen: string[] = []
    // A conversation, as games write them: each level awaits the one below.
    async function page(text: string) {
      await wait()
      said = text
    }
    async function line(text: string, depth: number): Promise<void> {
      if (depth === 0) return page(text)
      await line(text, depth - 1)
    }
    void (async () => {
      await line('one', 20)
      await line('two', 20)
    })()
    class Listener extends Actor {
      update() {
        seen.push(said)
      }
    }
    spawn(Listener)
    await r.step(3)
    // Each word is there on the very update its wait ends.
    expect(seen).toEqual(['one', 'two', 'two'])
    r.stop()
  })

  it('wake one at a time: each runs to its next wait, through hundreds of levels, before the next wakes', async () => {
    const r = play()
    const log: string[] = []
    async function deep(depth: number): Promise<void> {
      if (depth === 0) return
      await deep(depth - 1)
    }
    // Both wait on the same update; the first goes through 300 levels before writing.
    void (async () => {
      await wait()
      await deep(300)
      log.push('first')
      await wait()
    })()
    void (async () => {
      await wait()
      log.push('second')
    })()
    await r.step(1)
    expect(log).toEqual(['first', 'second'])
    r.stop()
  })

  it('never wait for the browser: an update that wakes a script asks for no task', async () => {
    void (async () => {
      for (;;) await wait()
    })()
    let tasks = 0
    const count = setInterval(() => tasks++, 0)
    // 60 updates as the loop makes them, each waking the script, all in promise steps: no
    // task ran in between. (`step` waits for one after each update, see Runner.step.)
    for (let i = 0; i < 60; i++) {
      startUpdate()
      await wakeScripts()
      updateWorld()
    }
    clearInterval(count)
    expect(tasks).toBe(0)
  })

  it('move on every update, even when many run at once', async () => {
    const r = play()
    let count = 0
    void (async () => {
      for (;;) {
        count++
        await wait()
      }
    })()
    await r.step(10)
    expect(count).toBe(11)
    r.stop()
  })

  it('wait for a new press: not the one that started them', async () => {
    const r = play()
    const log: string[] = []
    class Npc extends Actor {
      update() {
        if (input.pressed('action')) void this.talk()
      }
      async talk() {
        log.push('hello')
        await press('action')
        log.push('bye')
      }
    }
    spawn(Npc)
    await r.step(1, ['action'])
    expect(log).toEqual(['hello'])
    expect(waitingScripts()).toEqual([{ by: 'Npc', waiting: 'press action' }])
    await r.step(3, ['action']) // still the same press, held
    expect(log).toEqual(['hello'])
    await r.step(1)
    await r.step(1, ['action'])
    // The script took that press: the actor's update did not see it, so no new conversation.
    expect(log).toEqual(['hello', 'bye'])
    await r.step(1)
    await r.step(1, ['action'])
    expect(log).toEqual(['hello', 'bye', 'hello'])
    r.stop()
  })

  it('take a press: the first waiting for it, and the button is still held', async () => {
    const r = play()
    const log: string[] = []
    const script = async (name: string) => {
      await press('action')
      log.push(`${name} ${input.pressed('action')} ${input.down('action')}`)
    }
    void script('a')
    void script('b')
    await r.step(1, ['action'])
    expect(log).toEqual(['a false true'])
    await r.step(1)
    await r.step(1, ['action'])
    expect(log).toEqual(['a false true', 'b false true'])
    r.stop()
  })

  it('wake in the order they started waiting', async () => {
    const r = play()
    const log: string[] = []
    const script = async (name: string, first: number) => {
      await wait(first)
      log.push(name)
      await wait(2)
      log.push(name)
    }
    void script('a', 2)
    void script('b', 1)
    void script('c', 2)
    await r.step(5)
    expect(log).toEqual(['b', 'a', 'c', 'b', 'a', 'c'])
    r.stop()
  })

  it('run while the game is paused, and show through ui()', async () => {
    let line = ''
    let shown = 0
    const r = play(() => screen.text(line.slice(0, shown), 0, 0, '#fff'))
    const log: string[] = []
    spawn(Dot, { x: 0, y: 0, log, name: 'world' })
    void (async () => {
      game.paused = true
      line = 'ab ab'
      for (shown = 0; shown < line.length; shown++) await wait()
      await press('action')
      line = ''
      game.paused = false
    })()
    await r.step(2)
    expect(writtenText().map((t) => t.text)).toEqual(['ab'])
    await r.step(10)
    expect(writtenText().map((t) => t.text)).toEqual(['ab ab'])
    expect(log).toEqual([])
    await r.step(1, ['action'])
    expect(log).toEqual(['world'])
    r.stop()
  })

  it('are forgotten when a game starts', async () => {
    let woke = false
    void wait().then(() => (woke = true))
    resetWorld()
    expect(waitingScripts()).toEqual([])
    const r = play()
    await r.step(2)
    expect(woke).toBe(false)
    r.stop()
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
    { column: 0, row: 0, x: 0, y: 0, width: 16, height: 16 },
    { column: 1, row: 0, x: 0, y: 8, width: 16, height: 8 },
  ]
  function walls(rows: string[], x = 0, y = 0, name = 'a'): MapData {
    const cells = Uint32Array.from(rows.join('').split(''), (c) => tileCode(0, '#v.'.indexOf(c), 0))
    return { name, x, y, width: rows[0].length, height: rows.length, tilesets: ['ground'], cells, actors: [], sprites: [] }
  }
  const world = (...maps: MapData[]) => setMaps(16, [{ name: 'ground', sheet, solid }], maps)

  /** A 10 × 6 box: its feet, centered on x, its bottom on y (a box the code gives it). */
  class Walker extends Actor {
    box: Box | null = { x: -5, y: -6, width: 10, height: 6 }
  }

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
    m.cells[5] = tileCode(0, 1, 0, 1)
    world(m)
    // From the right, it stops at the middle of the cell (x 24), not its edge (x 32).
    const w = spawn(Walker, { x: 50, y: 30 })
    w.move(-40, 0)
    expect(w.x).toBe(29)
  })

  it('stop any speed, however thin the wall', () => {
    const thin = [{ column: 0, row: 0, x: 7, y: 0, width: 2, height: 16 }]
    setMaps(16, [{ name: 'ground', sheet, solid: thin }], [walls(['.......', '...#...', '.......'])])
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
  class Hero extends Actor {
    box: Box | null = { x: -4, y: -4, width: 8, height: 4 }
  }
  class Rock extends Actor {
    box: Box | null = { x: -8, y: -8, width: 16, height: 8 }
  }
  class Coin extends Actor {}

  it('are offset from the feet as drawn', () => {
    setMaps(16, [], [{ name: 'a', x: 0, y: 0, width: 4, height: 4, tilesets: [], cells: new Uint32Array(16), actors: [], sprites: [] }])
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
      ;(a.box as Box).height = 2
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
  class Hero extends Actor {
    box: Box | null = { x: -4, y: -4, width: 8, height: 4 }
  }
  class Cat extends Actor {
    box: Box | null = { x: -4, y: -2, width: 8, height: 3 }
  }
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
    probe(Cat)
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

describe('positions', () => {
  it('are numbers: one that is none stops the game, saying which actor', () => {
    const dot = spawn(Dot, { x: 1, y: 1 })
    expect(() => (dot.x = NaN)).toThrow('Dot.x = NaN: a position is a number.')
    expect(() => dot.place(0, Infinity)).toThrow('Dot.y = Infinity')
    expect(() => dot.move(0 / 0, 1)).toThrow('Dot.move(NaN, 1)')
    expect(() => (dot.box = { x: 0, y: 0, width: -1, height: 2 })).toThrow('a box is')
    expect(() => spawn(Dot, { x: NaN })).toThrow('Dot.x = NaN')
    expect([dot.x, dot.y, dot.box]).toEqual([1, 1, null])
  })
})

describe('spawn', () => {
  it('is the only way to create an actor', () => {
    class Hero extends Actor {}
    expect(() => new Hero()).toThrow('Actors are created with spawn(Hero, { x, y }), not with new.')
  })

  it('sets the values, then calls create(), which sees them', () => {
    const seen: number[] = []
    class Hero extends Actor {
      speed = 1
      create() {
        seen.push(this.speed, this.x)
      }
    }
    const h = spawn(Hero, { x: 5, speed: 3 })
    expect(seen).toEqual([3, 5])
    expect([h.x, h.y]).toEqual([5, 0])
  })
})

describe('actor classes', () => {
  class Villager extends Actor {
    speed = 1
    lines = ['Hello!']
    shy = false
    /** Not variables: not of a simple kind, or an empty list (of what?). */
    home = { x: 0, y: 0 }
    friends: Actor[] = []
  }

  it('declare variables in the code: fields of a simple kind, never the box', () => {
    registerActors({ villager: Villager })
    expect(actorVariables(Villager)).toEqual([
      { name: 'speed', kind: 'number', value: 1 },
      { name: 'lines', kind: 'lines', value: ['Hello!'] },
      { name: 'shy', kind: 'switch', value: false },
    ])
  })

  it('register only classes of actors', () => {
    expect(() => registerActors({ helper: () => 1 })).toThrow('actors/helper.ts must end with `export default class … extends Actor`')
    registerActors({ villager: Villager })
    expect([...actorClasses().keys()]).toEqual(['villager'])
    resetActorClasses()
    expect([...actorClasses().keys()]).toEqual([])
  })

  it('let the editor create an actor outside the world, to draw it', () => {
    const v = probe(Villager)
    expect(v.speed).toBe(1)
    expect(worldActors()).toEqual([])
  })
})

describe('sprite boxes', () => {
  it("are relative to the sprite's origin, frozen, and null when none is drawn", () => {
    setSprites([
      { ...data, origin: { x: 4, y: 7 }, box: { x: 1, y: 5, width: 6, height: 3 } },
      { ...data, name: 'rock' },
    ])
    const b = sprite('hero').box!
    expect(b).toEqual({ x: -3, y: -2, width: 6, height: 3 })
    expect(Object.isFrozen(b)).toBe(true)
    expect(sprite('rock').box).toBeNull()
  })

  it('are an actor\'s only when its code takes one, never by its name', () => {
    setSprites([{ ...data, box: { x: 0, y: 0, width: 8, height: 8 } }])
    class Hero extends Actor {}
    class Boxed extends Actor {
      box = sprite('hero').box
    }
    class Child extends Boxed {}
    registerActors({ hero: Hero, boxed: Boxed })
    expect(spawn(Hero).box).toBeNull()
    expect(spawn(Boxed).box).toEqual({ x: 0, y: 0, width: 8, height: 8 })
    expect(spawn(Child).box).toEqual({ x: 0, y: 0, width: 8, height: 8 })
  })
})

describe('placed actors', () => {
  class Villager extends Actor {
    lines = ['Hello!']
  }
  class Chest extends Actor {}
  const empty = (name: string, x: number, y: number, actors: MapData['actors']): MapData => ({
    name, x, y, width: 2, height: 2, tilesets: [], cells: new Uint32Array(4), actors, sprites: [],
  })
  beforeEach(() => registerActors({ villager: Villager, chest: Chest }))

  it('are created at their place in the world, map by map, after the actors already there', () => {
    const hero = spawn(Actor, { x: 1, y: 1 })
    setMaps(16, [], [
      empty('town', 10, 0, [{ actor: 'chest', x: 8, y: 16, values: {} }]),
      empty('house', 0, 2, [{ actor: 'villager', x: 4, y: 12, values: { lines: ['Hi.'] } }, { actor: 'chest', x: 0, y: 32, values: {} }]),
    ])
    placeActors()
    expect(worldActors().map((t) => [t.constructor.name, t.x, t.y])).toEqual([
      ['Actor', 1, 1],
      ['Villager', 4, 44],
      ['Chest', 0, 64],
      ['Chest', 168, 16],
    ])
    expect(worldActors()[0]).toBe(hero)
    expect((worldActors()[1] as Villager).lines).toEqual(['Hi.'])
  })

  it('say which map places an actor the game does not have, or sets what it does not declare', () => {
    setMaps(16, [], [empty('town', 0, 0, [{ actor: 'ghost', x: 8, y: 16, values: {} }])])
    expect(() => placeActors()).toThrow('maps/town.json places a ghost, but there is no actors/ghost.ts (the actors: villager, chest).')
    setMaps(16, [], [empty('town', 0, 0, [{ actor: 'chest', x: 8, y: 16, values: { gold: 3 } }])])
    expect(() => placeActors()).toThrow('maps/town.json sets "gold", but the chest has no variable named so')
  })

  it('lead somewhere with a place: from its map\'s top left in the file, in the world in the game', () => {
    class Door extends Actor {
      to = place()
    }
    registerActors({ door: Door })
    expect(actorVariables(Door)).toEqual([{ name: 'to', kind: 'place', value: null }])
    setMaps(16, [], [
      empty('town', 0, 0, [{ actor: 'door', x: 8, y: 16, values: { to: { map: 'house', x: 8, y: 24 } } }, { actor: 'door', x: 24, y: 16, values: {} }]),
      empty('house', 10, 2, []),
    ])
    placeActors()
    const [a, b] = worldActors() as Door[]
    expect(a.to).toEqual({ map: 'house', x: 168, y: 56 })
    // Left as the code declares it, it leads nowhere: null, in the world and from spawn.
    expect(b.to).toBeNull()
    expect(spawn(Door).to).toBeNull()
    expect(spawn(Door, { to: { map: 'town', x: 1, y: 2 } }).to).toEqual({ map: 'town', x: 1, y: 2 })
  })

  it('say which door leads to a map that is gone, or holds no place', () => {
    class Door extends Actor {
      to = place()
    }
    registerActors({ door: Door })
    setMaps(16, [], [empty('town', 0, 0, [{ actor: 'door', x: 8, y: 16, values: { to: { map: 'cave', x: 8, y: 24 } } }])])
    expect(() => placeActors()).toThrow('maps/town.json: "to" of the door at (8, 16) leads to the map "cave", and there is no maps/cave.json.')
    setMaps(16, [], [empty('town', 0, 0, [{ actor: 'door', x: 8, y: 16, values: { to: 'cave' } }])])
    expect(() => placeActors()).toThrow('maps/town.json: "to" of the door must be a place')
  })
})

describe('placed sprites', () => {
  // A bookshelf: 8 × 8, standing on its bottom middle, its box its bottom half.
  const shelf = { ...data, name: 'shelf', durations: [100], origin: { x: 4, y: 8 }, box: { x: 0, y: 4, width: 8, height: 4 } }
  const rug = { ...data, name: 'rug', durations: [100] }
  const room = (sprites: MapData['sprites'], actors: MapData['actors'] = []): MapData => ({
    name: 'room', x: 0, y: 0, width: 10, height: 10, tilesets: [], cells: new Uint32Array(100), actors, sprites,
  })
  class Walker extends Actor {
    box: Box | null = { x: -2, y: -2, width: 4, height: 2 }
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
    const bench = { ...data, name: 'bench', frameWidth: 16, durations: [100], origin: { x: 0, y: 7 }, box: { x: 0, y: 4, width: 16, height: 4 } }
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
