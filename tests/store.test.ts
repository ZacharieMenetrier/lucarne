// The store's logic (editor/src/store/store.ts): an item fitted to the game it is added to, and
// one made of the game's own files.
import { describe, expect, it } from 'vitest'
import { Bitmap } from '../editor/src/bitmap'
import { hexToColor } from '../editor/src/color'
import { parseMap } from '../editor/src/map'
import { Project, boardBase } from '../editor/src/project'
import { defaultMeta, serializeMeta, type Sprite } from '../editor/src/sprite'
import { cameFrom, fitItem, isGameFound, parseGames, parseNews, sortItems, topAuthors, fitLayers, fitSprite, fitTags, freeNames, isFound, isFromStore, itemFiles, licenseText, matchColors, parseIndex, readItem, recolored, isOnlyCode, storeLine, submissionBases, withNeeds, withoutCode, type FitGame, type StoreItem } from '../editor/src/store/store'
import { DEFAULT_SETTINGS, parseSettings, type GameSettings } from '../runtime/game'
import { parseSong } from '../runtime/sound/sound'
import { emptySound, serializeSound } from '../runtime/sound/sfx'
import { MemoryStorage } from './memory'

const enc = (text: string) => new TextEncoder().encode(text)
const dec = (data: Uint8Array | undefined) => new TextDecoder().decode(data)

const ITEM: StoreItem = { name: 'slime', title: 'Slime', author: 'Ana', description: 'A slime that hops toward the player.', license: 'CC-BY-4.0', files: ['game.json', 'sounds/hop.json', 'sprites/slime.json', 'sprites/slime.png'] }

/** A sprite of one row of pixels, with a box of each tag given. */
function sprite(name: string, colors: string[], tags: number[] = []): Sprite {
  const meta = defaultMeta(colors.length, 1)
  if (tags.length) meta.frames[0].boxes = tags.map((tag) => ({ tag, x: 0, y: 0, width: 1, height: 1 }))
  return { name, meta, frames: [new Bitmap(colors.length, 1, Uint32Array.from(colors.map(hexToColor)))] }
}

describe("the store's index", () => {
  it('lists the items, without those this editor cannot add', () => {
    const items = [
      ITEM,
      { ...ITEM, name: 'pipeline', files: ['render.ts'] },
      { ...ITEM, name: 'out', files: ['sprites/../../game.js'] },
      { ...ITEM, name: 'Not a name' },
      { ...ITEM, name: 'mine', license: 'All rights reserved' },
      { ...ITEM, name: 'proto', license: 'constructor' },
      null,
    ]
    expect(parseIndex(JSON.stringify({ items }))).toEqual([ITEM])
    expect(() => parseIndex('{}')).toThrow('no list of items')
  })

  it('says which items come with a picture', () => {
    const items = [{ ...ITEM, thumbnail: true }, { ...ITEM, thumbnail: 'https://example.com/' }]
    expect(parseIndex(JSON.stringify({ items }))).toEqual([{ ...ITEM, thumbnail: true }, ITEM])
  })

  it('keeps its order, and an item of a store built before descriptions has none', () => {
    const { description: _, ...older } = { ...ITEM, name: 'older' }
    expect(parseIndex(JSON.stringify({ items: [ITEM, older] })).map((i) => [i.name, i.description])).toEqual([['slime', ITEM.description], ['older', '']])
  })

  it('lists the games, without those played on no site for games, and none in an older store', () => {
    const game = { name: 'rally', title: 'Rally', author: 'Ana', description: 'A race.', url: 'https://ana.itch.io/rally' }
    const games = [game, { ...game, name: 'far', url: 'https://example.com/rally' }, { ...game, name: 'plain', url: 'http://ana.itch.io/rally' }, { ...game, name: 'Not a name' }, { ...game, name: 'bare', description: 1 }, null]
    expect(parseGames(JSON.stringify({ items: [], games }))).toEqual([game])
    expect(parseGames(JSON.stringify({ items: [] }))).toEqual([])
  })

  it("reads Lucarne's releases, and leaves out what is not one", () => {
    const release = { name: 'v0.1.7', title: 'Lucarne 0.1.7', date: 5, url: 'https://github.com/r', changes: ['Did a thing'] }
    expect(parseNews(JSON.stringify({ news: [release, { ...release, url: 'javascript:alert(1)' }, { ...release, changes: [1] }, { title: 'No name' }] }))).toEqual([release])
    expect(() => parseNews('{}')).toThrow('no list of releases')
  })

  it('lists the authors who made the most first, then by name', () => {
    const by = (author: string) => ({ ...ITEM, author })
    expect(topAuthors([by('bo'), by('Ana'), by('Cy'), by('Cy')])).toEqual([{ author: 'Cy', count: 2 }, { author: 'Ana', count: 1 }, { author: 'bo', count: 1 }])
  })

  it('orders the cards by when they came or by title, either way', () => {
    const cards = ['slime 10', 'Gem', 'slime 9'].map((title) => ({ item: { ...ITEM, title } }))
    expect(sortItems(cards, 'newest').map((c) => c.item.title)).toEqual(['slime 10', 'Gem', 'slime 9'])
    expect(sortItems(cards, 'oldest').map((c) => c.item.title)).toEqual(['slime 9', 'Gem', 'slime 10'])
    expect(sortItems(cards, 'az').map((c) => c.item.title)).toEqual(['Gem', 'slime 9', 'slime 10'])
    expect(sortItems(cards, 'za').map((c) => c.item.title)).toEqual(['slime 10', 'slime 9', 'Gem'])
  })

  it('finds an item by every word, in its title, author, description or files', () => {
    expect(isFound(ITEM, 'hops ana')).toBe(true)
    expect(isFound(ITEM, 'SLIME player')).toBe(true)
    expect(isFound(ITEM, 'hops bat')).toBe(false)
  })

  it('finds a game by every word, in its title, author, description or site, and orders games as items', () => {
    const game = { name: 'rally', title: 'Rally', author: 'Ana', description: 'A race.', url: 'https://ana.itch.io/rally' }
    expect(isGameFound(game, 'RACE ana')).toBe(true)
    expect(isGameFound(game, 'rally itch.io')).toBe(true)
    expect(isGameFound(game, 'race bo')).toBe(false)
    const cards = [{ item: game }, { item: { ...game, title: 'Glide' } }]
    expect(sortItems(cards, 'az').map((c) => c.item.title)).toEqual(['Glide', 'Rally'])
  })
})

/** An item read from texts by path; its PNGs are one white pixel. */
function read(files: Record<string, string>, tileSize = 16) {
  const item = { ...ITEM, files: Object.keys(files) }
  return readItem(item, tileSize, async (p) => enc(files[p.replace('items/slime/', '')]), async (name) => sprite(name, ['#ffffff'], name === 'slime' ? [1] : []))
}

const game = (more: Partial<FitGame> = {}): FitGame => ({ settings: DEFAULT_SETTINGS, palette: [], maps: [], taken: () => false, ...more })

const MAP = '{ "x": 5, "y": 5, "width": 20, "height": 11, "tilesets": ["meadow"], "cells": [[0, 1, 0]], "sprites": [{ "sprite": "tree", "x": 8, "y": 9 }] }'

describe('an item added', () => {
  it('a sound follows its samples, renamed, and brings those that are its own', async () => {
    const files = { 'sounds/hop.json': '{ "instruments": { "soft": [3], "bird": [null, 5] } }', 'instruments/bird.wav': 'wav' }
    const fitted = fitItem(await read(files), game({ taken: (b) => b === 'instruments/bird' }))
    expect(JSON.parse(dec(fitted.files.get('sounds/hop2.json')))).toEqual({ instruments: { soft: [3], bird2: [null, 5] } })
    expect(dec(fitted.files.get('instruments/bird2.wav'))).toBe('wav')
    const from = async (path: string) => (path in files ? enc(files[path as keyof typeof files]) : null)
    expect([...(await withNeeds(['sounds/hop'], from, (b) => b === 'instruments/bird'))]).toEqual(['sounds/hop', 'instruments/bird'])
  })

  it('is all renumbered when one of its names is taken, what names the others with them', async () => {
    const contents = await read({ 'maps/field.json': MAP, 'tiles/meadow.png': '', 'sprites/tree.png': '', 'sprites/tree.json': '', 'songs/walk.json': '{ "instruments": { "flute": [[0, "C5", 1]], "bird": [[0, "C5", 1]] } }', 'instruments/bird.wav': 'wav' })
    const fitted = fitItem(contents, game({ taken: (b) => b === 'sprites/tree' }))
    expect(fitted.names.sort()).toEqual(['bird2', 'field2', 'meadow2', 'tree2', 'walk2'])
    const map = parseMap('field2', dec(fitted.files.get('maps/field2.json')))
    expect([map.tilesets, map.sprites]).toEqual([['meadow2'], [{ sprite: 'tree2', x: 8, y: 9 }]])
    // The engine's instruments keep their names.
    expect(parseSong(dec(fitted.files.get('songs/walk2.json'))).instruments.map((p) => p.instrument)).toEqual(['flute', 'bird2'])
    expect(dec(fitted.files.get('instruments/bird2.wav'))).toBe('wav')
    expect(fitted.art.map((s) => s.name).sort()).toEqual(['tiles/meadow2', 'tree2'])
    for (const base of ['maps/field2', 'tiles/meadow2', 'sprites/tree2', 'songs/walk2', 'instruments/bird2']) expect(fitted.files.has(`${base}.license.txt`), base).toBe(true)
    expect(fitted.settings).toBe(null)
    expect(fitted.bases.sort()).toEqual(['instruments/bird2', 'maps/field2', 'songs/walk2', 'sprites/tree2', 'tiles/meadow2'])
  })

  it('is only scripts when nothing but code and its game.json is in it: nothing of it comes online', () => {
    expect(isOnlyCode(['code/ease.ts'])).toBe(true)
    expect(isOnlyCode(['actors/a.ts', 'code/b.ts', 'game.json'])).toBe(true)
    expect(isOnlyCode(['actors/a.ts', 'sprites/a.png', 'sprites/a.json'])).toBe(false)
  })

  it('online, comes without its scripts, its art fitted as any item\'s', async () => {
    const contents = withoutCode(await read({ 'actors/slime.ts': 'export {}', 'code/goo.ts': 'export {}', 'code/story.txt': 'A story', 'sprites/slime.png': '', 'sprites/slime.json': '', 'game.json': '{ "tags": ["solid", "hurt"] }' }))
    expect(contents.item.files.sort()).toEqual(['game.json', 'sprites/slime.json', 'sprites/slime.png'])
    const fitted = fitItem(contents, game({ taken: (b) => b === 'sprites/slime' }))
    expect(fitted.names).toEqual(['slime2'])
    expect([...fitted.files.keys()].some((f) => f.endsWith('.ts'))).toBe(false)
  })

  it('with code keeps its names, says who made it, and is refused when one is taken', async () => {
    const contents = await read({ 'actors/slime.ts': 'export {}', 'sprites/slime.png': '', 'sprites/slime.json': '', 'shaders/goo.glsl': 'vec4', 'game.json': '{ "tags": ["solid", "hurt", "named"], "layers": ["main", "fog"] }' })
    const fitted = fitItem(contents, game())
    expect(dec(fitted.files.get('actors/slime.ts'))).toBe('// "Slime" by Ana, from the Lucarne store.\n// License: CC BY 4.0, https://creativecommons.org/licenses/by/4.0/\n\nexport {}')
    expect(isFromStore(dec(fitted.files.get('shaders/goo.glsl')))).toBe(true)
    expect(isFromStore('// Mine\n// "Slime" by Ana, from the Lucarne store.')).toBe(false)
    // All its tags and layers: the code may name them.
    expect([fitted.settings?.tags, fitted.settings?.layers]).toEqual([['solid', 'hurt', 'named'], ['main', 'fog']])
    expect(() => fitItem(contents, game({ taken: (b) => b === 'sprites/slime' }))).toThrow('the game already has sprites/slime')
  })

  it('copies imported text verbatim and puts its license beside it', async () => {
    const text = 'A café. \\n is printed.\n'
    const contents = await read({ 'code/story.ts': "import story from './story.txt'", 'code/story.txt': text })
    const fitted = fitItem(contents, game())
    expect(dec(fitted.files.get('code/story.txt'))).toBe(text)
    expect(dec(fitted.files.get('code/story.license.txt'))).toBe(licenseText(ITEM, false))
    expect(isFromStore(dec(fitted.files.get('code/story.ts')))).toBe(true)
    expect(() => fitItem(contents, game({ taken: (b) => b === 'code/story' }))).toThrow('the game already has code/story')
  })

  it("puts its maps right of the game's, apart, as large as its screen", async () => {
    const contents = await read({ 'maps/field.json': MAP, 'tiles/meadow.png': '', 'sprites/tree.png': '', 'sprites/tree.json': '' })
    const at = (g: Partial<FitGame>) => {
      const { x, y, width, height, sprites } = parseMap('field', dec(fitItem(contents, game(g)).files.get('maps/field.json')))
      return { x, y, width, height, sprites }
    }
    const sprites = [{ sprite: 'tree', x: 8, y: 9 }]
    expect(at({})).toEqual({ x: 0, y: 0, width: 20, height: 11, sprites })
    const maps = [{ x: -10, y: 4, width: 20, height: 11 }, { x: 10, y: 8, width: 30, height: 11 }]
    expect(at({ maps, settings: { ...DEFAULT_SETTINGS, columns: 24, rows: 14 } })).toEqual({ x: 42, y: 4, width: 24, height: 14, sprites })
  })

  it('has tiles of the size of the game, or cannot be', async () => {
    const files = { 'tiles/meadow.png': '', 'game.json': '{ "tileSize": 8 }' }
    await expect(read(files)).rejects.toThrow("its tiles are 8 pixels wide, and this game's are 16")
    expect((await read(files, 8)).art.map((s) => s.name)).toEqual(['tiles/meadow'])
  })

  it('is written whole or not at all, and the pages hear of it', async () => {
    const storage = new MemoryStorage({ 'sounds/b.json': 'mine' })
    const project = new Project(storage)
    const heard: string[] = []
    project.onChange((path) => heard.push(path))
    await expect(project.addFiles(new Map([['sounds/a.json', enc('a')], ['sounds/b.json', enc('b')]]), null)).rejects.toThrow()
    expect(storage.text()).toEqual({ 'sounds/b.json': 'mine' })
    const later = () => new Promise((r) => setTimeout(r, 5))
    await later()
    heard.length = 0
    await project.addFiles(new Map([['sounds/a.json', enc('a')]]), { ...DEFAULT_SETTINGS, tags: ['solid', 'hurt'] })
    await later()
    expect(heard).toEqual(['game.json', 'sounds/a.json'])
    // The settings it needs are put back too when a file cannot be written.
    const before = storage.file('game.json')
    await expect(project.addFiles(new Map([['sounds/b.json', enc('b')]]), { ...DEFAULT_SETTINGS, tags: ['slime'] })).rejects.toThrow()
    expect(storage.file('game.json')).toBe(before)
  })

  it('is heard by the pages online too, where the storage tells of no change', async () => {
    class BrowserStorage extends MemoryStorage {
      readonly kind = 'opfs'
      watch() {}
    }
    const project = new Project(new BrowserStorage())
    await project.load()
    const heard: string[] = []
    project.onChange((path) => heard.push(path))
    const before = project.settings
    await project.addFiles(new Map([['sounds/a.json', enc('a')]]), { ...DEFAULT_SETTINGS, tags: ['solid', 'hurt'] })
    expect(heard).toEqual(['game.json', 'sounds/a.json'])
    await project.removeFiles(['sounds/a.json'], before)
    expect(heard.slice(2)).toEqual(['sounds/a.json', 'game.json'])
  })

  it('is taken out again, with the settings from before, and the pages hear of it', async () => {
    const storage = new MemoryStorage({ 'sounds/b.json': 'mine' })
    const project = new Project(storage)
    await project.load()
    const before = project.settings
    await project.addFiles(new Map([['sounds/a.json', enc('a')], ['sounds/a.license.txt', enc('by Ana')]]), { ...DEFAULT_SETTINGS, tags: ['solid', 'hurt'] })
    const later = () => new Promise((r) => setTimeout(r, 5))
    await later()
    const heard: string[] = []
    project.onChange((path) => heard.push(path))
    await project.removeFiles(['sounds/a.json', 'sounds/a.license.txt'], before)
    await later()
    expect(Object.keys(storage.text()).sort()).toEqual(['game.json', 'palette.json', 'sounds/b.json'])
    expect(parseSettings(storage.text()['game.json']).tags).toEqual(before.tags)
    expect(heard.sort()).toEqual(['game.json', 'sounds/a.json', 'sounds/a.license.txt'])
  })
})

describe('the colors of an item', () => {
  const palette = ['#000000', '#ffffff', '#38b764', '#00000080']

  it("become the nearest of the game's; see-through ones and the game's own stay", () => {
    const art = sprite('slime', ['#40c060', '#f0f0f0', '#000000', '#ff000040', '#00000000'])
    const colors = matchColors([art], palette)
    const [fitted] = recolored([art], colors)
    expect([...fitted.frames[0].data]).toEqual(['#38b764', '#ffffff', '#000000', '#ff000040', '#00000000'].map(hexToColor))
    expect(colors.size).toBe(2)
    // The art as drawn is not touched: the page shows both.
    expect(art.frames[0].data[0]).toBe(hexToColor('#40c060'))
  })

  it('stay when the palette has no opaque color', () => {
    expect(matchColors([sprite('a', ['#40c060'])], ['#00000080']).size).toBe(0)
    expect(matchColors([sprite('a', ['#40c060'])], []).size).toBe(0)
  })
})

describe('the names of an item', () => {
  it('stay when they are all free, else all take the same number', () => {
    const free = (...taken: string[]) => (n: string) => !taken.includes(n)
    expect([...freeNames(['slime', 'slime-hop'], free()).values()]).toEqual(['slime', 'slime-hop'])
    expect([...freeNames(['slime', 'slime-hop'], free('slime-hop')).values()]).toEqual(['slime2', 'slime-hop2'])
    expect([...freeNames(['slime', 'slime-hop'], free('slime', 'slime-hop2')).values()]).toEqual(['slime3', 'slime-hop3'])
    expect(freeNames([], free()).size).toBe(0)
  })
})

describe('the tags of an item', () => {
  const item = { tags: ['solid', 'hurt', 'never-drawn'], collide: [[0, 0], [0, 1], [1, 2]] as [number, number][] }

  it("are the game's by name, and a new one brings what it collides with", () => {
    const game = { tags: ['wall', '', 'solid'], collide: [[0, 2]] as [number, number][] }
    const fitted = fitTags([0, 1], item, game)
    expect(fitted.tags).toEqual(['wall', 'hurt', 'solid'])
    expect([...fitted.slots]).toEqual([[0, 2], [1, 1]])
    // solid with solid is how the game had it (apart); hurt with solid comes with hurt.
    expect(fitted.collide).toEqual([[0, 2], [1, 2]])
    expect(game.tags).toEqual(['wall', '', 'solid'])

    const meta = fitSprite(sprite('slime', ['#ffffff'], [0, 1]), 'slime2', fitted.slots, 'main')
    expect(meta.name).toBe('slime2')
    expect(meta.meta.frames[0].boxes!.map((b) => b.tag)).toEqual([1, 2])
  })

  it('that no box has are not brought', () => {
    const game = { tags: ['solid'], collide: [[0, 0]] as [number, number][] }
    expect(fitTags([], item, game)).toEqual({ ...game, slots: new Map() })
  })

  it('do not fit in a game with every slot used', () => {
    const game = { tags: Array.from({ length: 32 }, (_, i) => `t${i}`), collide: [] }
    expect(() => fitTags([1], item, game)).toThrow('32 tags at most')
  })
})

describe('the layers of an item', () => {
  const item = { layers: ['water', 'ground', 'roofs', 'sky'], defaultLayer: 'ground' }

  it("go next to the ones they are next to in the item, its default layer being the game's", () => {
    expect(fitLayers(['water', 'sky'], item, { layers: ['main'], defaultLayer: 'main' })).toEqual(['water', 'main', 'sky'])
    expect(fitLayers(['ground', 'roofs'], item, { layers: ['main', 'sky'], defaultLayer: 'main' })).toEqual(['main', 'roofs', 'sky'])
    expect(fitLayers([], item, { layers: ['main'], defaultLayer: 'main' })).toEqual(['main'])
  })

  it('leave the art on the default layer there, and its own ones elsewhere', () => {
    const art = sprite('tiles/house', ['#ffffff'])
    art.meta.layers = [{ column: 0, row: 0, layer: 'ground' }, { column: 1, row: 0, layer: 'roofs' }]
    expect(fitSprite(art, 'tiles/house', new Map(), 'ground').meta.layers).toEqual([{ column: 1, row: 0, layer: 'roofs' }])
  })
})

it('an item is found by every word of a search', () => {
  for (const words of ['', ' ', 'slime', 'ANA', 'hop ana']) expect(isFound(ITEM, words), words).toBe(true)
  expect(isFound(ITEM, 'slime bob')).toBe(false)
  const sounds = { ...ITEM, files: ['sounds/hop.json'] }
  expect([isFound(sounds, '', ['songs', 'sounds']), isFound(sounds, '', ['sprites']), isFound(sounds, 'bob', ['sounds'])]).toEqual([true, false, false])
})

describe("an item made of the game's own", () => {
  const about = { title: 'Slime', author: 'Ana', description: 'A slime that hops.', license: 'CC0-1.0' as const }
  const files: Record<string, string> = {
    'sprites/slime.png': 'png',
    'sprites/slime.json': serializeMeta(sprite('slime', ['#ffffff'], [2]).meta),
    'sounds/hop.json': '{}',
  }
  const read = async (path: string) => (files[path] === undefined ? null : new TextEncoder().encode(files[path]))
  const game: GameSettings = { ...DEFAULT_SETTINGS, tags: ['wall', 'secret', 'hurt'], collide: [[0, 0], [1, 2], [2, 2]], layers: ['main', 'fog', 'roofs'] }

  it('holds the files chosen, and only the tags of their boxes', async () => {
    const made = await itemFiles(about, ['sprites/slime', 'sounds/hop'], game, read)
    expect([...made.keys()]).toEqual(['item.json', 'sounds/hop.json', 'sprites/slime.json', 'sprites/slime.png', 'game.json'])
    expect(JSON.parse(new TextDecoder().decode(made.get('item.json')))).toEqual(about)
    const { tags, collide, layers } = parseSettings(dec(made.get('game.json')))
    expect({ tags, collide, layers }).toEqual({ tags: ['wall', '', 'hurt'], collide: [[2, 2]], layers: ['main'] })
    expect([...(await itemFiles(about, ['sounds/hop'], game, read)).keys()]).toEqual(['item.json', 'sounds/hop.json'])
  })

  it('offers asset submissions with what their maps and songs need', async () => {
    const all: Record<string, string> = {
      'maps/cave.json': '{ "tilesets": ["rock"], "sprites": [{ "sprite": "bush" }] }',
      'maps/castle.json': '{ "actors": [{ "actor": "slime" }] }',
      'maps/ruin.json': '{ "actors": [{ "actor": "missing" }] }',
      'actors/slime.ts': '',
      'code/story.txt': 'A story',
      'tiles/rock.png': '',
      'sprites/bush.png': '',
      'songs/walk.json': '{ "instruments": { "flute": [], "bird": [] } }',
      'instruments/bird.wav': '',
    }
    const from = async (path: string) => (all[path] === undefined ? null : enc(all[path]))
    const choices = await submissionBases(Object.keys(all), from)
    expect(choices).toEqual(['maps/cave', 'tiles/rock', 'sprites/bush', 'songs/walk', 'instruments/bird'])
    const needed = await withNeeds(['maps/cave', 'songs/walk'], from, (base) => choices.includes(base))
    expect([...needed].sort()).toEqual([...choices].sort())
  })

  it('cannot hold a file that is gone', async () => {
    await expect(itemFiles(about, ['sounds/gone'], game, read)).rejects.toThrow('sounds/gone.json is not in the game folder')
  })
})

describe('the license', () => {
  it('names the author, the license and what changed', () => {
    expect(licenseText(ITEM, true)).toBe('"Slime" by Ana, from the Lucarne store.\nLicense: CC BY 4.0, https://creativecommons.org/licenses/by/4.0/\nChanged: its colors are the game\'s.\n')
    expect(licenseText(ITEM, false)).not.toContain('Changed')
  })

  it('starts with the line a game knows what it has of the store by', () => {
    expect(cameFrom(licenseText(ITEM, true))).toBe(storeLine(ITEM))
    expect(cameFrom(`// ${storeLine(ITEM)}\n// License: …\n\nexport {}`)).toBe(storeLine(ITEM))
    expect(cameFrom('by Ana')).toBe(null)
    expect(cameFrom('')).toBe(null)
  })

  it('goes with the file copied, and goes away with it', async () => {
    const storage = new MemoryStorage({ 'sounds/hop.json': serializeSound(emptySound()) })
    const project = new Project(storage)
    await project.saveLicense(project.sounds.base('hop'), 'by Ana')
    await project.saveLicense(boardBase('slime'), 'by Ana')
    await project.copyLicense(boardBase('slime'), boardBase('slime-copy'))
    await project.copyLicense(boardBase('none'), boardBase('none-copy'))
    await project.sounds.delete('hop')
    await project.deleteSprite('slime')
    expect(storage.text()).toEqual({ 'sprites/slime-copy.license.txt': 'by Ana' })
  })
})
