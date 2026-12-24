// The Linux app (server/linux.mjs): its script run here where there is a Linux to run it, with a
// player that says what it was started with, and the rest read back. What only Electron shows (the
// window, the game playing in it) is checked by hand, on a Linux or a Steam Deck.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { ELECTRON_FILE, SCRIPT_SIZE, linuxApp } from '../server/linux.mjs'
import { gameIn, gameStart } from '../server/packed.mjs'
import { decodePng, encodePng } from '../server/png.mjs'
import { tarOf } from '../server/tar.mjs'

let root = ''
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
  root = ''
})

const WEB = [['index.html', Buffer.from('<p>hello</p>')], ['game/files.json', Buffer.from('{}')], ['assets/empty.txt', Buffer.alloc(0)]]

/** What stands for Electron: a program that says which game it plays, and how it was started. */
const ELECTRON = '#!/bin/sh\necho "$LUCARNE_GAME" "$@"\n'

/** The app of a game folder with these files. */
function app(files = {}, name = 'my-game') {
  root ||= fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-linux-'))
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, 'sprites'), { recursive: true })
  for (const [file, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), data)
  fs.writeFileSync(path.join(root, ELECTRON_FILE), zlib.gzipSync(tarOf([['lucarne-player', Buffer.from(ELECTRON), true]])))
  return linuxApp(dir, WEB, root)
}

/** An archive's files, as tar reads them: { path: { data, mode } }. */
function untar(tar) {
  const files = {}
  for (let at = 0; tar[at]; ) {
    const text = (from, length) => tar.toString('utf8', at + from, at + from + length).replace(/\0.*$/s, '')
    const size = parseInt(text(124, 12), 8)
    const sum = tar.subarray(at, at + 512).reduce((n, byte, i) => n + (i >= 148 && i < 156 ? 32 : byte), 0)
    expect(parseInt(text(148, 8), 8)).toBe(sum)
    files[text(0, 100)] = { data: tar.subarray(at + 512, at + 512 + size), mode: text(100, 8) }
    at += 512 + Math.ceil(size / 512) * 512
  }
  return files
}

describe('the Linux app', () => {
  it('is a script, then the player, then the web build', async () => {
    const sh = await app({ 'game.json': '{ "columns": 9, "rows": 16, "tileSize": 8 }' }, 'Night Harbor')
    expect(sh.toString('utf8', 0, 10)).toBe('#!/bin/sh\n')
    const player = untar(zlib.gunzipSync(sh.subarray(SCRIPT_SIZE, gameStart(sh))))
    expect(Object.keys(player)).toEqual(['lucarne-player', 'resources/app/package.json', 'resources/app/linux-player.mjs', 'resources/app/packed.mjs'])
    expect(player['lucarne-player'].mode).toBe('0000755')
    expect(player['resources/app/packed.mjs'].mode).toBe('0000644')
    const game = gameIn(sh)
    expect(game).toMatchObject({ name: 'Night Harbor', id: 'lucarne.night_harbor', width: 72, height: 128 })
    expect([...game.files].slice(0, WEB.length)).toEqual(WEB)
    // The player reads only what follows it.
    expect(gameIn(sh.subarray(gameStart(sh)), gameStart(sh))).toEqual(game)
  })

  it('has the game\'s icon, or Lucarne\'s when it has none', async () => {
    const icon = async (files, name) => decodePng(gameIn(await app(files, name)).files.get('icon.png'))
    expect(await icon({}, 'plain')).toMatchObject({ width: 192, height: 192 })
    const red = await icon({ 'sprites/icon.png': encodePng({ width: 1, height: 1, data: Buffer.from([255, 0, 0, 255]) }) })
    expect(red).toMatchObject({ width: 256, height: 256 })
    expect([...red.data.subarray(0, 4)]).toEqual([255, 0, 0, 255])
  })

  it.runIf(process.platform === 'linux')('unpacks its player once, and starts it on itself', async () => {
    const file = path.join(root || (root = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-linux-'))), 'My Game.sh')
    fs.writeFileSync(file, await app(), { mode: 0o755 })
    const data = path.join(root, 'data')
    const run = () => execFileSync(file, { env: { ...process.env, XDG_DATA_HOME: data }, encoding: 'utf8' })
    expect(run()).toContain(`${fs.realpathSync(file)} --ozone-platform=x11`)
    const [player, ...others] = fs.readdirSync(path.join(data, 'lucarne'))
    expect(player).toMatch(/^player-[0-9a-f]{16}$/)
    expect(others).toEqual([])
    fs.writeFileSync(path.join(data, 'lucarne', player, 'kept'), '')
    run()
    expect(fs.existsSync(path.join(data, 'lucarne', player, 'kept'))).toBe(true)
  })
})
