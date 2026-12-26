// A game as Play reads it (editor/src/play/gamedata.ts): what the editor saved, or another app
// wrote, becomes the game's data, its mistakes are named, and its version tells two copies apart.
// Pictures go through real PNG files here: only the browser's codec and canvas are stood in for.
import './browser.ts'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Bitmap } from '../editor/src/bitmap.ts'
import { hexToColor } from '../editor/src/color.ts'
import { gameDataFrom, gameVersion } from '../editor/src/play/gamedata.ts'
import { Project } from '../editor/src/project.ts'
import { newSprite } from '../editor/src/sprite.ts'
import { decodePng, encodePng } from '../server/png.mjs'
import { MemoryStorage } from './memory.ts'

vi.mock('../editor/src/dialog', () => ({ toast: vi.fn() }))

const RED = hexToColor('#ff0000')
const BLUE = hexToColor('#0000ff')

/** A canvas that keeps its pixels, and an image: as much as the editor asks of them. */
class Picture {
  constructor(width, height, data = new Uint8ClampedArray(width * height * 4)) {
    Object.assign(this, { width, height, data })
  }

  getContext() {
    return {
      drawImage: (image) => this.data.set(image.data),
      putImageData: (image) => this.data.set(image.data),
      getImageData: () => ({ data: this.data.slice() }),
    }
  }

  async convertToBlob() {
    return new Blob([encodePng({ width: this.width, height: this.height, data: this.data })])
  }

  close() {}
}

let decoded = 0
beforeEach(() => {
  decoded = 0
  vi.stubGlobal('OffscreenCanvas', Picture)
  vi.stubGlobal('ImageData', class { constructor(data, width, height) { Object.assign(this, { data, width, height }) } })
  vi.stubGlobal('createImageBitmap', async (blob) => {
    decoded++
    const { width, height, data } = decodePng(Buffer.from(await blob.arrayBuffer()))
    return new Picture(width, height, new Uint8ClampedArray(data))
  })
  // The engine's instruments, at the addresses Vite gives them.
  vi.stubGlobal('fetch', async (url) => new Response(fs.readFileSync(path.join(import.meta.dirname, '..', url))))
})
afterEach(() => vi.unstubAllGlobals())

/** The pixel at (x, y) of a sheet, as the editor's colors are. */
const pixel = (sheet, x, y) => new Uint32Array(sheet.data.slice().buffer)[y * sheet.width + x]

/** A project of these files, loaded. */
async function project(files = {}) {
  const storage = new MemoryStorage(files)
  const p = new Project(storage)
  await p.load()
  return { p, storage }
}

/** A sprite of two frames, its first pixel red then blue. */
function hero(name = 'hero') {
  const sprite = newSprite(name, 8, 4)
  sprite.frames[0].set(0, 0, RED)
  sprite.frames.push(new Bitmap(8, 4))
  sprite.frames[1].set(0, 0, BLUE)
  sprite.meta.frames = [{ duration: 100 }, { duration: 250 }]
  return sprite
}

const png = (width, height) => encodePng({ width, height, data: new Uint8Array(width * height * 4) })

describe('the data of a game', () => {
  it('has each sprite as the editor saved it, its frames side by side', async () => {
    const { p } = await project()
    await p.saveSprite(hero())
    const { sprites } = await gameDataFrom(p)
    expect(sprites).toMatchObject([{ name: 'hero', frameWidth: 8, frameHeight: 4, durations: [100, 250] }])
    const { sheet } = sprites[0]
    expect([sheet.width, sheet.height]).toEqual([16, 4])
    expect([pixel(sheet, 0, 0), pixel(sheet, 8, 0)]).toEqual([RED, BLUE])
  })

  it('makes a sheet of its frames for a sprite whose picture holds more or fewer', async () => {
    const { p, storage } = await project()
    await p.saveSprite(hero())
    // A frame added in the JSON, by hand: blank.
    const meta = JSON.parse(storage.file('sprites/hero.json'))
    meta.frames.push({ duration: 50 })
    storage.outside('sprites/hero.json', JSON.stringify(meta))
    const { sheet } = (await gameDataFrom(p)).sprites[0]
    expect([sheet.width, sheet.height]).toEqual([24, 4])
    expect([pixel(sheet, 8, 0), pixel(sheet, 16, 0)]).toEqual([BLUE, 0])
  })

  it('takes a picture alone, as one frame, and knows tilesets and fonts by their folder', async () => {
    const { p } = await project({ 'sprites/farm/cow.png': png(10, 6), 'tiles/rock.png': png(64, 32), 'fonts/tiny.png': png(96, 48) })
    const data = await gameDataFrom(p)
    expect(data.sprites).toMatchObject([{ name: 'cow', frameWidth: 10, frameHeight: 6 }])
    expect(data.sprites[0].durations).toHaveLength(1)
    expect(data.tilesets.map((t) => t.name)).toEqual(['rock'])
    expect(data.fonts).toMatchObject([{ name: 'tiny', width: 96, height: 48 }])
  })

  it('makes again only the sprites whose files changed since the last Play', async () => {
    const { p, storage } = await project()
    for (const name of ['kept', 'drawn']) await p.saveSprite(hero(name))
    const before = await gameDataFrom(p)
    const drawn = hero('drawn')
    drawn.frames[0].set(1, 1, BLUE)
    await p.saveSprite(drawn)
    decoded = 0
    const after = await gameDataFrom(p)
    expect(decoded).toBe(1)
    const of = (data, name) => data.sprites.find((s) => s.name === name)
    expect(of(after, 'kept')).toBe(of(before, 'kept'))
    expect(pixel(of(after, 'drawn').sheet, 1, 1)).toBe(BLUE)
    storage.outside('sprites/kept.png', null)
    storage.outside('sprites/kept.json', null)
    expect((await gameDataFrom(p)).sprites.map((s) => s.name)).toEqual(['drawn'])
  })

  it("plays the game's own instrument in place of the engine's, at its note and volume", async () => {
    const { p } = await project()
    const engines = (await gameDataFrom(p)).instruments('alto-flute')
    expect(engines.data.length).toBeGreaterThan(0)
    await p.saveInstrument('alto-flute', new Float32Array(2000).fill(0.5), { note: 64, volume: -6 })
    const own = (await gameDataFrom(p)).instruments('alto-flute')
    expect([own.note, own.data.length]).toEqual([64, 2000])
    await p.deleteInstrument('alto-flute')
    expect((await gameDataFrom(p)).instruments('alto-flute').note).toBe(engines.note)
  })

  it('stops at a file it cannot read, naming it', async () => {
    const wrong = async (files) => {
      const { p } = await project(files)
      return gameDataFrom(p).then(() => 'read', (err) => err.message)
    }
    expect(await wrong({ 'sprites/hero.png': 'not a picture' })).toContain('The sprite "hero" could not be read: ')
    expect(await wrong({ 'sprites/hero.png': png(8, 8), 'sprites/hero.json': '{' })).toContain('The sprite "hero" could not be read: ')
    expect(await wrong({ 'fonts/tiny.png': png(96, 47), 'fonts/tiny.json': JSON.stringify({ characters: '\u4e00' }) })).toMatch(/The font "tiny" could not be read: its JSON makes \d+ rows of characters, and its image is 47 pixels high/)
    expect(await wrong({ 'fonts/tiny.png': 'not a picture' })).toContain('The font "tiny" could not be read: ')
    expect(await wrong({ 'sprites/a/cow.png': png(8, 8), 'sprites/b/cow.png': png(8, 8) })).toBe('sprites/a/cow.png and sprites/b/cow.png have the same name, and the game could take either: rename one, or delete it.')
  })
})

describe('the version of a game', () => {
  it('is the same for the same files, and changes with any of them that is played', async () => {
    const files = { 'tiles/rock.png': png(64, 32), 'texts.json': '{}' }
    const versionOf = async (change = async () => {}) => {
      const { p, storage } = await project(files)
      await p.saveSprite(hero())
      await p.saveInstrument('lute', new Float32Array(500).fill(0.5), { note: 60 })
      await change(p, storage)
      return gameVersion('code', await gameDataFrom(p))
    }
    const version = await versionOf()
    expect(version).toMatch(/^[0-9a-f]{24}$/)
    expect(await versionOf()).toBe(version)
    // Saved again as it was, or something the game never plays.
    expect(await versionOf((p) => p.saveSprite(hero()))).toBe(version)
    expect(await versionOf(async (_, s) => s.outside('sprites/hero.license.txt', 'CC0'))).toBe(version)

    const changes = {
      'one pixel': (p) => {
        const sprite = hero()
        sprite.frames[1].set(7, 3, RED)
        return p.saveSprite(sprite)
      },
      "a frame's time": (p) => {
        const sprite = hero()
        sprite.meta.frames[0].duration = 101
        return p.saveSprite(sprite)
      },
      'a tileset': async (_, s) => s.files.set('tiles/rock.png', png(64, 64)),
      'a sprite more': (p) => p.saveSprite(hero('other')),
      'a sound of an instrument': (p) => p.saveInstrument('lute', new Float32Array(500).fill(0.4), { note: 60 }),
      "an instrument's note": (p) => p.saveInstrument('lute', new Float32Array(500).fill(0.5), { note: 61 }),
      "the engine's instrument, louder": (p) => p.saveInstrumentFile('alto-flute', { note: null, volume: 3 }),
    }
    const versions = [version]
    for (const change of Object.values(changes)) versions.push(await versionOf(change))
    expect(new Set(versions).size, Object.keys(changes).join(', ')).toBe(versions.length)
    const { p } = await project(files)
    const data = await gameDataFrom(p)
    expect(await gameVersion('code', data)).not.toBe(await gameVersion('other code', data))
  })
})
