// The Android app (server/android.mjs, server/apk.mjs): what a phone checks before it installs
// one, read back here as Android reads it. What only a phone shows is checked by hand.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_COLUMNS, DEFAULT_ROWS, DEFAULT_TILE_SIZE } from '../runtime/game'
import { DEFAULT_SCREEN, androidApp, appId } from '../server/android.mjs'
import { contentDigest, readStrings } from '../server/apk.mjs'
import { decodePng, encodePng } from '../server/png.mjs'
import { unzip, zipEnd } from '../server/zip.mjs'

let root = ''
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const WEB = [['index.html', Buffer.from('<p>hello</p>'.repeat(50))], ['game/files.json', Buffer.from('{}')]]

/** The app of a game folder with these files, its key in keys/ next to it. */
function app(files = {}, name = 'my-game') {
  root ||= fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-android-'))
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, 'sprites'), { recursive: true })
  for (const [file, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), data)
  return androidApp(dir, WEB, path.join(root, 'keys'))
}
afterEach(() => (root = ''))

/** The texts and the numbers by attribute id of an app's manifest. */
function manifestOf(apk) {
  const manifest = new Map(unzip(apk)).get('AndroidManifest.xml')
  expect(manifest.readUInt32LE(4)).toBe(manifest.length)
  let strings, ids
  const numbers = new Map()
  for (let at = 8; at < manifest.length; at += manifest.readUInt32LE(at + 4)) {
    const chunk = manifest.subarray(at, at + manifest.readUInt32LE(at + 4))
    if (chunk.readUInt16LE(0) === 0x0001) strings = readStrings(chunk)
    if (chunk.readUInt16LE(0) === 0x0180) ids = Array.from({ length: (chunk.length - 8) / 4 }, (_, i) => chunk.readUInt32LE(8 + i * 4))
    if (chunk.readUInt16LE(0) !== 0x0102) continue
    for (let i = 0; i < chunk.readUInt16LE(28); i++) numbers.set(ids[chunk.readUInt32LE(36 + i * 20 + 4)], chunk.readInt32LE(36 + i * 20 + 16))
  }
  return { strings, version: numbers.get(0x0101021b), orientation: numbers.get(0x0101001e) }
}

/** Reads the values written one after the other, each after its length. */
function sizedIn(bytes) {
  const out = []
  for (let at = 0; at < bytes.length; at += 4 + bytes.readUInt32LE(at)) out.push(bytes.subarray(at + 4, at + 4 + bytes.readUInt32LE(at)))
  return out
}

/** Checks an app's signature as Android does, and gives the certificate it is signed with. */
function signerOf(apk) {
  const { start, end } = zipEnd(apk)
  expect(apk.toString('latin1', start - 16, start)).toBe('APK Sig Block 42')
  const block = start - 8 - Number(apk.readBigUInt64LE(start - 24))
  expect(apk.readBigUInt64LE(block)).toBe(apk.readBigUInt64LE(start - 24))
  expect(apk.readUInt32LE(block + 16)).toBe(0x7109871a)
  const value = apk.subarray(block + 20, block + 16 + Number(apk.readBigUInt64LE(block + 8)))
  const [signed, signatures, publicKey] = sizedIn(sizedIn(sizedIn(value)[0])[0])
  const [digests, certificates] = sizedIn(signed)
  const certificate = new crypto.X509Certificate(sizedIn(certificates)[0])
  expect(certificate.publicKey.export({ type: 'spki', format: 'der' }).equals(publicKey)).toBe(true)
  expect(crypto.verify('sha256', signed, certificate.publicKey, sizedIn(sizedIn(signatures)[0].subarray(4))[0])).toBe(true)
  const tail = Buffer.from(apk.subarray(end))
  tail.writeUInt32LE(block, 16)
  expect(sizedIn(sizedIn(digests)[0].subarray(4))[0].equals(contentDigest([apk.subarray(0, block), apk.subarray(start, end), tail]))).toBe(true)
  return certificate
}

describe('the Android app', () => {
  it('holds the web build, under the game\'s own id and name', async () => {
    const apk = await app()
    const files = new Map(unzip(apk))
    for (const [file, data] of WEB) expect(files.get(`assets/web/${file}`).equals(data)).toBe(true)
    expect(files.has('classes.dex')).toBe(true)
    const { strings, version } = manifestOf(apk)
    expect(strings).toEqual(expect.arrayContaining(['lucarne.my_game', 'my-game', 'lucarne.player.MainActivity']))
    expect(strings.filter((s) => s === 'lucarne.player' || s.startsWith('Lucarne Player'))).toEqual([])
    expect(version).toBeGreaterThan(400000)
  })

  it('has its resources as they are, on a multiple of 4 bytes: Android refuses it otherwise', async () => {
    const apk = await app()
    const { start, count } = zipEnd(apk)
    let checked = 0
    for (let at = start, i = 0; i < count; i++) {
      const name = apk.toString('utf8', at + 46, at + 46 + apk.readUInt16LE(at + 28))
      const local = apk.readUInt32LE(at + 42)
      if (name === 'resources.arsc') {
        expect(apk.readUInt16LE(at + 10)).toBe(0)
        expect((local + 30 + apk.readUInt16LE(local + 26) + apk.readUInt16LE(local + 28)) % 4).toBe(0)
        checked++
      }
      at += 46 + apk.readUInt16LE(at + 28) + apk.readUInt16LE(at + 30) + apk.readUInt16LE(at + 32)
    }
    expect(checked).toBe(1)
  })

  it('is signed, every build with the same key, each game with its own', async () => {
    const first = signerOf(await app())
    expect(first.checkIssued(first) && first.verify(first.publicKey)).toBe(true)
    expect(new Date(first.validTo).getUTCFullYear()).toBeGreaterThan(2100)
    expect(fs.readdirSync(path.join(root, 'keys'))).toEqual(['lucarne.my_game.pem'])
    expect(signerOf(await app()).fingerprint256).toBe(first.fingerprint256)
    expect(signerOf(await app({}, 'other')).fingerprint256).not.toBe(first.fingerprint256)
  })

  it('is held the way its screen is', async () => {
    expect(DEFAULT_SCREEN).toEqual({ columns: DEFAULT_COLUMNS, rows: DEFAULT_ROWS, tileSize: DEFAULT_TILE_SIZE })
    expect(manifestOf(await app()).orientation).toBe(6)
    expect(manifestOf(await app({ 'game.json': '{ "columns": 9, "rows": 16 }' })).orientation).toBe(7)
  })

  it('has the first frame of the sprite "icon" for icon, drawn larger by a whole number', async () => {
    const red = [255, 0, 0, 255]
    const none = [0, 0, 0, 0]
    const blue = [0, 0, 255, 255]
    // Two frames of 2 × 1: red and nothing, then blue.
    const sheet = encodePng({ width: 4, height: 1, data: Buffer.from([...red, ...none, ...blue, ...blue]) })
    const files = new Map(unzip(await app({ 'sprites/icon.png': sheet, 'sprites/icon.json': '{ "frameWidth": 2, "frameHeight": 1 }' })))
    const { width, height, data } = decodePng(files.get('res/drawable-nodpi-v4/icon.png'))
    expect([width, height]).toEqual([432, 432])
    const at = (x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
    expect([at(0, 108), at(215, 323), at(216, 200), at(0, 107), at(0, 324)]).toEqual([red, red, none, none, none])
    expect([...decodePng(files.get('res/drawable-nodpi-v4/icon_back.png')).data]).toEqual([0, 0, 0, 255])
  })

  it('says which sprite is wrong when the icon cannot be read', async () => {
    await expect(app({ 'sprites/icon.png': 'no' })).rejects.toThrow('the sprite "icon"')
  })

  it('makes an id Android takes of any folder name', () => {
    expect(appId('My Game!')).toBe('lucarne.my_game')
    expect(appId('2048')).toBe('lucarne.game_2048')
    expect(appId('Été')).toBe('lucarne.ete')
    expect(appId('ゲーム')).toMatch(/^lucarne\.game_[0-9a-f]{8}$/)
    expect(appId('ゲーム')).not.toBe(appId('冒険'))
  })
})
