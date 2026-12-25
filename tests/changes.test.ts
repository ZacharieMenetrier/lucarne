// Files another app changes while the editor is open (an AI, git, the editor in another
// window): the pages read them again, and never write over a version they have not seen.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Autosave } from '../editor/src/autosave'
import { Bitmap } from '../editor/src/bitmap'
import { Editor } from '../editor/src/pixels/editor'
import { newMap, parseMap, serializeMap, type GameMap } from '../editor/src/map'
import { MusicEditor } from '../editor/src/music/music'
import { Project } from '../editor/src/project'
import { SoundEditor } from '../editor/src/sounds/sfx'
import { newSprite } from '../editor/src/sprite'
import { ChangedOnDisk, playOnly, versionOf } from '../editor/src/storage'
import { World } from '../editor/src/world/world'
import { emptySound } from '../runtime/sound/sfx'
import { MemoryStorage } from './memory'

vi.mock('../editor/src/dialog', () => ({ toast: vi.fn() }))

const enc = new TextEncoder()

describe('file versions', () => {
  it('are the same for the same bytes, and differ when one byte does', () => {
    const a = enc.encode('{"x": 1}\n')
    expect(versionOf(a)).toBe(versionOf(enc.encode('{"x": 1}\n')))
    expect(versionOf(a)).not.toBe(versionOf(enc.encode('{"x": 2}\n')))
    expect(versionOf(new Uint8Array())).not.toBe(versionOf(new Uint8Array(1)))
    // Base 36: never the server's "no file" ("-").
    expect(versionOf(a)).toMatch(/^[0-9a-z]+$/)
  })
})

const townText = serializeMap(newMap('town', 0, 0, 4, 2))
/** town.json as another app writes it: its own layout, one actor more. */
const townByHand = JSON.stringify({ ...JSON.parse(townText), actors: [{ actor: 'hero', x: 8, y: 8 }] })

describe('?play', () => {
  it('reads the game folder as it is now, and refuses every write', async () => {
    const storage = new MemoryStorage({ 'maps/town.json': townText })
    const play = playOnly(storage)
    const project = new Project(play)
    // No palette.json: the default one is played from memory, not written.
    await project.load()
    expect(project.palette.length).toBeGreaterThan(0)
    expect(await storage.read('palette.json')).toBeNull()
    storage.outside('maps/town.json', townByHand)
    expect(new TextDecoder().decode((await play.read('maps/town.json'))!)).toBe(townByHand)
    await expect(play.write('maps/town.json', enc.encode(townText))).rejects.toThrow('?play only plays the game, it writes no file (maps/town.json)')
    await expect(play.remove('maps/town.json')).rejects.toThrow('writes no file')
    expect(new TextDecoder().decode((await storage.read('maps/town.json'))!)).toBe(townByHand)
  })
})

describe('the project', () => {
  it('saves over the version a page holds, and refuses to once another app changed the file', async () => {
    const storage = new MemoryStorage({ 'maps/town.json': townText })
    const project = new Project(storage)
    const loaded = await project.maps.load('town')
    expect(loaded.same).toBe(false)
    loaded.hold()
    expect(loaded.same).toBe(true)
    const map = loaded.value as GameMap
    await project.maps.save('town', map)

    storage.outside('maps/town.json', townByHand)
    map.x = 8
    await expect(project.maps.save('town', map)).rejects.toBeInstanceOf(ChangedOnDisk)
    expect(storage.file('maps/town.json')).toBe(townByHand)

    // Read again and held: saving works again.
    const again = await project.maps.load('town')
    expect(again.same).toBe(false)
    again.hold()
    await project.maps.save('town', again.value as GameMap)
    expect((parseMap('town', storage.file('maps/town.json')!)).actors).toHaveLength(1)
  })

  it('writes a file twice in a row, the second over the first (two layers added at once)', async () => {
    const storage = new MemoryStorage({ 'maps/town.json': townText })
    const project = new Project(storage)
    const loaded = await project.maps.load('town')
    loaded.hold()
    const map = loaded.value as GameMap
    const first = project.maps.save('town', { ...map, x: 8 })
    const second = project.maps.save('town', { ...map, x: 16 })
    await Promise.all([first, second])
    expect(parseMap('town', storage.file('maps/town.json')!).x).toBe(16)
    // Another app's change is still refused, after the queue as before it.
    storage.outside('maps/town.json', townByHand)
    await expect(project.maps.save('town', map)).rejects.toBeInstanceOf(ChangedOnDisk)
  })

  it('holds nothing by reading alone: what plays does not let a page write over a change', async () => {
    const storage = new MemoryStorage({ 'maps/town.json': townText })
    const project = new Project(storage)
    const loaded = await project.maps.load('town')
    loaded.hold()
    storage.outside('maps/town.json', townByHand)
    await project.maps.loadAll()
    await expect(project.maps.save('town', loaded.value as GameMap)).rejects.toBeInstanceOf(ChangedOnDisk)
  })

  it('writes a file no page read (a new one) whatever is there, and removes one only as it was read', async () => {
    const storage = new MemoryStorage({ 'maps/house.json': 'not seen', 'maps/town.json': townText })
    const project = new Project(storage)
    await project.maps.save('house', newMap('house', 8, 0, 4, 2))
    expect(storage.file('maps/house.json')).not.toBe('not seen')

    ;(await project.maps.load('town')).hold()
    storage.outside('maps/town.json', townByHand)
    await expect(project.maps.delete('town')).rejects.toBeInstanceOf(ChangedOnDisk)
    expect(storage.file('maps/town.json')).toBe(townByHand)
  })

  it('hears of what another app changes, not of its own saves', async () => {
    const storage = new MemoryStorage({ 'maps/town.json': townText })
    const project = new Project(storage)
    const heard: string[] = []
    project.onChange((path) => heard.push(path))
    const loaded = await project.maps.load('town')
    loaded.hold()
    await project.maps.save('town', { ...(loaded.value as GameMap), x: 8 })
    await new Promise((r) => setTimeout(r, 5))
    expect(heard).toEqual([])
    storage.outside('maps/town.json', townByHand)
    storage.outside('sprites/hero.png', 'png')
    storage.outside('maps/town.json', null)
    await new Promise((r) => setTimeout(r, 5))
    expect(heard).toEqual(['maps/town.json', 'sprites/hero.png', 'maps/town.json'])
  })

  it("hears of each file it holds in a group's folder that goes whole", async () => {
    const storage = new MemoryStorage({ 'maps/caves/deep.json': townText, 'maps/caves/lake.json': townText, 'maps/town.json': townText })
    const project = new Project(storage)
    for (const map of (await project.maps.loadAll()).values()) map.hold()
    const heard: string[] = []
    project.onChange((path) => heard.push(path))
    // Moved to the trash: the server says the folder's path, and nothing of what was in it.
    for (const name of ['deep', 'lake']) storage.files.delete(`maps/caves/${name}.json`)
    storage.outside('maps/caves', null)
    await new Promise((r) => setTimeout(r, 5))
    expect(heard).toEqual(['maps/caves/deep.json', 'maps/caves/lake.json', 'maps/caves'])
    expect((await project.maps.load('deep')).value).toBeNull()
    expect(project.groupAt('maps/deep')).toBe('')
  })

  it('counts the changes to what the code of the game runs with, by its pages or another app, its maps aside', async () => {
    const storage = new MemoryStorage({ 'maps/town.json': townText })
    const project = new Project(storage)
    let heard = 0
    project.onCodeChange(() => heard++)
    const loaded = await project.maps.load('town')
    loaded.hold()
    await project.maps.save('town', { ...(loaded.value as GameMap), x: 8 })
    expect(project.codeRevision).toBe(0)
    await project.sounds.save('jump', emptySound())
    expect(project.codeRevision).toBe(1)
    storage.outside('actors/hero.ts', 'export default 1')
    storage.outside('game.js', '')
    storage.outside('sprites/hero.png', 'png')
    storage.outside('maps/town.json', townByHand)
    storage.outside('songs/town.json', '{}')
    await new Promise((r) => setTimeout(r, 5))
    expect(project.codeRevision).toBe(5)
    expect(heard).toBe(5)
  })

  it('knows what each file is to the pages', () => {
    const project = new Project(new MemoryStorage())
    expect(project.kindOf('sprites/hero.png')).toEqual({ kind: 'item', name: 'hero' })
    expect(project.kindOf('sprites/hero.json')).toEqual({ kind: 'item', name: 'hero' })
    expect(project.kindOf('tiles/grass.json')).toEqual({ kind: 'item', name: 'tiles/grass' })
    expect(project.kindOf('fonts/tiny.png')).toEqual({ kind: 'item', name: 'fonts/tiny' })
    expect(project.kindOf('fonts/tiny.license.txt')).toBeNull()
    expect(project.kindOf('maps/town.json')).toEqual({ kind: 'map', name: 'town' })
    expect(project.kindOf('sounds/jump.json')).toEqual({ kind: 'sound', name: 'jump' })
    expect(project.kindOf('songs/town.json')).toEqual({ kind: 'song', name: 'town' })
    expect(project.kindOf('instruments/flute.wav')).toEqual({ kind: 'instrument', name: 'flute' })
    expect(project.kindOf('board.json')).toEqual({ kind: 'board' })
    expect(project.kindOf('palette.json')).toEqual({ kind: 'palette' })
    expect(project.kindOf('game.json')).toEqual({ kind: 'settings' })
    expect(project.kindOf('game.js')).toEqual({ kind: 'code' })
    expect(project.kindOf('actors/hero.ts')).toBeNull()
    expect(project.kindOf('maps/Bad Name.json')).toBeNull()
  })
})

describe('the autosave', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: number) => clearTimeout(t), addEventListener() {} })
    vi.stubGlobal('document', { addEventListener() {} })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  /** A page of maps, as the world page saves and reads them again. */
  async function page(files: Record<string, string>) {
    const storage = new MemoryStorage(files)
    const project = new Project(storage)
    const maps = new Map<string, GameMap>()
    const applied: { name: string; refused: boolean }[] = []
    let busy = false
    const autosave = new Autosave({
      save: (name) => () => project.maps.save('town', maps.get(name)!),
      reload: async (name, refused) => {
        const loaded = await project.maps.load(name)
        if (busy || (!refused && autosave.waiting(name))) return false
        if (loaded.same) return true
        const map = loaded.value
        if (map === null) maps.delete(name)
        else if (!(map instanceof Error)) maps.set(name, map)
        loaded.hold()
        applied.push({ name, refused })
        return true
      },
      status: () => {},
    })
    project.onChange((path) => {
      const file = project.kindOf(path)
      if (file?.kind === 'map') autosave.changed(file.name)
    })
    for (const [name, map] of await project.maps.loadAll()) {
      maps.set(name, map.value as GameMap)
      map.hold()
    }
    autosave.start()
    const edit = (name: string, x: number) => {
      maps.set(name, { ...maps.get(name)!, x })
      autosave.edited(name)
    }
    return { storage, maps, applied, autosave, edit, setBusy: (b: boolean) => (busy = b) }
  }

  it('saves a moment after the last edit, and does not read its own saves again', async () => {
    const p = await page({ 'maps/town.json': townText })
    p.edit('town', 6)
    p.edit('town', 8)
    await vi.advanceTimersByTimeAsync(399)
    expect(parseMap('town', p.storage.file('maps/town.json')!).x).toBe(0)
    await vi.advanceTimersByTimeAsync(500)
    expect(parseMap('town', p.storage.file('maps/town.json')!).x).toBe(8)
    expect(p.autosave.status).toBe('saved')
    expect(p.applied).toEqual([])
  })

  it('shows what another app wrote, and leaves the file as it wrote it', async () => {
    const p = await page({ 'maps/town.json': townText })
    p.storage.outside('maps/town.json', townByHand)
    p.storage.outside('maps/house.json', serializeMap(newMap('house', 8, 0, 4, 2)))
    await vi.advanceTimersByTimeAsync(100)
    expect(p.maps.get('town')!.actors).toHaveLength(1)
    expect(p.maps.has('house')).toBe(true)
    expect(p.storage.file('maps/town.json')).toBe(townByHand)
    p.storage.outside('maps/house.json', null)
    await vi.advanceTimersByTimeAsync(100)
    expect(p.maps.has('house')).toBe(false)
  })

  it('never writes over a change it has not seen: its save is refused, and the page reads the file again', async () => {
    const p = await page({ 'maps/town.json': townText })
    p.edit('town', 8)
    // Another app writes before the save, and the page has not heard of it yet.
    p.storage.files.set('maps/town.json', enc.encode(townByHand))
    await vi.advanceTimersByTimeAsync(1000)
    expect(p.storage.file('maps/town.json')).toBe(townByHand)
    expect(p.applied).toEqual([{ name: 'town', refused: true }])
    expect(p.maps.get('town')!.actors).toHaveLength(1)
    expect(p.autosave.status).toBe('saved')
    expect(p.autosave.waiting('town')).toBe(false)
  })

  it('reads a file changed while it was being edited once its save is done', async () => {
    const p = await page({ 'maps/town.json': townText })
    p.edit('town', 8)
    await vi.advanceTimersByTimeAsync(400)
    // Written after the editor's save: heard, then read.
    p.storage.outside('maps/town.json', townByHand)
    await vi.advanceTimersByTimeAsync(1000)
    expect(p.applied).toEqual([{ name: 'town', refused: false }])
    expect(p.maps.get('town')!.actors).toHaveLength(1)
  })

  it('waits for a stroke to end before reading again what it edits', async () => {
    const p = await page({ 'maps/town.json': townText })
    p.setBusy(true)
    p.storage.outside('maps/town.json', townByHand)
    await vi.advanceTimersByTimeAsync(2000)
    expect(p.applied).toEqual([])
    p.setBusy(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(p.applied).toEqual([{ name: 'town', refused: false }])
  })
})

describe('reloading a model', () => {
  it('a map: one step of undo, its actors selected stay selected', () => {
    const w = new World()
    const map = newMap('town', 0, 0, 4, 2)
    map.actors.push({ actor: 'hero', x: 8, y: 8, values: {} })
    w.maps.set('town', map)
    w.selection.add(map.actors[0])
    const edits: string[] = []
    w.onEdit = (n) => edits.push(n)
    const disk = { ...newMap('town', 0, 0, 8, 2), actors: [{ actor: 'hero', x: 16, y: 8, values: {} }] }
    w.reloadMap(disk)
    expect(w.maps.get('town')!.width).toBe(8)
    expect([...w.selection]).toEqual([disk.actors[0]])
    // Shown, not saved: the file is as the other app wrote it.
    expect(edits).toEqual([])
    w.undo()
    expect(w.maps.get('town')!.width).toBe(4)
    expect(edits).toEqual(['town'])
  })

  it('a sprite: one step of undo; board.json places the sprites, and keeps the places of the ones not there yet', () => {
    const ed = new Editor(['#000000', '#ffffff'])
    const hero = newSprite('hero', 4, 4)
    ed.addSprite(hero, 0, 0)
    const edits: string[] = []
    ed.onEdit = (n) => edits.push(n)
    const disk = newSprite('hero', 8, 4)
    disk.frames[0] = new Bitmap(8, 4)
    disk.frames[0].data[0] = 0xff0000ff
    ed.reloadSprite(disk)
    expect(ed.sprites.get('hero')!.sprite.frames[0].width).toBe(8)
    expect(ed.sprites.get('hero')!.sprite.meta.frameWidth).toBe(8)
    expect(edits).toEqual([])
    ed.undo()
    expect(ed.sprites.get('hero')!.sprite.frames[0].width).toBe(4)
    expect(edits).toEqual(['hero'])

    ed.placeAll(new Map([['hero', { x: 10, y: 20 }], ['slime', { x: 40, y: 0 }]]))
    expect(ed.rectOf('hero')).toMatchObject({ x: 10, y: 20 })
    expect(ed.boardFile().placements.get('slime')).toEqual({ x: 40, y: 0 })
  })

  it('a sound and a song: one step of undo each, in the very object the page keeps', () => {
    const sounds = new SoundEditor()
    const sound = emptySound()
    sounds.open('jump', sound)
    const next = { ...emptySound(), tempo: 60 }
    sounds.reloaded('jump', sound, next)
    expect(sound.tempo).toBe(60)
    sounds.undo()
    expect(sound.tempo).toBe(emptySound().tempo)

    const songs = new MusicEditor()
    const song = { tempo: 120, time: '4/4' as const, instruments: [] }
    songs.open('town', song)
    songs.reloaded('town', song, { ...song, tempo: 90 })
    expect(song.tempo).toBe(90)
    songs.undo()
    expect(song.tempo).toBe(120)
  })
})
