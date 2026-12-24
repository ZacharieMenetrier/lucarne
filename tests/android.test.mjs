// The Android app (server/android.mjs, server/apk.mjs, server/aab.mjs): what a phone or Google Play
// checks before it takes one, read back here as they read it. What only they show is checked by hand.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { androidApp, appId } from '../server/android.mjs'
import { derParts, readFields } from '../server/aab.mjs'
import { contentDigest, readStrings } from '../server/apk.mjs'
import { decodePng, encodePng } from '../server/png.mjs'
import { unzip, zipEnd } from '../server/zip.mjs'

let root = ''
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const WEB = [['index.html', Buffer.from('<p>hello</p>'.repeat(50))], ['game/files.json', Buffer.from('{}')]]

/** The app of a game folder with these files, in its two formats, its key in keys/ next to it. */
function apps(files = {}, name = 'my-game') {
  root ||= fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-android-'))
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, 'sprites'), { recursive: true })
  for (const [file, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), data)
  return androidApp(dir, WEB, path.join(root, 'keys'))
}
const app = async (files, name) => (await apps(files, name)).apk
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
    expect(manifestOf(await app()).orientation).toBe(6)
    expect(manifestOf(await app({ 'game.json': '{ "columns": 9, "rows": 16 }' })).orientation).toBe(7)
    // As the engine reads them: columns past the limit are the default 20, a broken file is no file.
    expect(manifestOf(await app({ 'game.json': '{ "columns": 300, "rows": 200 }' })).orientation).toBe(7)
    expect(manifestOf(await app({ 'game.json': '{ "columns": 9, "rows"' })).orientation).toBe(6)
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

describe('the Android app for Google Play', () => {
  /** The value of each attribute of a bundle's manifest, as written and as compiled, by its name. */
  function bundleManifest(aab) {
    const found = new Map()
    const one = (fields, number) => fields.find((f) => f.number === number)?.data
    const node = (bytes) => {
      const element = one(readFields(bytes), 1)
      for (const { number, data } of element ? readFields(element) : []) {
        if (number === 5) node(data)
        if (number !== 4) continue
        const fields = readFields(data)
        const compiled = one(fields, 6) && one(readFields(one(fields, 6)), 7)
        const name = one(fields, 2).toString()
        found.set(name, [...(found.get(name) ?? []), { value: one(fields, 3).toString(), number: compiled && one(readFields(compiled), 6) }])
      }
    }
    node(new Map(unzip(aab)).get('base/manifest/AndroidManifest.xml'))
    return found
  }

  it('is the same app: its id, name, version, hold, icon and files', async () => {
    const red = encodePng({ width: 1, height: 1, data: Buffer.from([255, 0, 0, 255]) })
    const { apk, aab } = await apps({ 'game.json': '{ "columns": 9, "rows": 16 }', 'sprites/icon.png': red })
    const manifest = bundleManifest(aab)
    const { version, orientation } = manifestOf(apk)
    expect(orientation).toBe(7)
    expect(manifest.get('package')[0].value).toBe('lucarne.my_game')
    expect(manifest.get('label')[0].value).toBe('my-game')
    expect(manifest.get('versionCode')).toEqual([{ value: `${version}`, number: version }])
    expect(manifest.get('screenOrientation')).toEqual([{ value: '7', number: 7 }])
    expect(manifest.get('name').map((n) => n.value)).toContain('lucarne.player.MainActivity')
    const phone = new Map(unzip(apk))
    const files = new Map(unzip(aab))
    for (const [file, data] of WEB) expect(files.get(`base/assets/web/${file}`).equals(data)).toBe(true)
    expect(files.get('base/res/drawable-nodpi-v4/icon.png').equals(phone.get('res/drawable-nodpi-v4/icon.png'))).toBe(true)
    // Both players are compiled from the same android/: `npm run android` writes them together.
    expect(files.get('base/dex/classes.dex').equals(phone.get('classes.dex'))).toBe(true)
  })

  it('is signed with the key of the phone\'s, every file of it, whatever its name', async () => {
    const long = `game/${'é'.repeat(60)}.json`
    WEB.push([long, Buffer.from('{}')])
    const { apk, aab } = await apps().finally(() => WEB.pop())
    const files = new Map(unzip(aab))
    const digest = (data) => crypto.createHash('sha256').update(data).digest('base64')
    const [manifest, list, block] = ['MANIFEST.MF', 'LUCARNE.SF', 'LUCARNE.RSA'].map((f) => files.get(`META-INF/${f}`))
    /** The sections of a JAR's manifest, each as it stands and with its values by name. */
    const sections = (bytes) => bytes.toString('latin1').split(/(?<=\r\n\r\n)/).map((raw) => {
      for (const line of raw.split('\r\n')) expect(line.length).toBeLessThanOrEqual(72)
      const text = Buffer.from(raw.replaceAll('\r\n ', ''), 'latin1').toString('utf8')
      return { raw: Buffer.from(raw, 'latin1'), ...Object.fromEntries(text.trim().split('\r\n').map((l) => l.split(': '))) }
    })
    const [, ...signed] = sections(manifest)
    expect(signed.map((s) => s.Name)).toEqual([...files.keys()].filter((f) => !f.startsWith('META-INF/')))
    expect(signed.some((s) => s.Name === `base/assets/web/${long}`)).toBe(true)
    for (const s of signed) expect(s['SHA-256-Digest']).toBe(digest(files.get(s.Name)))
    const [head, ...listed] = sections(list)
    expect(head['SHA-256-Digest-Manifest']).toBe(digest(manifest))
    expect(listed.map((s) => [s.Name, s['SHA-256-Digest']])).toEqual(signed.map((s) => [s.Name, digest(s.raw)]))

    const [, , , certificates, signers] = derParts(derParts(derParts(block)[1])[0])
    const certificate = new crypto.X509Certificate(derParts(certificates)[0])
    expect(certificate.fingerprint256).toBe(signerOf(apk).fingerprint256)
    const signature = derParts(derParts(signers)[0])[4]
    expect(crypto.verify('sha256', list, certificate.publicKey, signature.subarray(-256))).toBe(true)
  })
})
