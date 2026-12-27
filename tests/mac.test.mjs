// The Mac app (server/mac.mjs): read back here as the player (mac/player.swift) and macOS read it,
// and, on a Mac, checked by Apple's own codesign. What only a Mac shows (the window, the game
// playing in it) is checked by hand: `npm run mac`, then a build from the Build page's Mac tab.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { PLAYER_ID, PLAYER_ZIP, macApp } from '../server/mac.mjs'
import { gameIn } from '../server/packed.mjs'
import { decodePng, encodePng } from '../server/png.mjs'
import { unzip } from '../server/zip.mjs'
import { newFolder } from './folders.mjs'

let root = ''
beforeEach(() => (root = newFolder()))

const WEB = [['index.html', Buffer.from('<p>hello</p>')], ['game/files.json', Buffer.from('{}')], ['assets/empty.txt', Buffer.alloc(0)]]
const player = new Map(unzip(fs.readFileSync(PLAYER_ZIP)))
const PROGRAM = 'Contents/MacOS/player'
const HASHES = 'Contents/_CodeSignature/CodeResources'

/** The zip of the app of a game folder with these files. */
function zip(files = {}, name = 'my-game') {
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, 'sprites'), { recursive: true })
  for (const [file, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), data)
  return macApp(dir, WEB)
}

/** The app's files, by path in `<name>.app/`. */
async function app(files, name = 'my-game') {
  return new Map(unzip(await zip(files, name)).map(([file, data]) => {
    expect(file.startsWith(`${name}.app/`), file).toBe(true)
    return [file.slice(name.length + 5), data]
  }))
}

const sha256 = (data) => createHash('sha256').update(data).digest()
const count = (data, part) => data.toString('latin1').split(part.toString('latin1')).length - 1

/** The pictures of an .icns, by name. */
function pictures(icns) {
  expect([icns.toString('latin1', 0, 4), icns.readUInt32BE(4)]).toEqual(['icns', icns.length])
  const out = {}
  for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4)) out[icns.toString('latin1', at, at + 4)] = decodePng(icns.subarray(at + 8, at + icns.readUInt32BE(at + 4)))
  return out
}

describe('the Mac app', () => {
  it('is the player, with the web build in it, as the player finds it', async () => {
    const files = await app({ 'game.json': '{ "columns": 9, "rows": 16, "tileSize": 8 }' })
    expect([...files.keys()]).toEqual([...player.keys()])
    const game = gameIn(files.get('Contents/Resources/game'))
    expect(game).toMatchObject({ name: 'my-game', id: 'lucarne.my-game', width: 72, height: 128 })
    expect([...game.files]).toEqual(WEB)
    // The player alone holds no game: it says so when opened.
    expect(gameIn(player.get('Contents/Resources/game'))).toBe(null)
  })

  it('runs on Apple Silicon and Intel', () => {
    // A program for several processors: how many, then each, by number.
    const program = player.get(PROGRAM)
    expect(program.readUInt32BE(0)).toBe(0xcafebabe)
    const kinds = Array.from({ length: program.readUInt32BE(4) }, (_, i) => program.readUInt32BE(8 + i * 20))
    expect(kinds.sort()).toEqual([0x01000007, 0x0100000c])
  })

  it('says the game\'s name, id and version to macOS', async () => {
    const info = (await app({}, 'Cash $& <Co>')).get('Contents/Info.plist').toString('utf8')
    expect(info).toContain('<key>CFBundleName</key>\n\t<string>Cash $&amp; &lt;Co&gt;</string>')
    expect(info).toContain('<key>CFBundleIdentifier</key>\n\t<string>lucarne.cash-co</string>')
    expect(info).toMatch(/<key>CFBundleVersion<\/key>\n\t<string>\d+</)
    expect(info).not.toMatch(/>Lucarne Player|undefined/)
  })

  it('is signed for what it holds, for both processors', async () => {
    const files = await app()
    const program = files.get(PROGRAM)
    for (const file of ['Contents/Info.plist', HASHES]) {
      expect(count(program, sha256(files.get(file))), file).toBe(2)
      expect(count(program, sha256(player.get(file))), file).toBe(0)
    }
    expect(count(program, Buffer.from('lucarne.my-game\0'))).toBe(2)
    expect(count(program, Buffer.from(PLAYER_ID))).toBe(0)
    expect(program.length).toBe(player.get(PROGRAM).length)
    const hashes = files.get(HASHES).toString('utf8')
    for (const file of ['Contents/Resources/game', 'Contents/Resources/icon.icns']) expect(hashes, file).toContain(sha256(files.get(file)).toString('base64'))
  })

  it.runIf(process.platform === 'darwin')('is unpacked by a Mac into an app its codesign finds whole', async () => {
    const icon = encodePng({ width: 1, height: 1, data: Buffer.from([255, 0, 0, 255]) })
    // A long name too: its id is longer than the place it has in the signature.
    for (const name of ['Tiny Tôwn & Co', 'n'.repeat(200)]) {
      const file = path.join(root, 'game.app.zip')
      fs.writeFileSync(file, await zip({ 'sprites/icon.png': icon }, name))
      const out = path.join(root, 'out')
      execFileSync('ditto', ['-xk', file, out])
      const made = path.join(out, `${name}.app`)
      for (const processor of ['arm64', 'x86_64']) execFileSync('codesign', ['--verify', '--strict', '-a', processor, made], { stdio: 'pipe' })
      expect(fs.statSync(path.join(made, PROGRAM)).mode & 0o777).toBe(0o755)
      execFileSync('plutil', ['-lint', path.join(made, 'Contents/Info.plist')], { stdio: 'pipe' })
    }
  })

  it('has the game\'s icon in a Mac\'s rounded tile, or Lucarne\'s when it has none', async () => {
    const icon = async (files, name) => (await app(files, name)).get('Contents/Resources/icon.icns')
    expect((await icon({}, 'plain')).equals(player.get('Contents/Resources/icon.icns'))).toBe(true)

    // A sheet of two frames, twice as high as wide: the first, red over blue, on black.
    const data = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 255, 0, 255])
    const made = pictures(await icon({ 'sprites/icon.png': encodePng({ width: 2, height: 2, data }), 'sprites/icon.json': '{ "frameWidth": 1, "frameHeight": 2 }' }))
    expect(Object.values(made).map((p) => p.width).sort((a, b) => a - b)).toEqual([32, 64, 128, 256, 256, 512, 512, 1024])
    const { width, data: pixels } = made.ic10
    const at = (x, y) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
    expect(at(300, 300)).toEqual([255, 0, 0, 255])
    expect(at(300, 700)).toEqual([0, 0, 255, 255])
    expect(at(700, 300)).toEqual([0, 0, 0, 255])
    // See-through around the tile, and in its corners.
    expect(at(50, 512)[3]).toBe(0)
    expect(at(105, 105)[3]).toBe(0)
  })
})
