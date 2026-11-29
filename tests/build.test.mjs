// The build is the server's (plain JavaScript, run by node): so is its test.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { gameBuilder } from '../server/build.mjs'
import { changeFeed, lucarneFs } from '../server/fs-plugin.mjs'
import { versionOf } from '../server/version.mjs'
import { unpackFiles } from '../editor/src/storage.ts'
import * as engine from '../runtime/index.ts'
import { loadGame } from '../runtime/engine.ts'
import { actorClasses, actorName, worldActors } from '../runtime/world.ts'

const quiet = { info() {}, error() {} }
let dir = ''

/** A game folder with these files, built into game.js. */
async function build(files) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-build-'))
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
  return await gameBuilder(dir, quiet).build()
}

/** Runs game.js as the editor does, with the engine as `lucarne`. */
async function run() {
  globalThis.__lucarne = engine
  loadGame()
  const mod = await import(pathToFileURL(path.join(dir, 'game.js')).href)
  return mod.default
}

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('building game.js', () => {
  it('registers the actor files by name before code/main.ts runs', async () => {
    const result = await build({
      'actors/hero.ts': "import { Actor } from 'lucarne'\nexport default class Hero extends Actor { speed = 1 }\n",
      'actors/big-hero.ts': "import Hero from './hero'\nexport default class BigHero extends Hero {}\n",
      'code/main.ts': "import { game, spawn } from 'lucarne'\nimport Hero from '../actors/hero'\nspawn(Hero, { x: 3 })\nexport default game({})\n",
    })
    expect(result).toEqual({ ok: true })
    const config = await run()
    expect(config).toEqual({})
    expect([...actorClasses().keys()]).toEqual(['big-hero', 'hero'])
    // Spawned at the top level of main.ts, it already knew its file.
    expect(worldActors().map((a) => [actorName(a.constructor), a.x])).toEqual([['hero', 3]])
  })

  it('needs no code/main.ts: a game can be actors on maps', async () => {
    expect(await build({ 'actors/hero.ts': "import { Actor } from 'lucarne'\nexport default class extends Actor {}\n" })).toEqual({ ok: true })
    expect(await run()).toEqual({})
  })

  it('says when there is no code at all, or an actor file name maps could not use', async () => {
    expect(await build({})).toMatchObject({ ok: false, missing: true })
    expect(await build({ 'actors/Hero.ts': 'export default 1\n' })).toMatchObject({ ok: false, error: expect.stringContaining('actors/Hero.ts: an actor') })
  })
})

describe('the server', () => {
  /** Asks the server of a game folder holding these files; resolves with the status and body. */
  async function ask(files, url) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-server-'))
    for (const [file, data] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.writeFileSync(path.join(dir, file), data)
    }
    let handler = null
    let close = () => {}
    lucarneFs(dir).configureServer({
      config: { logger: quiet },
      httpServer: { on: (_, f) => (close = f) },
      middlewares: { use: (_, f) => (handler = f) },
      ws: { send() {} },
    })
    try {
      return await new Promise((resolve) => {
        const res = { statusCode: 200, setHeader() {}, end: (body) => resolve({ status: res.statusCode, body: new Uint8Array(body ?? []) }) }
        handler({ url, method: 'GET', headers: {} }, res)
      })
    } finally {
      close()
    }
  }

  it('sends a whole folder in one response, files as they are', async () => {
    const png = Buffer.from([137, 80, 78, 71, 0, 255])
    const { status, body } = await ask({ 'sprites/hero.png': png, 'sprites/hero.json': '{"a":1}', 'sprites/.hidden': 'x', 'sprites/sub/deep.png': 'y' }, '/files?dir=sprites')
    expect(status).toBe(200)
    const files = unpackFiles(body)
    expect([...files.keys()]).toEqual(['hero.json', 'hero.png'])
    expect([...files.get('hero.png')]).toEqual([...png])
    expect(new TextDecoder().decode(files.get('hero.json'))).toBe('{"a":1}')
  })

  it('sends no files for a folder that does not exist, and refuses paths out of the game', async () => {
    expect(unpackFiles((await ask({}, '/files?dir=maps')).body).size).toBe(0)
    expect((await ask({}, '/files?dir=..')).status).toBe(400)
  })

  /** The server of a game folder holding these files: asks it, and hears what it sends over Vite's websocket. */
  function serve(files) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-server-'))
    for (const [file, data] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.writeFileSync(path.join(dir, file), data)
    }
    let handler = null
    let close = () => {}
    const sent = []
    lucarneFs(dir).configureServer({
      config: { logger: quiet },
      httpServer: { on: (_, f) => (close = f) },
      middlewares: { use: (_, f) => (handler = f) },
      ws: { send: (event, data) => sent.push({ event, ...data }) },
    })
    const request = (method, url, headers = {}, body = '') =>
      new Promise((resolve) => {
        const req = Object.assign(new EventEmitter(), { url, method, headers })
        const res = { statusCode: 200, setHeader() {}, end: (b) => resolve({ status: res.statusCode, body: String(b ?? '') }) }
        handler(req, res)
        req.emit('data', Buffer.from(body))
        req.emit('end')
      })
    return { request, sent, close: () => close() }
  }

  it('writes and deletes a file only over the version the editor says it replaces', async () => {
    const town = '{"a":1}'
    const server = serve({ 'maps/town.json': town })
    try {
      const put = (base, body) => server.request('PUT', '/fs?path=maps/town.json', base === undefined ? {} : { 'x-lucarne-base': base }, body)
      expect((await put(versionOf(Buffer.from('{"a":0}')), 'mine')).status).toBe(409)
      expect(fs.readFileSync(path.join(dir, 'maps/town.json'), 'utf8')).toBe(town)
      expect((await put(versionOf(Buffer.from(town)), '{"a":2}')).status).toBe(204)
      expect((await put('-', 'new')).status).toBe(409)
      expect((await server.request('PUT', '/fs?path=maps/house.json', { 'x-lucarne-base': '-' }, 'house')).status).toBe(204)
      // Without a version: whatever is there (a file the editor never read).
      expect((await put(undefined, '{"a":3}')).status).toBe(204)
      expect((await server.request('DELETE', '/fs?path=maps/town.json', { 'x-lucarne-base': versionOf(Buffer.from(town)) })).status).toBe(409)
      expect((await server.request('DELETE', '/fs?path=maps/town.json', { 'x-lucarne-base': versionOf(Buffer.from('{"a":3}')) })).status).toBe(204)
      expect(fs.existsSync(path.join(dir, 'maps/town.json'))).toBe(false)
    } finally {
      server.close()
    }
  })

  it('takes two saves of one file at once one after the other: the second, over the same version, is refused', async () => {
    const town = '{"a":1}'
    const server = serve({ 'maps/town.json': town })
    try {
      const base = { 'x-lucarne-base': versionOf(Buffer.from(town)) }
      const [a, b] = await Promise.all([
        server.request('PUT', '/fs?path=maps/town.json', base, 'first'),
        server.request('PUT', '/fs?path=maps/town.json', base, 'second'),
      ])
      expect([a.status, b.status]).toEqual([204, 409])
      expect(fs.readFileSync(path.join(dir, 'maps/town.json'), 'utf8')).toBe('first')
      expect(fs.readdirSync(path.join(dir, 'maps'))).toEqual(['town.json'])
    } finally {
      server.close()
    }
  })

  it("sends each change to the editor's files once it settles, with its version", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-server-'))
    const sent = []
    const changed = changeFeed(dir, (rel, version) => sent.push([rel, version]))
    fs.mkdirSync(path.join(dir, 'maps/deep'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'maps/town.json'), 'v1')
    changed('maps/town.json')
    fs.writeFileSync(path.join(dir, 'maps/town.json'), 'v2')
    changed('maps/town.json')
    changed('.git/index')
    changed('maps/.town.json.123.tmp')
    changed('maps/deep/x.json')
    changed('maps/deep')
    await new Promise((r) => setTimeout(r, 80))
    expect(sent).toEqual([['maps/town.json', versionOf(Buffer.from('v2'))]])
    // The same version again (an app touching the file): not sent again.
    changed('maps/town.json')
    fs.rmSync(path.join(dir, 'game.js'), { force: true })
    changed('game.js')
    await new Promise((r) => setTimeout(r, 80))
    expect(sent).toEqual([['maps/town.json', versionOf(Buffer.from('v2'))], ['game.js', null]])
  })

  it('hears the game folder change on disk', async () => {
    const server = serve({ 'sounds/jump.json': '{}' })
    try {
      // The watcher starts listening a moment after it is made.
      await new Promise((r) => setTimeout(r, 100))
      fs.writeFileSync(path.join(dir, 'sounds/jump.json'), '{"texture":"glass"}')
      const expected = { event: 'lucarne:change', path: 'sounds/jump.json', version: versionOf(Buffer.from('{"texture":"glass"}')) }
      const heard = () => server.sent.some((e) => e.path === expected.path && e.version === expected.version)
      for (let i = 0; i < 40 && !heard(); i++) await new Promise((r) => setTimeout(r, 50))
      expect(server.sent).toContainEqual(expected)
    } finally {
      server.close()
    }
  })
})
