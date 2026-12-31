// Plugins (server/plugins.mjs): what is one, what a .zip of one may hold, what is served; and what
// a plugin's page may ask of the game (editor/src/plugins/bridge.ts).
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { beforeEach, describe, expect, it } from 'vitest'
import { answer } from '../editor/src/plugins/bridge'
import { listPlugins, lucarnePlugins, readPlugin, titleOf, withApi } from '../server/plugins.mjs'
import { unzip, zipOf } from '../server/zip.mjs'
import { newFolder } from './folders.mjs'

let root = ''
beforeEach(() => (root = newFolder()))

const PAGE = '<!doctype html><html><head><title>My tool</title></head></html>'
const zip = (files) => zipOf(Object.entries(files).map(([name, text]) => [name, Buffer.from(text)]))

/** A request to the plugins' routes, as the server gets it. */
async function server() {
  const routes = {}, sent = []
  let close
  await lucarnePlugins(root, 'my-game').configureServer({
    middlewares: { use: (at, fn) => (routes[at] = fn) },
    ws: { send: (_event, { name }) => sent.push(name) },
    httpServer: { on: (_event, fn) => (close = fn) },
    config: { logger: { error: (text) => { throw new Error(text) } } },
  })
  const ask = (method, url, { body = '', headers = {} } = {}) => new Promise((resolve) => {
    const at = url.startsWith('/plugins') ? '/plugins' : '/plugin'
    const answered = { status: 200, headers: {} }
    const res = {
      setHeader: (name, value) => (answered.headers[name.toLowerCase()] = value),
      set statusCode(status) { answered.status = status },
      end: (data) => resolve({ ...answered, data: Buffer.from(data) }),
    }
    routes[`/__lucarne${at}`](Object.assign(Readable.from([Buffer.from(body)]), { method, url: url.slice(at.length) || '/', headers: { host: 'localhost', ...headers } }), res)
  })
  return { ask, sent, close: () => close() }
}

describe('a plugin', () => {
  it('is a folder with a page, called what its title says', async () => {
    for (const [name, html] of [['tool', PAGE], ['no-title', '<p>'], ['Bad Name', PAGE], ['.hidden', PAGE]]) {
      fs.mkdirSync(path.join(root, name))
      fs.writeFileSync(path.join(root, name, 'index.html'), html)
    }
    fs.mkdirSync(path.join(root, 'empty'))
    expect(await listPlugins(root)).toEqual([{ name: 'no-title', title: 'no-title', pinned: false }, { name: 'tool', title: 'My tool', pinned: false }])
    expect(await listPlugins(path.join(root, 'none'))).toEqual([])
    expect(titleOf('<title>\n Maps &amp; more </title>')).toBe('Maps & more')
  })

  it('has the API before its first script', () => {
    const html = withApi('<!doctype html><html><head><script>own()</script></head></html>', 'a</script>b')
    expect(html.indexOf('window.lucarne')).toBeLessThan(html.indexOf('own()'))
    expect(html.startsWith('<!doctype html><html><head><script>')).toBe(true)
    expect(html).not.toContain('a</script>b')
  })

  it('is read from a .zip, with its folder or without', () => {
    expect(readPlugin(zip({ 'my-tool/index.html': PAGE, 'my-tool/a/b.js': '1', '__MACOSX/my-tool/x': '' }), 'other.zip')).toMatchObject({ name: 'my-tool', entries: [['index.html', {}], ['a/b.js', {}]] })
    expect(readPlugin(zip({ 'index.html': PAGE, 'a.js': '1' }), 'My Tool.zip').name).toBe('my-tool')
  })

  it('is refused when the .zip is something else, or reaches out of its folder', () => {
    expect(() => readPlugin(Buffer.from('hello'), 'a.zip')).toThrow('a.zip is not a .zip.')
    expect(() => readPlugin(zip({ 'a.txt': '' }), 'a.zip')).toThrow('no index.html')
    expect(() => readPlugin(zip({ 'a/index.html': PAGE, 'b/c.js': '' }), 'a.zip')).toThrow('no index.html')
    for (const bad of ['../evil.js', '/evil.js', 'a\\..\\evil.js', 'C:/evil.js', '.git/config']) expect(() => readPlugin(zip({ 'index.html': PAGE, [bad]: '' }), 'a.zip')).toThrow('cannot be in a plugin')
  })
})

describe('the routes', () => {
  it('add, share, replace and delete', async () => {
    const { ask, sent, close } = await server()
    expect((await ask('POST', '/plugins/add?file=my-tool.zip', { body: zip({ 'index.html': PAGE }) })).status).toBe(200)
    expect((await ask('GET', '/plugins/zip?name=../x')).status).toBe(400)
    expect(JSON.parse((await ask('GET', '/plugins')).data)).toEqual([{ name: 'my-tool', title: 'My tool', pinned: false }])

    const shared = (await ask('GET', '/plugins/zip?name=my-tool')).data
    expect(unzip(shared).map(([name]) => name)).toEqual(['my-tool/index.html'])
    fs.writeFileSync(path.join(root, 'my-tool', 'old.js'), '')
    expect(await ask('POST', '/plugins/add?file=x.zip', { body: shared })).toMatchObject({ status: 409 })
    expect((await ask('POST', '/plugins/add?file=x.zip&replace', { body: shared })).status).toBe(200)
    expect(fs.readdirSync(path.join(root, 'my-tool'))).toEqual(['index.html'])
    expect(sent).toContain('my-tool')

    expect((await ask('DELETE', '/plugins?name=my-tool')).status).toBe(200)
    expect(fs.existsSync(path.join(root, 'my-tool'))).toBe(false)
    close()
  })

  it('answer the editor only, and serve a plugin sandboxed', async () => {
    fs.mkdirSync(path.join(root, 'tool'))
    fs.writeFileSync(path.join(root, 'tool', 'index.html'), PAGE)
    fs.writeFileSync(path.join(root, 'tool', 'a.js'), '1')
    fs.writeFileSync(path.join(root, 'secret.txt'), '1')
    const { ask, close } = await server()
    expect((await ask('POST', '/plugins/add?file=evil.zip', { body: zip({ 'index.html': PAGE }), headers: { origin: 'null', 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    const page = await ask('GET', '/plugin/tool/')
    expect(page.data.toString()).toContain('window.lucarne')
    expect(page.headers['content-security-policy']).toMatch(/^sandbox /)
    expect(page.headers['content-security-policy']).not.toContain('allow-same-origin')
    // Its page has an origin of its own: without this header, its scripts and data would be refused it.
    expect((await ask('GET', '/plugin/tool/a.js')).headers).toMatchObject({ 'content-type': expect.stringContaining('javascript'), 'access-control-allow-origin': '*' })
    for (const url of ['/plugin/tool/../secret.txt', '/plugin/tool/%2e%2e/secret.txt', '/plugin/tool/..%5csecret.txt', '/plugin/secret.txt', '/plugin/tool/none.js']) expect((await ask('GET', url)).status).toBe(404)
    expect((await ask('PUT', '/plugin/tool/a.js')).status).toBe(405)
    close()
  })
})

describe('pinning', () => {
  const pinned = async (ask) => JSON.parse((await ask('GET', '/plugins')).data).filter((p) => p.pinned).map((p) => p.name)

  it('puts a plugin in the top bar, until it is unpinned or deleted', async () => {
    const { ask, sent, close } = await server()
    for (const name of ['maps', 'tool']) await ask('POST', `/plugins/add?file=${name}.zip`, { body: zip({ 'index.html': PAGE }) })
    expect(await pinned(ask)).toEqual([])

    expect((await ask('POST', '/plugins/pin?name=tool')).status).toBe(200)
    expect((await ask('POST', '/plugins/pin?name=maps')).status).toBe(200)
    expect(await pinned(ask)).toEqual(['maps', 'tool'])
    // Every editor open hears of it, and no plugin's page loads again for it.
    expect(sent).toContain(undefined)
    // A newer copy of it stays where it was.
    await ask('POST', '/plugins/add?file=tool.zip&replace', { body: zip({ 'index.html': PAGE, 'a.js': '1' }) })
    expect(await pinned(ask)).toEqual(['maps', 'tool'])

    expect((await ask('POST', '/plugins/unpin?name=maps')).status).toBe(200)
    expect(await pinned(ask)).toEqual(['tool'])
    await ask('DELETE', '/plugins?name=tool')
    await ask('POST', '/plugins/add?file=tool.zip', { body: zip({ 'index.html': PAGE }) })
    expect(await pinned(ask)).toEqual([])
    close()
  })

  it('is of a plugin there, and survives a file that is no list', async () => {
    const { ask, close } = await server()
    expect((await ask('POST', '/plugins/pin?name=none')).status).toBe(404)
    expect((await ask('POST', '/plugins/pin?name=../x')).status).toBe(400)
    fs.mkdirSync(path.join(root, 'tool'))
    fs.writeFileSync(path.join(root, 'tool', 'index.html'), PAGE)
    fs.writeFileSync(path.join(root, '.pinned.json'), '{')
    expect(await pinned(ask)).toEqual([])
    expect((await ask('GET', '/plugin/.pinned.json')).status).toBe(404)
    await ask('POST', '/plugins/pin?name=tool')
    expect(await pinned(ask)).toEqual(['tool'])
    close()
  })
})

describe('what its page asks of the game', () => {
  const files = new Map([['sprites/hero.png', new Uint8Array([1])], ['actors/hero.ts', new Uint8Array([2])]])
  const storage = {
    read: async (at) => files.get(at) ?? null,
    list: async (dir) => [...files.keys()].filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1)),
    write: async (at, data) => void files.set(at, data),
  }

  it('reads and writes what the editor makes', async () => {
    expect(await answer(storage, 'list', ['sprites'])).toEqual(['hero.png'])
    expect(await answer(storage, 'read', ['sprites/hero.png'])).toEqual(new Uint8Array([1]))
    expect(await answer(storage, 'read', ['palette.json'])).toBe(null)
    await answer(storage, 'write', ['maps/cave.json', '{}'])
    expect(files.get('maps/cave.json')).toEqual(new TextEncoder().encode('{}'))
  })

  it('is refused the code, other folders, other names, and what is no data', async () => {
    for (const at of ['actors/hero.ts', 'game.js', 'render.ts', 'CLAUDE.md', 'sprites/../actors/hero.png', '../x.png', 'sprites/.x.png', null]) {
      await expect(answer(storage, 'read', [at])).rejects.toThrow('a plugin reaches')
      await expect(answer(storage, 'write', [at, 'x'])).rejects.toThrow('a plugin reaches')
    }
    await expect(answer(storage, 'list', ['actors'])).rejects.toThrow('a folder is one of')
    await expect(answer(storage, 'write', ['sprites/Bad Name.png', 'x'])).rejects.toThrow('a name is')
    await expect(answer(storage, 'write', ['sprites/a.png', 5])).rejects.toThrow('text, bytes or a Blob')
    await expect(answer(storage, 'remove', ['sprites/hero.png'])).rejects.toThrow('does not exist')
  })
})
