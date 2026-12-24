// The Windows app (server/windows.mjs): read back here as the player (windows/src/main.rs) and
// Windows read it. What only Windows shows (the window, the game playing in it) is checked by
// hand: `npm run windows`, then a build from the Build page's Windows tab.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAGIC, gameIn } from '../server/packed.mjs'
import { encodePng } from '../server/png.mjs'
import { PLAYER_EXE, PLAYER_NAME, iconPictures, windowsApp } from '../server/windows.mjs'

let root = ''
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
  root = ''
})

const WEB = [['index.html', Buffer.from('<p>hello</p>')], ['game/files.json', Buffer.from('{}')], ['assets/empty.txt', Buffer.alloc(0)]]
const player = fs.readFileSync(PLAYER_EXE)

/** The app of a game folder with these files. */
function app(files = {}, name = 'my-game') {
  root ||= fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-windows-'))
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, 'sprites'), { recursive: true })
  for (const [file, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), data)
  return windowsApp(dir, WEB)
}

/** The pixel at x, y (from the top) of the icon picture of this size, RGBA. */
function iconPixel(exe, size, x, y) {
  const { at } = iconPictures(exe).find((p) => p.size === size)
  const from = at + 40 + ((size - 1 - y) * size + x) * 4
  return [exe[from + 2], exe[from + 1], exe[from], exe[from + 3]]
}

/** A sprite sheet `width` × `height` of one color, opaque. */
function sheet(width, height, [r, g, b]) {
  const data = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set([r, g, b, 255], i * 4)
  return encodePng({ width, height, data })
}

describe('the Windows app', () => {
  it('ships without a dependency on the Visual C++ Redistributable', () => {
    // Imported DLL names are stored as null-terminated strings in the player.
    const dependency = player.toString('latin1').match(/(?:vcruntime|msvcp|msvcr)\d+(?:_\d+)?\.dll(?=\x00)/i)
    expect(dependency?.[0]).toBeUndefined()
  })

  it('is the player, then the web build, as the player finds it', async () => {
    const exe = await app({ 'game.json': '{ "columns": 9, "rows": 16, "tileSize": 8 }' })
    expect(exe.subarray(0, 2).toString('latin1')).toBe('MZ')
    expect(exe.toString('latin1', exe.length - 8)).toBe(MAGIC)
    expect(Number(exe.readBigUInt64LE(exe.length - 24))).toBe(player.length)
    const game = gameIn(exe)
    expect(game).toMatchObject({ name: 'my-game', id: 'lucarne.my_game', width: 72, height: 128 })
    expect([...game.files]).toEqual(WEB)
    // The player alone holds no game: it says so when opened.
    expect(gameIn(player)).toBe(null)
  })

  it('opens as big as the screen of a game whose game.json does not say', async () => {
    expect(gameIn(await app())).toMatchObject({ width: 320, height: 176 })
  })

  it.each([
    ['{', { width: 320, height: 176 }],
    ['{"columns":0,"rows":-1,"tileSize":"8"}', { width: 320, height: 176 }],
    ['{"columns":256,"rows":128,"tileSize":64}', { width: 4096, height: 4096 }],
  ])('uses the web player’s screen settings for %s', async (settings, size) => {
    expect(gameIn(await app({ 'game.json': settings }))).toMatchObject(size)
  })

  it('is named after the game where Windows says what a program is', async () => {
    const exe = await app({}, 'Night Harbor')
    expect(exe.indexOf(Buffer.from(PLAYER_NAME, 'utf16le'))).toBe(-1)
    const name = Buffer.alloc(PLAYER_NAME.length * 2)
    name.write('Night Harbor', 'utf16le')
    expect(exe.indexOf(name)).toBeGreaterThan(0)
    expect(gameIn(exe).id).toBe('lucarne.night_harbor')
  })

  it('has the game\'s icon, its pixels sharp, or Lucarne\'s when it has none', async () => {
    const sizes = iconPictures(player).map((p) => p.size)
    expect(sizes).toEqual(expect.arrayContaining([16, 32, 48, 256]))
    const plain = await app()
    for (const { size, at } of iconPictures(player)) expect(plain.subarray(at, at + 40 + size * size * 4).equals(player.subarray(at, at + 40 + size * size * 4)), `${size}`).toBe(true)

    // A 16 × 8 sprite of 8 × 8 frames: the first frame, red, drawn 32 times larger at 256.
    const exe = await app({ 'sprites/icon.png': sheet(16, 8, [255, 0, 0]), 'sprites/icon.json': '{ "frameWidth": 8, "frameHeight": 8 }' })
    for (const size of sizes) {
      expect(iconPixel(exe, size, 0, 0), `${size}`).toEqual([255, 0, 0, 255])
      expect(iconPixel(exe, size, size - 1, size - 1), `${size}`).toEqual([255, 0, 0, 255])
    }
    // Wider than high: in the middle, see-through above and below.
    const wide = await app({ 'sprites/icon.png': sheet(16, 8, [0, 0, 255]) }, 'wide-game')
    expect(iconPixel(wide, 256, 0, 0)[3]).toBe(0)
    expect(iconPixel(wide, 256, 0, 128)).toEqual([0, 0, 255, 255])
    // Only the pictures change: the rest of the player is as it was.
    expect(exe.length).toBe(plain.length)
  })
})
