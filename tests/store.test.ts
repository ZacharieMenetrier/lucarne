// The store's logic (editor/src/store/store.ts): an item fitted to the game it is added to.
import { describe, expect, it } from 'vitest'
import { Bitmap } from '../editor/src/bitmap'
import { hexToColor } from '../editor/src/color'
import { Project, boardBase, soundBase } from '../editor/src/project'
import { defaultMeta, serializeMeta, type Sprite } from '../editor/src/sprite'
import { fitSprite, fitTags, freeNames, isFound, itemFiles, licenseText, matchColors, namesIn, parseIndex, readItem, recolored, type StoreItem } from '../editor/src/store/store'
import { emptySound, serializeSound } from '../runtime/sound/sfx'
import { MemoryStorage } from './memory'

const ITEM: StoreItem = { name: 'slime', title: 'Slime', author: 'Ana', license: 'CC-BY-4.0', files: ['game.json', 'sounds/hop.json', 'sprites/slime.json', 'sprites/slime.png'] }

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
      { ...ITEM, name: 'code', files: ['actors/slime.ts'] },
      { ...ITEM, name: 'out', files: ['sprites/../../game.js'] },
      { ...ITEM, name: 'Not a name' },
      { ...ITEM, name: 'mine', license: 'All rights reserved' },
      { ...ITEM, name: 'proto', license: 'constructor' },
      null,
    ]
    expect(parseIndex(JSON.stringify({ items }))).toEqual([ITEM])
    expect(() => parseIndex('{}')).toThrow('no list of items')
  })

  it("gives an item's sprites and sounds by name", () => {
    expect(namesIn(ITEM, 'sprites')).toEqual(['slime'])
    expect(namesIn(ITEM, 'sounds')).toEqual(['hop'])
  })
})

it('reads an item from its own folder, with its tags', async () => {
  const enc = new TextEncoder()
  const files: Record<string, string> = {
    'items/slime/game.json': '{ "tags": ["solid", "hurt"], "collide": [[0, 1]] }',
    'items/slime/sounds/hop.json': serializeSound(emptySound()),
    'items/slime/sprites/slime.json': 'the json',
    'items/slime/sprites/slime.png': 'the png',
  }
  const made: string[] = []
  const contents = await readItem(ITEM, async (p) => enc.encode(files[p]), async (name, png, json) => {
    made.push(name, new TextDecoder().decode(png), json)
    return sprite(name, ['#ffffff'])
  })
  expect(made).toEqual(['slime', 'the png', 'the json'])
  expect(contents.tags).toEqual({ tags: ['solid', 'hurt'], collide: [[0, 1]] })
  expect(contents.sounds.get('hop')).toEqual(emptySound())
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
    const fitted = fitTags([sprite('slime', ['#ffffff'], [0, 1])], item, game)
    expect(fitted.tags).toEqual(['wall', 'hurt', 'solid'])
    expect([...fitted.slots]).toEqual([[0, 2], [1, 1]])
    // solid with solid is how the game had it (apart); hurt with solid comes with hurt.
    expect(fitted.collide).toEqual([[0, 2], [1, 2]])
    expect(game.tags).toEqual(['wall', '', 'solid'])

    const meta = fitSprite(sprite('slime', ['#ffffff'], [0, 1]), 'slime2', fitted.slots)
    expect(meta.name).toBe('slime2')
    expect(meta.meta.frames[0].boxes!.map((b) => b.tag)).toEqual([1, 2])
  })

  it('that no box has are not brought', () => {
    const game = { tags: ['solid'], collide: [[0, 0]] as [number, number][] }
    expect(fitTags([sprite('slime', ['#ffffff'])], item, game)).toEqual({ ...game, slots: new Map() })
  })

  it('do not fit in a game with every slot used', () => {
    const game = { tags: Array.from({ length: 32 }, (_, i) => `t${i}`), collide: [] }
    expect(() => fitTags([sprite('slime', ['#ffffff'], [1])], item, game)).toThrow('32 tags at most')
  })
})

it('an item is found by every word of a search', () => {
  for (const words of ['', ' ', 'slime', 'ANA', 'hop ana']) expect(isFound(ITEM, words), words).toBe(true)
  expect(isFound(ITEM, 'slime bob')).toBe(false)
  const sounds = { ...ITEM, files: ['sounds/hop.json'] }
  expect([isFound(sounds, '', 'sounds'), isFound(sounds, '', 'sprites'), isFound(sounds, 'bob', 'sounds')]).toEqual([true, false, false])
})

describe("an item made of the game's own", () => {
  const about = { title: 'Slime', author: 'Ana', license: 'CC0-1.0' as const }
  const files: Record<string, string> = {
    'sprites/slime.png': 'png',
    'sprites/slime.json': serializeMeta(sprite('slime', ['#ffffff'], [2]).meta),
    'sounds/hop.json': '{}',
  }
  const read = async (path: string) => (files[path] === undefined ? null : new TextEncoder().encode(files[path]))
  const game = { tags: ['wall', 'secret', 'hurt'], collide: [[0, 0], [1, 2], [2, 2]] as [number, number][] }

  it('holds the files chosen, and only the tags of their boxes', async () => {
    const made = await itemFiles(about, ['sprites/slime', 'sounds/hop'], game, read)
    expect([...made.keys()]).toEqual(['item.json', 'sounds/hop.json', 'sprites/slime.json', 'sprites/slime.png', 'game.json'])
    expect(JSON.parse(new TextDecoder().decode(made.get('item.json')))).toEqual(about)
    expect(JSON.parse(new TextDecoder().decode(made.get('game.json')))).toEqual({ tags: ['wall', '', 'hurt'], collide: [[2, 2]] })
    expect([...(await itemFiles(about, ['sounds/hop'], game, read)).keys()]).toEqual(['item.json', 'sounds/hop.json'])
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

  it('goes with the file copied, and goes away with it', async () => {
    const storage = new MemoryStorage({ 'sounds/hop.json': serializeSound(emptySound()) })
    const project = new Project(storage)
    await project.saveLicense(soundBase('hop'), 'by Ana')
    await project.saveLicense(boardBase('slime'), 'by Ana')
    await project.copyLicense(boardBase('slime'), boardBase('slime-copy'))
    await project.copyLicense(boardBase('none'), boardBase('none-copy'))
    await project.deleteSound('hop')
    await project.deleteSprite('slime')
    expect(storage.text()).toEqual({ 'sprites/slime-copy.license.txt': 'by Ana' })
  })
})
