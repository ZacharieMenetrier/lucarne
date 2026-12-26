// Starting the editor on a game folder (server/start.mjs), as `lucarne dev` and the app do, and
// what the command says when it is given something wrong (bin/lucarne.mjs).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TSCONFIG_FILE, TYPES_FILE } from '../server/layout.mjs'
import { start } from '../server/start.mjs'
import { newFolder } from './folders.mjs'

const engine = path.resolve(import.meta.dirname, '..')

let server = null
afterEach(async () => {
  await server?.close()
  server = null
})

/** Starts the editor on this folder, on a free port: never the one of an editor in use. */
async function open(gameDir, options = {}) {
  server = await start({ gameDir, port: 0, cacheDir: newFolder(), pluginsDir: newFolder(), ...options })
  return `http://localhost:${server.httpServer.address().port}`
}

describe('starting the editor', () => {
  it('makes the game folder, with what the engine gives it, and serves it with the editor', async () => {
    const dir = path.join(newFolder(), 'my-game')
    const url = await open(dir)
    for (const file of [TYPES_FILE, TSCONFIG_FILE, 'lucarne/docs/README.md', 'AGENTS.md']) expect(fs.existsSync(path.join(dir, file)), file).toBe(true)
    expect(await (await fetch(`${url}/__lucarne/info`)).json()).toEqual({ name: 'my-game', root: dir })
    expect(await (await fetch(`${url}/__lucarne/plugins`)).json()).toEqual([])
    const page = await fetch(url, { headers: { accept: 'text/html' } })
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('<title>Lucarne')
  }, 30000)

  it('is reached from this computer only', async () => {
    await open(newFolder())
    expect(['127.0.0.1', '::1']).toContain(server.httpServer.address().address)
  }, 30000)

  it('refuses a game folder inside the engine, and writes nothing there', async () => {
    const inside = path.join(engine, 'tests', 'no-game')
    await expect(open(inside)).rejects.toThrow('must be outside the Lucarne repo')
    await expect(open(engine)).rejects.toThrow('must be outside the Lucarne repo')
    expect(fs.existsSync(inside)).toBe(false)
  })

  it('refuses a port that is taken, never drifting to another', async () => {
    const other = http.createServer()
    await new Promise((done) => other.listen(0, 'localhost', done))
    try {
      const { port } = other.address()
      await expect(open(newFolder(), { port })).rejects.toThrow(`Port ${port} is already in use`)
    } finally {
      other.close()
    }
  }, 30000)
})

describe('the command', () => {
  /** Runs `lucarne` with these arguments, all of which stop it before it serves anything. */
  function lucarne(...args) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(engine, 'bin/lucarne.mjs'), ...args], { encoding: 'utf8', timeout: 20000 })
    return { status, stdout, stderr }
  }

  it('says how it is used', () => {
    expect(lucarne('--help')).toMatchObject({ status: 0, stdout: expect.stringContaining('Usage: lucarne dev') })
    expect(lucarne('fly')).toMatchObject({ status: 1, stdout: expect.stringContaining('Usage: lucarne dev') })
  })

  it('refuses what it cannot take, before it touches the folder', () => {
    const game = path.join(newFolder(), 'game')
    for (const [args, says] of [
      [['--port', 'abc'], '--port takes a port number'],
      [['--port', '70000'], '--port takes a port number'],
      [['--local-store'], "--local-store takes the store's folder or address"],
      [['--open'], 'Unknown option: --open'],
    ]) expect(lucarne('dev', game, ...args), args.join(' ')).toMatchObject({ status: 1, stderr: expect.stringContaining(says) })
    expect(fs.existsSync(game)).toBe(false)
  })

  it('writes a store, or says what is wrong with it', () => {
    const about = JSON.stringify({ title: 'Hop', author: 'Ana', description: 'A hop.', license: 'CC0-1.0' })
    const good = newFolder({ 'items/hop/item.json': about, 'items/hop/sounds/hop.json': '{}' })
    expect(lucarne('store', good)).toMatchObject({ status: 0, stdout: expect.stringContaining('Store: 1 items') })
    const bad = newFolder({ 'items/hop/item.json': about })
    expect(lucarne('store', bad)).toMatchObject({ status: 1, stderr: expect.stringContaining('hop: there is nothing in it') })
  })
})
