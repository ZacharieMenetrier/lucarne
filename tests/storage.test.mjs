// The editor's storages (editor/src/storage.ts): the local server, the browser's own files, and
// the one in memory that the editor's other tests run on. One contract, checked on the three: a
// test that passes on the one in memory says something of the real ones.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChangedOnDisk, openStorage, readText, versionOf } from '../editor/src/storage.ts'
import { serveGame } from './gameserver.mjs'
import { MemoryStorage } from './memory.ts'

afterEach(() => vi.unstubAllGlobals())

const bytes = (text) => new TextEncoder().encode(text)

/** A folder of the browser's private file system, in memory, refusing what a browser refuses. */
class FakeFolder {
  kind = 'directory'
  held = new Map()

  async getDirectoryHandle(name, { create = false } = {}) {
    return this.get(name, 'directory', create && (() => new FakeFolder()))
  }

  async getFileHandle(name, { create = false } = {}) {
    return this.get(name, 'file', create && (() => new FakeFile()))
  }

  async removeEntry(name) {
    const entry = this.held.get(name)
    if (!entry) throw new DOMException('not there', 'NotFoundError')
    if (entry.held?.size) throw new DOMException('not empty', 'InvalidModificationError')
    this.held.delete(name)
  }

  async *entries() {
    yield* this.held
  }

  get(name, kind, make) {
    if (!this.held.has(name) && make) this.held.set(name, make())
    const entry = this.held.get(name)
    if (!entry) throw new DOMException('not there', 'NotFoundError')
    if (entry.kind !== kind) throw new DOMException(`not a ${kind}`, 'TypeMismatchError')
    return entry
  }
}

class FakeFile {
  kind = 'file'
  data = new Uint8Array()

  async getFile() {
    return new Blob([this.data])
  }

  async createWritable() {
    let next = null
    // As in a browser: the file is as it was until it is closed.
    return { write: async (data) => (next = data.slice()), close: async () => (this.data = next) }
  }
}

/** The storage the editor opens at this address, in a browser with an empty private file system. */
function openAt(search, fetched) {
  const top = new FakeFolder()
  vi.stubGlobal('location', { search })
  vi.stubGlobal('window', { isSecureContext: true })
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => top, persist: async () => true } })
  vi.stubGlobal('fetch', fetched)
  return openStorage()
}

const noServer = async () => {
  throw new TypeError('Failed to fetch')
}

const storages = {
  memory: async () => new MemoryStorage(),
  server: async () => {
    const { url } = await serveGame()
    const { fetch } = globalThis
    return openAt('', (path, init) => fetch(path.replace('/__lucarne', url), init))
  },
  opfs: () => openAt('?storage=opfs', noServer),
}

describe.each(Object.entries(storages))('the storage: %s', (_, open) => {
  it('gives back what it was given, byte for byte, and null for no file', async () => {
    const storage = await open()
    const png = Uint8Array.from({ length: 256 }, (_, i) => i)
    await storage.write('sprites/farm/cow.png', png)
    await storage.write('game.json', bytes('{"a":"é"}'))
    await storage.write('sounds/empty.json', new Uint8Array())
    expect([...(await storage.read('sprites/farm/cow.png'))]).toEqual([...png])
    expect(await readText(storage, 'game.json')).toBe('{"a":"é"}')
    expect((await storage.read('sounds/empty.json')).length).toBe(0)
    await storage.write('game.json', bytes('{}'))
    expect(await readText(storage, 'game.json')).toBe('{}')
    expect(await storage.read('sprites/none.png')).toBeNull()
    expect(await storage.read('none/none.png')).toBeNull()
  })

  it("lists a folder's own files, then those of its groups, and reads them all in that order", async () => {
    const storage = await open()
    const files = ['game.json', 'sprites/zebra.png', 'sprites/ant.png', 'sprites/farm/pig.png', 'sprites/farm/cow.png', 'sprites/cave/bat.png', 'sprites/farm/old/cow.png', 'sprites/My Farm/hen.png', 'instruments/a/b.wav']
    for (const file of files) await storage.write(file, bytes(file))
    const sprites = ['ant.png', 'zebra.png', 'cave/bat.png', 'farm/cow.png', 'farm/pig.png']
    expect(await storage.list('sprites')).toEqual(sprites)
    const all = await storage.readAll('sprites')
    expect([...all].map(([name, data]) => [name, new TextDecoder().decode(data)])).toEqual(sprites.map((n) => [n, `sprites/${n}`]))
    expect(await storage.list('')).toEqual(['game.json'])
    // No group in a folder that has none, nothing in one that is not there.
    expect(await storage.list('instruments')).toEqual([])
    expect(await storage.list('maps')).toEqual([])
    expect((await storage.readAll('maps')).size).toBe(0)
  })

  it('lists the shaders in folders of any depth', async () => {
    const storage = await open()
    for (const file of ['shaders/water/deep/ripple.glsl', 'shaders/water/foam.glsl', 'shaders/glow.glsl']) await storage.write(file, bytes('x'))
    expect(await storage.list('shaders')).toEqual(['glow.glsl', 'water/deep/ripple.glsl', 'water/foam.glsl'])
  })

  it('writes and removes only over the version it is told it replaces', async () => {
    const storage = await open()
    const [one, two, three] = ['1', '2', '3'].map(bytes)
    await storage.write('maps/town.json', one, null)
    await expect(storage.write('maps/town.json', two, null)).rejects.toThrow(ChangedOnDisk)
    await expect(storage.write('maps/town.json', two, versionOf(two))).rejects.toThrow('maps/town.json changed on disk')
    await expect(storage.remove('maps/town.json', versionOf(two))).rejects.toThrow(ChangedOnDisk)
    await expect(storage.write('maps/gone.json', two, versionOf(one))).rejects.toThrow(ChangedOnDisk)
    expect(await readText(storage, 'maps/town.json')).toBe('1')
    expect(await storage.list('maps')).toEqual(['town.json'])
    await storage.write('maps/town.json', two, versionOf(one))
    // Told nothing: whatever is there.
    await storage.write('maps/town.json', three)
    expect(await readText(storage, 'maps/town.json')).toBe('3')
    await storage.remove('maps/town.json', versionOf(three))
    expect(await storage.read('maps/town.json')).toBeNull()
  })

  it('removes what is not there without a word', async () => {
    const storage = await open()
    await storage.remove('maps/none.json')
    await storage.remove('maps/none.json', null)
    expect(await storage.list('maps')).toEqual([])
  })
})

describe("the browser's own files", () => {
  it('lose a group with its last file, and no other folder', async () => {
    const storage = await storages.opfs()
    const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('game')
    for (const file of ['sprites/farm/cow.png', 'sprites/farm/cow.json', 'shaders/water/foam.glsl']) await storage.write(file, bytes('x'))
    await storage.remove('sprites/farm/cow.png')
    expect([...top.held.get('sprites').held.keys()]).toEqual(['farm'])
    await storage.remove('sprites/farm/cow.json')
    expect([...top.held.get('sprites').held.keys()]).toEqual([])
    await storage.remove('shaders/water/foam.glsl')
    expect([...top.held.get('shaders').held.keys()]).toEqual(['water'])
  })

  it('refuse a path that leaves the game', async () => {
    const storage = await storages.opfs()
    for (const path of ['../a.txt', 'sprites//a.png', './a.txt', '']) await expect(storage.write(path, bytes('x')), path).rejects.toThrow(`Invalid path: ${path}`)
  })
})

describe('opening the storage', () => {
  it('takes the server that answers, by the name of its game', async () => {
    const info = async () => Response.json({ name: 'my-game' })
    expect(await openAt('', info)).toMatchObject({ kind: 'server', label: 'my-game' })
    expect(await openAt('?storage=opfs', info)).toMatchObject({ kind: 'opfs' })
  })

  it("takes the browser's own files where there is no server, or only a site's page", async () => {
    expect(await openAt('', noServer)).toMatchObject({ kind: 'opfs', label: 'Browser (offline)' })
    expect(await openAt('', async () => new Response('no', { status: 404 }))).toMatchObject({ kind: 'opfs' })
    expect(await openAt('', async () => new Response('<p>', { headers: { 'Content-Type': 'text/html' } }))).toMatchObject({ kind: 'opfs' })
  })

  it('says what to do in a browser that keeps no files', async () => {
    vi.stubGlobal('location', { search: '?storage=opfs' })
    vi.stubGlobal('window', { isSecureContext: false })
    await expect(openStorage()).rejects.toThrow('Open the editor over HTTPS or on localhost')
  })
})
