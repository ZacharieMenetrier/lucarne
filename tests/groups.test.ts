// Groups: folders on disk (sprites/farm/, server/layout.mjs), nothing at all in the game, and in
// the editor frames on the board (pixels/groups.ts) or, elsewhere, only folders of a list (grouping.ts).

import { describe, expect, it, vi } from 'vitest'
import { Editor } from '../editor/src/pixels/editor'
import { deletionOf } from '../editor/src/pixels/deletion'
import { Groups, deletionQuestion, typedIn } from '../editor/src/grouping'
import { packSquare } from '../editor/src/pixels/pack'
import { Picked } from '../editor/src/picked'
import { overlaps } from '../editor/src/layout'
import { Project } from '../editor/src/project'
import { newSprite } from '../editor/src/sprite'
import { groupIn, isEditorFile, sameNameError, withoutGroup } from '../server/layout.mjs'
import { emptySound, serializeSound } from '../runtime/sound/sfx'
import { MemoryStorage } from './memory'

vi.mock('../editor/src/dialog', () => ({ toast: vi.fn() }))

const at = (x: number, y: number) => ({ x, y, shift: false, alt: false })

/** Three sprites of 8 × 8 in a row, 8 apart, the Move tool in hand. */
function board() {
  const ed = new Editor(['#ff0000'])
  for (const [i, name] of ['cow', 'hen', 'pig'].entries()) ed.addSprite(newSprite(name, 8, 8), i * 16, 0)
  ed.setTool('move')
  return ed
}

function drag(ed: Editor, from: [number, number], to: [number, number]) {
  ed.down(at(...from))
  ed.move(at(...to))
  ed.up(at(...to))
}

const groups = (ed: Editor) => Object.fromEntries([...ed.sprites].map(([name, pl]) => [name, pl.group]))

describe('groups on the board', () => {
  it('are drawn on the empty board, around what is there', () => {
    const ed = board()
    const drawn = vi.fn()
    ed.onDraft = drawn
    drag(ed, [-4, -4], [28, 12])
    expect(drawn).toHaveBeenCalledWith({ x: -4, y: -4, w: 33, h: 17 })
    ed.addGroup('farm', { x: -4, y: -4, w: 32, h: 16 })
    expect(groups(ed)).toEqual({ cow: 'farm', hen: 'farm', pig: '' })
    // Nothing inside moved.
    expect(ed.rectOf('hen')).toEqual({ x: 16, y: 0, w: 8, h: 8 })
    ed.undo()
    expect(ed.groups.size).toBe(0)
    expect(groups(ed)).toEqual({ cow: '', hen: '', pig: '' })
    ed.redo()
    expect(groups(ed)).toEqual({ cow: 'farm', hen: 'farm', pig: '' })
  })

  it('draws none on a click', () => {
    const ed = board()
    ed.onDraft = vi.fn()
    drag(ed, [60, 60], [61, 61])
    expect(ed.onDraft).not.toHaveBeenCalled()
    expect(ed.draft).toBeNull()
  })

  it('take what is dropped with its middle in the frame, and let go of what is dragged out', () => {
    const ed = board()
    ed.addGroup('farm', { x: -4, y: 20, w: 40, h: 20 })
    // The cow is dropped half over the edge: it is put inside.
    drag(ed, [4, 4], [4, 24])
    expect(groups(ed).cow).toBe('farm')
    expect(ed.rectOf('cow')).toEqual({ x: 0, y: 20, w: 8, h: 8 })
    ed.undo()
    expect(groups(ed).cow).toBe('')
    ed.redo()
    drag(ed, [4, 24], [4, 60])
    expect(groups(ed).cow).toBe('')
  })

  it('refuse what there is no room for: it goes beside', () => {
    const ed = board()
    ed.addGroup('farm', { x: 0, y: 20, w: 10, h: 10 })
    drag(ed, [4, 4], [4, 24])
    expect(groups(ed).cow).toBe('farm')
    const said = vi.fn()
    ed.onMessage = said
    drag(ed, [20, 4], [5, 26])
    expect(said).toHaveBeenCalledOnce()
    expect(groups(ed).hen).toBe('')
    expect(overlaps(ed.rectOf('hen')!, ed.groups.get('farm')!)).toBe(false)
  })

  it('move with all they hold, and stop beside the others', () => {
    const ed = board()
    ed.addGroup('farm', { x: -2, y: -2, w: 30, h: 12 })
    drag(ed, [12, 4], [22, 4])
    const frame = ed.groups.get('farm')!
    expect(overlaps(frame, ed.rectOf('pig')!)).toBe(false)
    // The cow and the hen are where they were in it.
    expect(ed.rectOf('cow')).toMatchObject({ x: frame.x + 2, y: frame.y + 2 })
    expect(ed.rectOf('hen')).toMatchObject({ x: frame.x + 18, y: frame.y + 2 })
    ed.undo()
    expect(ed.rectOf('cow')).toMatchObject({ x: 0, y: 0 })
    expect(ed.groups.get('farm')).toEqual({ x: -2, y: -2, w: 30, h: 12 })
  })

  it('are resized by a corner: never past what they hold, and taking what they come over', () => {
    const ed = board()
    ed.addGroup('farm', { x: -2, y: -2, w: 30, h: 12 })
    ed.startResize('#farm', 'se', at(28, 10))
    ed.move(at(0, 0))
    ed.up(at(0, 0))
    expect(ed.groups.get('farm')).toEqual({ x: -2, y: -2, w: 26, h: 10 })
    ed.startResize('#farm', 'se', at(24, 8))
    ed.move(at(50, 8))
    ed.up(at(50, 8))
    expect(groups(ed).pig).toBe('farm')
  })

  it('grow with a sprite made larger in them, pushing the rest away', () => {
    const ed = board()
    ed.addGroup('farm', { x: 0, y: 0, w: 28, h: 8 })
    ed.activate('hen')
    ed.resize(24, 24, 0, 0)
    expect(ed.groups.get('farm')).toMatchObject({ w: 40, h: 24 })
    expect(groups(ed)).toEqual({ cow: 'farm', hen: 'farm', pig: '' })
    expect(overlaps(ed.rectOf('pig')!, ed.groups.get('farm')!)).toBe(false)
  })

  it('take several at once, and grow when they have no room left', () => {
    const ed = board()
    for (let i = 0; i < 20; i++) ed.addSprite(newSprite(`egg-${i}`, 8, 8), i * 16, 100)
    ed.addGroup('farm', { x: 0, y: 40, w: 40, h: 24 })
    ed.addGroup('barn', { x: 0, y: 66, w: 40, h: 10 })
    const before = ed.boardFile()
    const names = ['cow', 'pig', ...Array.from({ length: 20 }, (_, i) => `egg-${i}`)]
    ed.moveToGroup(names, 'farm')
    const frame = ed.groups.get('farm')!
    expect(frame).toMatchObject({ x: 0, y: 40, w: 40 })
    for (const n of names) {
      const r = ed.rectOf(n)!
      expect(r.x >= frame.x && r.y >= frame.y && r.x + r.w <= frame.x + frame.w && r.y + r.h <= frame.y + frame.h, n).toBe(true)
      expect(names.some((o) => o !== n && overlaps(ed.rectOf(o)!, r)), n).toBe(false)
    }
    // The other group moved out of its way.
    expect(overlaps(ed.groups.get('barn')!, frame)).toBe(false)
    expect(groups(ed)).toMatchObject({ cow: 'farm', hen: '', 'egg-19': 'farm' })
    ed.undo()
    expect(ed.boardFile()).toEqual(before)
    expect(groups(ed).cow).toBe('')
    ed.redo()
    ed.moveToGroup(['cow', 'pig'], '')
    expect(groups(ed)).toMatchObject({ cow: '', pig: '', 'egg-0': 'farm' })
    expect(overlaps(ed.rectOf('cow')!, ed.groups.get('farm')!)).toBe(false)
  })

  it('leave everything in place once taken away', () => {
    const ed = board()
    ed.addGroup('farm', { x: -2, y: -2, w: 30, h: 12 })
    ed.ungroup('farm')
    expect(groups(ed)).toEqual({ cow: '', hen: '', pig: '' })
    expect(ed.rectOf('hen')).toEqual({ x: 16, y: 0, w: 8, h: 8 })
    ed.undo()
    expect(groups(ed).hen).toBe('farm')
  })

  it('keep their undo once renamed, even named as a sprite', () => {
    const ed = board()
    ed.addGroup('farm', { x: -2, y: -2, w: 30, h: 12 })
    ed.renameGroup('farm', 'cow')
    expect(groups(ed)).toEqual({ cow: 'cow', hen: 'cow', pig: '' })
    ed.removeSprite('cow')
    ed.undo()
    expect(ed.groups.size).toBe(0)
    expect(groups(ed)).toEqual({ hen: '', pig: '' })
  })

  it('put something new in the group it is made over, while there is room', () => {
    const ed = board()
    ed.addGroup('barn', { x: 100, y: 0, w: 40, h: 40 })
    expect(ed.newSpot(8, 8, { x: 110, y: 10 })).toEqual({ x: 110, y: 10 })
    const beside = ed.newSpot(64, 64, { x: 90, y: 0 })
    expect(overlaps({ ...beside, w: 64, h: 64 }, ed.groups.get('barn')!)).toBe(false)
  })

  it('follow the folders: a new one gets a frame, what is far from its frame goes in it', () => {
    const ed = board()
    // The cow and the pig, with the hen between them.
    const folders: Record<string, string> = { cow: 'farm', pig: 'farm' }
    expect(ed.adoptGroups((n) => folders[n] ?? '')).toBe(true)
    expect(groups(ed)).toEqual({ cow: 'farm', hen: '', pig: 'farm' })
    expect(ed.rectOf('hen')).toEqual({ x: 16, y: 0, w: 8, h: 8 })
    folders.hen = 'farm'
    ed.adoptGroups((n) => folders[n] ?? '')
    const frame = ed.groups.get('farm')!
    const hen = ed.rectOf('hen')!
    expect(hen.x >= frame.x && hen.y >= frame.y && hen.x + 8 <= frame.x + frame.w && hen.y + 8 <= frame.y + frame.h).toBe(true)
    expect(['cow', 'pig'].some((n) => overlaps(ed.rectOf(n)!, hen))).toBe(false)
    // As the folders say already: nothing moves.
    expect(ed.adoptGroups((n) => folders[n] ?? '')).toBe(false)
  })
})

describe('a group packed again', () => {
  /** What the places take, their fill, and whether two are closer than `gap`. */
  function measure(blocks: { name: string; w: number; h: number }[], gap: number) {
    const places = packSquare(blocks, gap)
    const rects = blocks.map((b) => ({ ...places.get(b.name)!, w: b.w, h: b.h }))
    const close = rects.some((r, i) => rects.some((o, j) => j > i && overlaps({ ...r, w: r.w + gap, h: r.h + gap }, { ...o, w: o.w + gap, h: o.h + gap })))
    const w = Math.max(...rects.map((r) => r.x + r.w))
    const h = Math.max(...rects.map((r) => r.y + r.h))
    return { w, h, close, fill: blocks.reduce((sum, b) => sum + (b.w + gap) * (b.h + gap), 0) / ((w + gap) * (h + gap)) }
  }

  it('lays sprites of one size out as a grid', () => {
    const blocks = Array.from({ length: 9 }, (_, i) => ({ name: `s${i}`, w: 16, h: 16 }))
    expect(measure(blocks, 4)).toEqual({ w: 56, h: 56, close: false, fill: 1 })
    // By name, row after row.
    expect(packSquare(blocks, 4).get('s4')).toEqual({ x: 20, y: 20 })
  })

  it('fills a square nearly whole with sprites of all sizes, in a moment', () => {
    // A large game's: always the same ones.
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const blocks = Array.from({ length: 300 }, (_, i) => ({ name: `s${i}`, w: 8 + random(40), h: 8 + random(56) }))
    const start = performance.now()
    const m = measure(blocks, 4)
    expect(performance.now() - start).toBeLessThan(2000)
    expect(m.close).toBe(false)
    expect(m.fill).toBeGreaterThan(0.9)
    expect(Math.min(m.w, m.h) / Math.max(m.w, m.h)).toBeGreaterThan(0.9)
  })

  it('puts the small ones beside a long one, and packs nothing as nothing', () => {
    const m = measure([{ name: 'long', w: 100, h: 8 }, ...Array.from({ length: 6 }, (_, i) => ({ name: `s${i}`, w: 8, h: 8 }))], 4)
    expect(m).toMatchObject({ w: 100, h: 20, close: false })
    expect(packSquare([], 4).size).toBe(0)
  })

  it('keeps its corner, fits its frame, pushes the others away, in one step of undo', () => {
    const ed = board()
    ed.addGroup('farm', { x: -4, y: -4, w: 100, h: 14 })
    ed.addGroup('barn', { x: -4, y: 11, w: 20, h: 20 })
    const before = ed.boardFile()
    ed.repackGroup('farm')
    // Three of 8 × 8: two rows, 4 apart and 4 from the frame.
    expect(ed.groups.get('farm')).toEqual({ x: -4, y: -4, w: 28, h: 28 })
    expect(ed.rectOf('cow')).toMatchObject({ x: 0, y: 0 })
    expect(groups(ed)).toEqual({ cow: 'farm', hen: 'farm', pig: 'farm' })
    expect(overlaps(ed.groups.get('barn')!, ed.groups.get('farm')!)).toBe(false)
    ed.undo()
    expect(ed.boardFile()).toEqual(before)
  })
})

describe('rows selected in the list', () => {
  const rows = ['a', 'b', 'c', 'd', 'e']
  const picked = (p: Picked) => [...p.names].sort().join('')

  it('one by one with ⌘, never none', () => {
    const p = new Picked()
    p.one('a')
    p.toggle('c')
    expect(picked(p)).toBe('ac')
    p.toggle('a')
    p.toggle('c')
    expect(picked(p)).toBe('c')
  })

  it('all up to one with ⇧, from the last one clicked, both ways', () => {
    const p = new Picked()
    p.one('c')
    p.upTo('e', rows)
    expect(picked(p)).toBe('cde')
    p.upTo('a', rows)
    expect(picked(p)).toBe('abc')
    // The first one is not shown any more.
    p.upTo('d', ['b', 'd'])
    expect(picked(p)).toBe('d')
  })
})

describe('deleting what is selected', () => {
  const maps: Record<string, string[]> = { cow: ['town'], 'tiles/mud': ['town', 'farm'] }
  const ask = (...names: string[]) => deletionOf(names, (n) => maps[n] ?? [])

  it('asks once for all, and says how many', () => {
    expect(ask('hen').title).toBe('Delete sprite')
    const d = ask('hen', 'pig', 'fonts/tiny')
    expect(d).toMatchObject({ title: 'Delete 3 items', remove: ['hen', 'pig', 'fonts/tiny'] })
    expect(d.message).toContain('“hen”, “pig”, “tiny” will be deleted')
    expect(ask(...Array.from({ length: 20 }, (_, i) => `egg-${i}`)).message).toContain('“egg-6” and 13 more will')
  })

  it('keeps what the maps use, and names it', () => {
    const d = ask('hen', 'cow', 'tiles/mud')
    expect(d.remove).toEqual(['hen'])
    expect(d.message).toContain('Not deleted: “cow”, “mud”: used by the maps “farm”, “town”')
    expect(ask('cow').remove).toEqual([])
    expect(ask('cow').title).toBe('Sprite in use')
    expect(ask('cow', 'tiles/mud')).toMatchObject({ title: '2 items in use', remove: [] })
  })
})

describe('deleting groups', () => {
  const maps: Record<string, string[]> = { cow: ['town'] }
  const ask = (names: string[], groups: Record<string, string[]>) => deletionOf(names, (n) => maps[n] ?? [], new Map(Object.entries(groups)))

  it('takes what they hold', () => {
    expect(ask([], { farm: ['hen', 'pig'] })).toMatchObject({ title: 'Delete group', remove: ['hen', 'pig'], groups: ['farm'] })
    // One selected with its group counts once.
    const d = ask(['hen', 'bat'], { farm: ['hen', 'pig'], barn: [] })
    expect(d).toMatchObject({ title: 'Delete 3 items', remove: ['hen', 'bat', 'pig'], groups: ['farm', 'barn'] })
    expect(d.message).toContain('from the game folder, with the groups “farm”, “barn”.')
    expect(ask([], { barn: [] })).toMatchObject({ remove: [], groups: ['barn'] })
  })

  it('keeps those that hold something the maps use', () => {
    const d = ask([], { farm: ['cow', 'hen'] })
    expect(d).toMatchObject({ title: 'Delete 1 item', remove: ['hen'], groups: [] })
    expect(d.message).toContain('Not deleted: “cow”')
    expect(ask([], { farm: ['cow'] })).toMatchObject({ title: '1 item in use', remove: [], groups: [] })
  })
})

describe('making something in a group', () => {
  it('goes in the group selected, or in one typed, one level deep', () => {
    expect(typedIn('', 'cow')).toEqual({ group: '', name: 'cow' })
    expect(typedIn('', 'farm/cow')).toEqual({ group: 'farm', name: 'cow' })
    // Not a name: what is typed is refused.
    expect(typedIn('farm', 'barn/cow')).toEqual({ group: 'farm', name: 'barn/cow' })
    expect(typedIn('', 'farm/barn/cow')).toEqual({ group: 'farm', name: 'barn/cow' })
  })

  it('makes a full group larger, and stays out of the groups when in none', () => {
    const ed = board()
    ed.addGroup('farm', { x: -2, y: -2, w: 12, h: 12 })
    ed.addTo(newSprite('ox', 32, 32), 'farm', { x: 0, y: 0 })
    expect(groups(ed)).toEqual({ cow: 'farm', hen: '', pig: '', ox: 'farm' })
    expect(overlaps(ed.rectOf('ox')!, ed.rectOf('cow')!)).toBe(false)
    // Its files are to go there with the board.
    expect(ed.toFile().get('ox')).toBe('farm')
    ed.addTo(newSprite('bat', 8, 8), '', { x: 0, y: 0 })
    expect(groups(ed).bat).toBe('')
  })
})

describe('files moved here and by another app', () => {
  it('moves only the files of what was moved here', () => {
    const ed = board()
    ed.addGroup('farm', { x: -2, y: -2, w: 30, h: 12 })
    const moved = ed.toFile()
    expect(moved).toEqual(new Map([['cow', 'farm'], ['hen', 'farm']]))
    ed.filed(moved)
    expect(ed.toFile().size).toBe(0)
    // Its renamed files start in no group.
    ed.renameSprite('cow', 'ox')
    expect(ed.toFile()).toEqual(new Map([['ox', 'farm']]))
  })

  it('follows several files moved at once, heard one after the other', () => {
    const ed = board()
    expect(ed.adoptGroup('cow', 'farm')).toBe(true)
    // The board is to be saved now, and the pig's files are not heard of yet: they stay there.
    expect(ed.toFile().size).toBe(0)
    expect(ed.adoptGroup('pig', 'farm')).toBe(true)
    expect(groups(ed)).toEqual({ cow: 'farm', hen: '', pig: 'farm' })
    expect(ed.toFile().size).toBe(0)
  })

  it('keeps what was moved here and is not saved yet', () => {
    const ed = board()
    ed.addGroup('farm', { x: -2, y: -2, w: 10, h: 12 })
    expect(ed.adoptGroup('cow', 'zoo')).toBe(false)
    expect(ed.toFile()).toEqual(new Map([['cow', 'farm']]))
  })
})

describe('groups on disk', () => {
  const cow = { 'sprites/cow.json': '{"version":1,"frameWidth":8,"frameHeight":8,"frames":[{"duration":100}]}', 'sprites/cow.png': 'art', 'sprites/cow.license.txt': 'CC0' }

  it('are folders of what goes in groups only, one level deep', () => {
    expect(groupIn('sprites/farm/cow.png')).toBe('farm')
    expect(withoutGroup('tiles/farm/mud.png')).toBe('tiles/mud.png')
    for (const path of ['sprites/cow.png', 'sprites/a/b/cow.png', 'instruments/farm/flute.wav', 'sprites/My Farm/cow.png']) expect(withoutGroup(path)).toBe(path)
    expect(isEditorFile('sprites/farm/cow.png')).toBe(true)
    expect(isEditorFile('sprites/a/b/cow.png')).toBe(false)
    expect(isEditorFile('instruments/farm/flute.wav')).toBe(false)
    for (const path of ['maps/farm/town.json', 'songs/farm/town.json', 'sounds/farm/moo.license.txt']) expect(isEditorFile(path)).toBe(true)
  })

  it("are a shader's folders too, at any depth: its name is its file's alone", async () => {
    expect(withoutGroup('shaders/ui/deep/glow.glsl')).toBe('shaders/glow.glsl')
    expect(isEditorFile('shaders/ui/deep/glow.glsl')).toBe(true)
    const project = new Project(new MemoryStorage({ 'shaders/smoke.glsl': 'a', 'shaders/ui/deep/glow.glsl': 'b', 'shaders/ui/smoke.glsl': 'twin' }))
    expect(await project.loadShaders()).toEqual([
      { name: 'glow', source: 'b', file: 'shaders/ui/deep/glow.glsl' },
      { name: 'smoke', source: 'a', file: 'shaders/smoke.glsl' },
    ])
  })

  it('move the files, license included, and change no name', async () => {
    const storage = new MemoryStorage(cow)
    const project = new Project(storage)
    await project.readBoard()
    await project.moveToGroups(new Map([['cow', 'farm']]))
    expect(Object.keys(storage.text()).sort()).toEqual(['sprites/farm/cow.json', 'sprites/farm/cow.license.txt', 'sprites/farm/cow.png'])
    expect([...(await project.readBoard()).keys()]).toEqual(['cow'])
    // Another page (Play) reads them there.
    const other = new Project(storage)
    expect([...(await other.readBoard()).keys()]).toEqual(['cow'])
    expect(other.groupOf('cow')).toBe('farm')
    await project.moveToGroups(new Map([['cow', '']]))
    expect(storage.text()).toEqual(cow)
    await project.moveToGroups(new Map([['cow', 'farm']]))
    await project.deleteSprite('cow')
    expect(storage.text()).toEqual({})
  })

  it("take a font's characters with it: it is read, saved and deleted there", async () => {
    const files = { 'fonts/latin.png': 'art', 'fonts/latin.json': '{ "characters": "ąć" }' }
    const storage = new MemoryStorage(files)
    const project = new Project(storage)
    await project.readBoard()
    await project.moveToGroups(new Map([['fonts/latin', 'menu']]))
    expect(Object.keys(storage.text()).sort()).toEqual(['fonts/menu/latin.json', 'fonts/menu/latin.png'])
    const other = new Project(storage)
    expect((await other.readBoard()).get('fonts/latin')!.value.json).toBe(files['fonts/latin.json'])
    expect((await other.loadSprite('fonts/latin')).value!.json).toBe(files['fonts/latin.json'])
    await project.deleteSprite('fonts/latin')
    expect(storage.text()).toEqual({})
  })

  it('a sprite deleted while its files move to a group is gone from both places', async () => {
    const storage = new MemoryStorage(cow)
    const project = new Project(storage)
    await project.readBoard()
    // Deleted once the first file is on its way there: a write takes a moment, as on a disk.
    const write = storage.write.bind(storage)
    let deleted: Promise<void> | undefined
    storage.write = async (...args) => {
      deleted ??= project.deleteSprite('cow')
      await new Promise((r) => setTimeout(r, 2))
      return write(...args)
    }
    await project.moveToGroups(new Map([['cow', 'farm']]))
    await deleted
    expect(storage.text()).toEqual({})
  })

  it('keep what another app changed while it moved', async () => {
    const storage = new MemoryStorage(cow)
    const project = new Project(storage)
    ;(await project.readBoard()).get('cow')!.hold()
    storage.outside('sprites/cow.png', 'new art')
    await project.moveToGroups(new Map([['cow', 'farm']]))
    expect(storage.file('sprites/farm/cow.png')).toBe('new art')
    // The page still has it to read.
    expect((await project.loadSprite('cow')).same).toBe(false)
  })

  it('never write over a file of that name in the group', async () => {
    const storage = new MemoryStorage({ ...cow, 'sprites/farm/cow.png': 'another cow' })
    const project = new Project(storage)
    await project.readBoard()
    expect(project.twice).toContain('sprites/cow.png and sprites/farm/cow.png have the same name')
    expect(project.groupOf('cow')).toBe('')
    await expect(project.moveToGroups(new Map([['cow', 'farm']]))).rejects.toThrow('is there already')
    expect(storage.file('sprites/farm/cow.png')).toBe('another cow')
    expect(storage.file('sprites/cow.png')).toBe('art')
  })

  it('are found again when another app moves a file', async () => {
    const storage = new MemoryStorage(cow)
    const project = new Project(storage)
    ;(await project.readBoard()).get('cow')!.hold()
    for (const [path, text] of Object.entries(cow)) {
      storage.outside(path, null)
      storage.outside(path.replace('/', '/farm/'), text)
    }
    const loaded = await project.loadSprite('cow')
    expect(loaded.value).not.toBeNull()
    expect(project.groupOf('cow')).toBe('farm')
  })

  it('refuse two files of one name', () => {
    expect(sameNameError(['sprites/cow.png', 'tiles/farm/cow.png', 'sprites/farm/hen.png'])).toBeNull()
    expect(sameNameError(['sprites/a/cow.png', 'sprites/b/cow.png'])).toContain('sprites/a/cow.png and sprites/b/cow.png')
    expect(sameNameError(['maps/a/town.json', 'maps/town.license.txt', 'songs/town.json'])).toBeNull()
    expect(sameNameError(['maps/town.json', 'maps/a/town.json'])).toContain('maps/town.json and maps/a/town.json')
  })
})

describe('groups of maps, songs and sounds', () => {
  const sound = serializeSound(emptySound())
  const other = serializeSound({ ...emptySound(), tempo: 10 })
  const files = { 'sounds/jump.json': sound, 'sounds/farm/moo.json': sound, 'sounds/farm/moo.license.txt': 'CC0' }
  const saved = (storage: MemoryStorage) => Object.keys(storage.text()).sort()

  it('are read by their names alone, and saved where they are', async () => {
    const storage = new MemoryStorage(files)
    const project = new Project(storage)
    const sounds = await project.sounds.loadAll()
    expect([...sounds.keys()]).toEqual(['jump', 'moo'])
    for (const s of sounds.values()) s.hold()
    expect(project.groupAt('sounds/moo')).toBe('farm')
    await project.sounds.save('moo', { ...emptySound(), tempo: 10 })
    expect(storage.file('sounds/farm/moo.json')).toBe(other)
    // A new one goes where it is asked.
    project.putIn('sounds/baa', 'farm')
    await project.sounds.save('baa', emptySound())
    await project.copyLicense('sounds/moo', 'sounds/baa')
    expect(saved(storage)).toEqual(['sounds/farm/baa.json', 'sounds/farm/baa.license.txt', 'sounds/farm/moo.json', 'sounds/farm/moo.license.txt', 'sounds/jump.json'])
    await project.sounds.delete('moo')
    await project.sounds.delete('baa')
    expect(saved(storage)).toEqual(['sounds/jump.json'])
    // Its name is free, in no group.
    await project.sounds.save('moo', emptySound())
    expect(saved(storage)).toEqual(['sounds/jump.json', 'sounds/moo.json'])
  })

  it('keep a change saved while they move', async () => {
    const storage = new MemoryStorage(files)
    const project = new Project(storage)
    for (const s of (await project.sounds.loadAll()).values()) s.hold()
    const slow = { ...emptySound(), tempo: 10 as const }
    const before = project.sounds.save('jump', slow)
    const moving = project.moveFiles(new Map([['sounds/jump', 'farm'], ['sounds/moo', '']]))
    const during = project.sounds.save('moo', slow)
    await Promise.all([before, moving, during])
    expect(saved(storage)).toEqual(['sounds/farm/jump.json', 'sounds/moo.json', 'sounds/moo.license.txt'])
    expect(storage.file('sounds/farm/jump.json')).toBe(other)
    expect(storage.file('sounds/moo.json')).toBe(other)
  })

  it('follow a file another app moves: only its place is new', async () => {
    const storage = new MemoryStorage(files)
    const project = new Project(storage)
    for (const s of (await project.sounds.loadAll()).values()) s.hold()
    const heard = vi.fn()
    project.onGroups(heard)
    project.onChange(() => {})
    storage.outside('sounds/jump.json', null)
    storage.outside('sounds/zoo/jump.json', sound)
    await new Promise((r) => setTimeout(r, 5))
    expect(project.groupAt('sounds/jump')).toBe('zoo')
    expect(heard).toHaveBeenCalled()
    expect((await project.sounds.load('jump')).same).toBe(true)
    // Not heard of yet, it is looked for.
    storage.files.delete('sounds/zoo/jump.json')
    storage.files.set('sounds/jump.json', new TextEncoder().encode(other))
    const loaded = await project.sounds.load('jump')
    expect([loaded.same, project.groupAt('sounds/jump')]).toEqual([false, ''])
    storage.files.delete('sounds/jump.json')
    expect((await project.sounds.load('jump')).value).toBeNull()
  })

  it('say when two have one name, whichever folder they are in', async () => {
    const project = new Project(new MemoryStorage({ ...files, 'sounds/moo.json': other }))
    const sounds = await project.sounds.loadAll()
    expect(project.twice).toContain('sounds/moo.json and sounds/farm/moo.json have the same name')
    expect(sounds.get('moo')!.value).toMatchObject({ tempo: 10 })
    await project.readBoard()
    expect(project.twice).toContain('sounds/moo.json')
  })

  it('stay in the list when emptied there, and go with their files otherwise', () => {
    const at = new Map([['moo', 'farm'], ['jump', ''], ['jump10', ''], ['jump2', '']])
    const groups = new Groups(() => at.keys(), (name) => at.get(name)!, 'kept')
    expect(groups.all()).toEqual(new Map([['farm', ['moo']], ['', ['jump', 'jump2', 'jump10']]]))
    groups.keep('zoo')
    expect([...groups.all().keys()]).toEqual(['farm', 'zoo', ''])
    at.set('moo', 'zoo')
    expect([...groups.all().keys()]).toEqual(['zoo', ''])
    // Its files gone with another app, so is it.
    at.set('moo', '')
    expect([...groups.all().keys()]).toEqual([''])
    groups.keep('zoo')
    groups.forget('zoo')
    expect(groups.has('zoo')).toBe(false)
  })

  it('ask before they are deleted with what they hold', () => {
    expect(deletionQuestion('song', ['town'])).toMatchObject({ title: 'Delete song', message: expect.stringContaining('“town” will be deleted from the game folder. ') })
    expect(deletionQuestion('map', ['a', 'b'], ['caves'])).toMatchObject({ title: 'Delete 2 maps', message: expect.stringContaining('“a”, “b” will be deleted from the game folder, with the group “caves”.') })
  })
})
