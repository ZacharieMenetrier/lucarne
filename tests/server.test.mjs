// The editor's file server (server/fs-plugin.mjs): what each route answers and refuses, and the
// changes on disk it tells the editor of.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { unpackFiles } from '../editor/src/storage.ts'
import { changeFeed } from '../server/fs-plugin.mjs'
import { versionOf } from '../server/version.mjs'
import { newFolder, writeFiles } from './folders.mjs'
import { serveGame } from './gameserver.mjs'

describe('the file server', () => {
  it('sends a whole folder in one response, files as they are', async () => {
    const png = Buffer.from([137, 80, 78, 71, 0, 255])
    const { request } = await serveGame({ 'sprites/hero.png': png, 'sprites/hero.json': '{"a":1}', 'sprites/.hidden': 'x', 'sprites/farm/cow.png': 'y', 'sprites/farm/old/cow.png': 'z', 'sprites/My Farm/pig.png': 'z' })
    const { status, bytes } = await request('GET', '/files?dir=sprites')
    expect(status).toBe(200)
    const files = unpackFiles(bytes)
    // Those of its groups too, one level deep, and after its own.
    expect([...files.keys()]).toEqual(['hero.json', 'hero.png', 'farm/cow.png'])
    expect([...files.get('hero.png')]).toEqual([...png])
    expect(new TextDecoder().decode(files.get('hero.json'))).toBe('{"a":1}')
  })

  it('takes away a group folder with its last file, and no other folder', async () => {
    const { dir, request } = await serveGame({ 'sprites/farm/cow.png': 'c', 'sprites/farm/cow.json': '{}', 'maps/town.json': '{}' })
    await request('DELETE', '/fs?path=sprites/farm/cow.png')
    expect(fs.existsSync(path.join(dir, 'sprites/farm'))).toBe(true)
    await request('DELETE', '/fs?path=sprites/farm/cow.json')
    await request('DELETE', '/fs?path=maps/town.json')
    expect(fs.readdirSync(path.join(dir, 'sprites'))).toEqual([])
    expect(fs.existsSync(path.join(dir, 'maps'))).toBe(true)
  })

  it('makes, lists, moves and deletes the folders of the code, never one that holds something', async () => {
    const { dir, request } = await serveGame({ 'actors/enemies/slime.ts': 'x', 'actors/enemies/notes.md': 'n', 'sprites/farm/cow.png': 'c' })
    const folders = async () => JSON.parse((await request('GET', '/code')).body).folders
    // A shader's too, which stay when their last file goes.
    expect((await request('POST', '/folder?path=shaders/ui')).status).toBe(204)
    await fs.promises.writeFile(path.join(dir, 'shaders/ui/glow.glsl'), 'x')
    expect(JSON.parse((await request('GET', '/code')).body)).toEqual({ files: ['actors/enemies/slime.ts', 'shaders/ui/glow.glsl'], folders: ['actors/enemies', 'shaders/ui'] })
    await request('DELETE', '/fs?path=shaders/ui/glow.glsl')
    expect(await folders()).toEqual(['actors/enemies', 'shaders/ui'])
    expect((await request('DELETE', '/folder?path=shaders/ui')).status).toBe(204)
    expect((await request('POST', '/folder?path=code/ai/path')).status).toBe(204)
    expect(await folders()).toEqual(['actors/enemies', 'code/ai', 'code/ai/path'])
    // Whole, with the files the page does not list.
    expect((await request('POST', '/folder?path=actors/enemies&to=actors/world/foes')).status).toBe(204)
    expect(fs.readdirSync(path.join(dir, 'actors/world/foes')).sort()).toEqual(['notes.md', 'slime.ts'])
    expect((await request('POST', '/folder?path=code/ai&to=actors/world')).status).toBe(409)
    expect((await request('POST', '/folder?path=code/ai&to=code/ai/in')).status).toBe(400)
    // Its last file gone, a folder stays; it is deleted empty only.
    expect((await request('DELETE', '/folder?path=actors/world')).status).toBe(409)
    await request('DELETE', '/fs?path=actors/world/foes/slime.ts')
    expect((await request('DELETE', '/folder?path=actors/world/foes')).status).toBe(409)
    fs.renameSync(path.join(dir, 'actors/world/foes/notes.md'), path.join(dir, 'actors/world/foes/.DS_Store'))
    expect((await request('DELETE', '/folder?path=actors/world/foes')).status).toBe(204)
    expect(await folders()).toEqual(['actors/world', 'code/ai', 'code/ai/path'])
    for (const bad of ['actors', 'sprites/farm', '../x', 'actors/../sprites', 'actors/.git']) expect((await request('DELETE', `/folder?path=${bad}`)).status, bad).toBe(400)
  })

  it('sends no files for a folder that does not exist, and refuses paths out of the game', async () => {
    const { request } = await serveGame()
    expect(unpackFiles((await request('GET', '/files?dir=maps')).bytes).size).toBe(0)
    expect((await request('GET', '/files?dir=..')).status).toBe(400)
  })

  it('refuses requests from another site, "null" origins included', async () => {
    const { request } = await serveGame()
    const from = async (headers) => (await request('GET', '/info', { host: 'localhost:5173', ...headers })).status
    expect(await from({ origin: 'http://localhost:5173' })).toBe(200)
    expect(await from({ origin: 'http://localhost:5174' })).toBe(403)
    expect(await from({ origin: 'https://example.com' })).toBe(403)
    expect(await from({ origin: 'null' })).toBe(403)
    // A page's image or script asks without an origin: the browser still says where it is from.
    expect(await from({ 'sec-fetch-site': 'same-origin' })).toBe(200)
    expect(await from({ 'sec-fetch-site': 'none' })).toBe(200)
    expect(await from({ 'sec-fetch-site': 'cross-site' })).toBe(403)
    expect(await from({ 'sec-fetch-site': 'same-site' })).toBe(403)
  })

  it('reaches nothing out of the game folder, nor anything hidden in it', async () => {
    const { dir, request } = await serveGame({ '.env': 'secret', '.git/config': 'secret', 'sprites/.hidden/a.png': 'secret' })
    const beside = path.basename(newFolder({ 'a.txt': 'secret' }))
    const bad = ['', '.env', '.git/config', 'sprites/.hidden/a.png', '..', `../${beside}/a.txt`, `sprites/../../${beside}/a.txt`, '/etc/hosts', 'sprites//a.png', 'sprites/', `..\\${beside}\\a.txt`, 'sprites\\..\\.env']
    for (const file of bad) {
      for (const method of ['GET', 'PUT', 'DELETE']) {
        const { status, body } = await request(method, `/fs?path=${encodeURIComponent(file)}`, {}, method === 'PUT' ? 'mine' : '')
        expect([status, body.includes('secret')], `${method} ${file}`).toEqual([400, false])
      }
    }
    expect((await request('GET', '/fs')).status).toBe(400)
    for (const folder of ['..', '.git', 'sprites/.hidden']) expect((await request('GET', `/list?dir=${folder}`)).status, folder).toBe(400)
    expect(fs.readFileSync(path.join(dir, '.env'), 'utf8')).toBe('secret')
    expect(fs.readFileSync(path.join(dir, '../', beside, 'a.txt'), 'utf8')).toBe('secret')
  })

  it('says when there is no such route, or no such file', async () => {
    const { request } = await serveGame()
    expect(await request('GET', '/fs?path=maps/none.json')).toMatchObject({ status: 404, body: 'Not found' })
    expect(await request('GET', '/nothing')).toMatchObject({ status: 404, body: 'Unknown route' })
    expect(await request('POST', '/fs?path=maps/a.json')).toMatchObject({ status: 404, body: 'Unknown route' })
    expect((await request('GET', '/toString')).status).toBe(404)
  })

  it('answers a bug of its own with 500, and writes it in the terminal', async () => {
    const { request, errors } = await serveGame({ 'maps/town.json/oops.txt': '' })
    expect(await request('GET', '/fs?path=maps/town.json')).toMatchObject({ status: 500, body: expect.stringContaining('Server error') })
    expect(errors.filter((e) => e.includes('EISDIR'))).toHaveLength(1)
  })

  it('refuses a file larger than 32 MB, and says so', async () => {
    const { dir, request } = await serveGame()
    expect(await request('PUT', '/fs?path=maps/huge.json', {}, Buffer.alloc(32 * 1024 * 1024 + 1))).toMatchObject({ status: 413, body: 'File too large' })
    expect(fs.existsSync(path.join(dir, 'maps'))).toBe(false)
    expect((await request('PUT', '/fs?path=maps/large.json', {}, Buffer.alloc(32 * 1024 * 1024))).status).toBe(204)
  })

  it('writes and deletes a file only over the version the editor says it replaces', async () => {
    const town = '{"a":1}'
    const { dir, request } = await serveGame({ 'maps/town.json': town })
    const put = (base, body) => request('PUT', '/fs?path=maps/town.json', base === undefined ? {} : { 'x-lucarne-base': base }, body)
    expect((await put(versionOf(Buffer.from('{"a":0}')), 'mine')).status).toBe(409)
    expect(fs.readFileSync(path.join(dir, 'maps/town.json'), 'utf8')).toBe(town)
    expect((await put(versionOf(Buffer.from(town)), '{"a":2}')).status).toBe(204)
    expect((await put('-', 'new')).status).toBe(409)
    expect((await request('PUT', '/fs?path=maps/house.json', { 'x-lucarne-base': '-' }, 'house')).status).toBe(204)
    // Without a version: whatever is there (a file the editor never read).
    expect((await put(undefined, '{"a":3}')).status).toBe(204)
    expect((await request('DELETE', '/fs?path=maps/town.json', { 'x-lucarne-base': versionOf(Buffer.from(town)) })).status).toBe(409)
    expect((await request('DELETE', '/fs?path=maps/town.json', { 'x-lucarne-base': versionOf(Buffer.from('{"a":3}')) })).status).toBe(204)
    expect(fs.existsSync(path.join(dir, 'maps/town.json'))).toBe(false)
  })

  it('takes two saves of one file at once one after the other: the later, over the same version, is refused', async () => {
    const town = '{"a":1}'
    const { dir, request } = await serveGame({ 'maps/town.json': town })
    const base = { 'x-lucarne-base': versionOf(Buffer.from(town)) }
    const [a, b] = await Promise.all([
      request('PUT', '/fs?path=maps/town.json', base, 'first'),
      request('PUT', '/fs?path=maps/town.json', base, 'second'),
    ])
    expect([a.status, b.status].sort()).toEqual([204, 409])
    expect(fs.readFileSync(path.join(dir, 'maps/town.json'), 'utf8')).toBe(a.status === 204 ? 'first' : 'second')
    expect(fs.readdirSync(path.join(dir, 'maps'))).toEqual(['town.json'])
  })

  describe('tells the editor of each change to its files', () => {
    const version = (text) => versionOf(Buffer.from(text))

    /** A folder with these files, and what is sent of the changes told to `changed`. */
    function feed(files) {
      const dir = newFolder(files)
      const sent = []
      const folders = []
      const changed = changeFeed(dir, (rel, v) => sent.push([rel, v]), (rel) => folders.push(rel))
      /** Waits for all that was sent since the start to be this. */
      const sends = (expected) => vi.waitFor(() => expect(sent).toEqual(expected))
      return { dir, changed, sent, folders, sends }
    }

    it('once it settles, with its version', async () => {
      const { dir, changed, sends } = feed({ 'maps/town.json': 'v1', 'maps/deep/er/x.json': '' })
      changed('maps/town.json')
      writeFiles(dir, { 'maps/town.json': 'v2' })
      changed('maps/town.json')
      await sends([['maps/town.json', version('v2')]])
      // The same version again (an app touching the file) is not sent again; a file gone is.
      changed('maps/town.json')
      changed('game.js')
      await sends([['maps/town.json', version('v2')], ['game.js', null]])
    })

    it("never of what is hidden, or too deep to be the editor's, but of the code at any depth", async () => {
      const { changed, folders, sends } = feed({ 'maps/deep/er/x.json': '', '.git/index': '', 'maps/.town.json.123.tmp': '', 'code/.git/x.ts': '', 'actors/foes/notes.md': 'n', 'code/ai/path/find.ts': 'v1', 'maps/last.json': '' })
      for (const p of ['.git/index', 'maps/.town.json.123.tmp', 'maps/deep/er/x.json', 'maps/deep', 'code/.git/x.ts', 'actors/foes/notes.md', 'code/ai/path/find.ts', 'code/ai/path', 'actors/gone/deep']) changed(p)
      await sends([['code/ai/path/find.ts', version('v1')]])
      // The code's folders are told apart, there or gone, whatever the disk says of what they hold.
      await vi.waitFor(() => expect([...folders].sort()).toEqual(['actors/gone/deep', 'code/ai/path']))
      // Nothing of the others came late.
      changed('maps/last.json')
      await sends([['code/ai/path/find.ts', version('v1')], ['maps/last.json', version('')]])
    })

    it('when a folder is moved whole, or put in the trash then back as it was', async () => {
      const { dir, changed, sends } = feed({ 'sprites/farm/cow.png': 'v1' })
      const cow = ['sprites/farm/cow.png', version('v1')]
      const expected = [cow]
      changed('sprites/farm')
      await sends(expected)
      for (const folder of ['sprites/farm', 'sprites/farm', 'sprites']) {
        fs.renameSync(path.join(dir, folder), path.join(dir, 'trash'))
        changed(folder)
        expected.push([folder, null])
        await sends(expected)
        fs.renameSync(path.join(dir, 'trash'), path.join(dir, folder))
        changed(folder)
        expected.push(cow)
        await sends(expected)
      }
    })
  })

  it('hears the game folder change on disk', async () => {
    const { dir, sent } = await serveGame({ 'sounds/jump.json': '{}' })
    // The watcher starts listening a moment after it is made: written again until it hears.
    let n = 0
    await vi.waitFor(() => {
      const text = `{"n":${++n}}`
      writeFiles(dir, { 'sounds/jump.json': text })
      expect(sent.some((e) => e.event === 'lucarne:change' && e.path === 'sounds/jump.json')).toBe(true)
    }, { timeout: 4000, interval: 100 })
    await vi.waitFor(() => expect(sent).toContainEqual({ event: 'lucarne:change', path: 'sounds/jump.json', version: versionOf(Buffer.from(`{"n":${n}}`)) }))
  })
})
