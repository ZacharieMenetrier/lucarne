// What ⌘P finds: every kind of thing, by the words of its name and its kind.

import { describe, expect, it } from 'vitest'
import { opened, search, tellingLines, textPath, thingAt, withWords, type Thing } from '../editor/src/search/search'
import { ENGINE_RENDER_FILE, ENGINE_SHADERS_DIR } from '../server/layout.mjs'

const GAME = [
  'sprites/chest.png',
  'sprites/dungeon-chest.png',
  'sprites/city-tree-yellow.png',
  'sprites/town-tree.png',
  'sprites/hero_run_east.png',
  'tiles/town.png',
  'fonts/m5x7.png',
  'maps/town.json',
  'maps/map2.json',
  'songs/town.json',
  'sounds/chest_open.json',
  'sounds/coin.json',
  'instruments/lute.wav',
  'actors/chest.ts',
  'services/game.ts',
  'code/ui/BigPanel.ts',
  'code/story.txt',
  'shaders/shine.glsl',
  'render.ts',
].map((path) => thingAt(path)!)

const paths = (things: Thing[]) => things.map((t) => t.path)
const find = (typed: string) => paths(search(GAME, typed))

describe('the things of a game', () => {
  it('knows every kind by its file', () => {
    expect(GAME.map((t) => `${t.kind} ${t.name}`)).toEqual([
      'sprite chest', 'sprite dungeon-chest', 'sprite city-tree-yellow', 'sprite town-tree', 'sprite hero_run_east',
      'tileset town', 'font m5x7', 'map town', 'map map2', 'song town', 'sound chest_open', 'sound coin', 'instrument lute',
      'actor chest', 'service game', 'code ui/BigPanel', 'text story', 'shader shine', 'pipeline render',
    ])
    expect(thingAt('game.json')).toBeNull()
    expect(thingAt('lucarne/docs/README.md')).toBeNull()
  })

  it('names the engine’s drawing as the game’s copy would be, and opens the engine’s file', () => {
    expect(thingAt(`${ENGINE_SHADERS_DIR}/fill.glsl`)).toMatchObject({ kind: 'shader', name: 'fill', path: `${ENGINE_SHADERS_DIR}/fill.glsl` })
    expect(thingAt(ENGINE_RENDER_FILE)).toMatchObject({ kind: 'pipeline', name: 'render', path: ENGINE_RENDER_FILE })
  })
})

describe('searching', () => {
  it('finds a name whatever its kind, the name itself first', () => {
    expect(find('chest')).toEqual(['sprites/chest.png', 'actors/chest.ts', 'sounds/chest_open.json', 'sprites/dungeon-chest.png'])
    expect(find('town')).toEqual(['tiles/town.png', 'maps/town.json', 'songs/town.json', 'sprites/town-tree.png'])
  })

  it('finds a text of the game by its name, then by what it says, after what has that name', () => {
    const text = withWords(thingAt(textPath('merchant-hello'))!, 'Salut, beauté ! When you open the chest.')
    const all = [...GAME, text]
    expect(text).toMatchObject({ kind: 'words', name: 'merchant-hello', path: 'texts.json#merchant-hello' })
    expect(search(all, 'merchant')).toEqual([text])
    expect(search(all, 'beaute salut')).toEqual([text])
    expect(search(all, 'chest').at(-1)).toBe(text)
    expect(search(all, 'eaut')).not.toContain(text)
  })

  it('finds words in any order, by their start, however the name joins them', () => {
    expect(find('yellow tree')).toEqual(['sprites/city-tree-yellow.png'])
    expect(find('run her')).toEqual(['sprites/hero_run_east.png'])
    expect(find('big panel')).toEqual(['code/ui/BigPanel.ts'])
    expect(find('chest open')).toEqual(['sounds/chest_open.json'])
    expect(find('chestopen')).toEqual(['sounds/chest_open.json'])
    expect(find('ellow')).toEqual(['sprites/city-tree-yellow.png'])
    expect(find('  CHEST-Open ')).toEqual(['sounds/chest_open.json'])
  })

  it('finds a kind by its name, after the things named so', () => {
    expect(find('map')).toEqual(['maps/map2.json', 'maps/town.json'])
    expect(find('chest sound')).toEqual(['sounds/chest_open.json'])
    // A kind alone lists its things by name.
    expect(find('sounds')).toEqual(['sounds/chest_open.json', 'sounds/coin.json'])
    expect(find('music')).toEqual(['songs/town.json'])
    expect(find('tiles')).toEqual(['tiles/town.png'])
  })

  it('puts a kind before the names that only hold its letters', () => {
    const things = ['sprites/factory-box.png', 'actors/chest.ts', 'sprites/bad-actor.png'].map((p) => thingAt(p)!)
    expect(paths(search(things, 'actor'))).toEqual(['sprites/bad-actor.png', 'actors/chest.ts', 'sprites/factory-box.png'])
  })

  it('does not take one or two letters for a kind', () => {
    expect(find('so')).toEqual([])
    expect(find('sou')).toEqual(['sounds/chest_open.json', 'sounds/coin.json'])
  })

  it('finds an actor in a folder by its name, then by its folder', () => {
    const things = ['actors/enemies/slime.ts', 'sprites/slime-hop.png', 'actors/enemies-gate.ts'].map((p) => thingAt(p)!)
    expect(things[0].name).toBe('slime')
    expect(paths(search(things, 'slime'))).toEqual(['actors/enemies/slime.ts', 'sprites/slime-hop.png'])
    expect(paths(search(things, 'enemies'))).toEqual(['actors/enemies-gate.ts', 'actors/enemies/slime.ts'])
    expect(paths(search(things, 'actors/enemies/slime.ts'))).toEqual(['actors/enemies/slime.ts'])
  })

  it('finds a path typed whole', () => {
    expect(find('actors/chest.ts')).toEqual(['actors/chest.ts'])
    expect(find('code/ui/BigPanel.ts')).toEqual(['code/ui/BigPanel.ts'])
  })

  it('takes a letter wrong, missing, added or swapped, only when nothing is found otherwise', () => {
    for (const typed of ['chast', 'chst', 'chesst', 'chset']) expect(find(typed)[0], typed).toBe('sprites/chest.png')
    expect(find('yelow tree')).toEqual(['sprites/city-tree-yellow.png'])
    expect(find('coin')).toEqual(['sounds/coin.json'])
    // The first letter must be right, and three letters are too few to guess from.
    expect(find('join')).toEqual([])
    expect(find('cin')).toEqual([])
  })

  it('finds nothing when one word is not there', () => {
    expect(find('chest zebra')).toEqual([])
  })

  it('shows everything with nothing typed, the things opened last first', () => {
    const all = search(GAME, ' ', ['maps/town.json', 'sprites/gone.png', 'sounds/coin.json'])
    expect(paths(all).slice(0, 3)).toEqual(['maps/town.json', 'sounds/coin.json', 'sprites/chest.png'])
    expect(all).toHaveLength(GAME.length)
  })

  it('remembers what was opened, once each, the last first', () => {
    expect(opened(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b'])
    const many = Array.from({ length: 30 }, (_, i) => String(i)).reduce<string[]>(opened, [])
    expect(many).toHaveLength(12)
    expect(many[0]).toBe('29')
  })
})

describe('a file’s preview', () => {
  it('starts after the imports, whatever their shape', () => {
    const text = "import { Actor } from 'lucarne'\nimport {\n  a,\n  b,\n} from '../code/kit'\nimport './side'\nimport story from \"./story.txt\"\n\n// A chest.\nexport default class Chest extends Actor {\n\topen = false\n}\n"
    expect(tellingLines(text, 3)).toEqual(['// A chest.', 'export default class Chest extends Actor {', '  open = false'])
    expect(tellingLines('', 3)).toEqual([])
  })

  it('keeps a text that speaks of imports', () => {
    expect(tellingLines('important: "read this"\nimport duties apply.', 2)).toEqual(['important: "read this"', 'import duties apply.'])
  })
})
