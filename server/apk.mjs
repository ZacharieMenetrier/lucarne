// What an Android app is made of, written in Node so that nobody installs Android's tools: its
// manifest, which is in a binary format of Android's own, and its signature, without which no
// phone installs it. What goes into a game's app is android.mjs's.
//
// The formats, as Android documents them:
// - the manifest: frameworks/base/libs/androidfw/include/androidfw/ResourceTypes.h
// - the signature: APK Signature Scheme v2 (source.android.com/docs/security/features/apksigning/v2),
//   which every Android the player runs on (8 and up) reads: the older scheme is not needed.

import crypto from 'node:crypto'
import { zipEnd } from './zip.mjs'

// --- The manifest -------------------------------------------------------------------------

const STRINGS = 0x0001
const RESOURCE_IDS = 0x0180
const START_ELEMENT = 0x0102

/** The attributes changed by number, by the id Android gives each. */
export const VERSION_CODE = 0x0101021b
export const ORIENTATION = 0x0101001e

/**
 * A compiled manifest with other values: `texts` gives a new text for each one that stands
 * there for it ({ 'lucarne.player': 'lucarne.my_game' }), `versionCode` and `orientation` are
 * numbers. Throws when one of them is not in the manifest exactly once: the player was built
 * from another manifest than this code knows.
 */
export function editManifest(manifest, { texts, versionCode, orientation }) {
  const chunks = []
  for (let at = 8; at < manifest.length; at += manifest.readUInt32LE(at + 4)) {
    chunks.push(Buffer.from(manifest.subarray(at, at + manifest.readUInt32LE(at + 4))))
  }
  const strings = chunks.findIndex((c) => c.readUInt16LE(0) === STRINGS)
  const all = readStrings(chunks[strings])
  for (const [from, to] of Object.entries(texts)) {
    const found = all.flatMap((s, i) => (s === from ? [i] : []))
    if (found.length !== 1) throw new Error(`The Android player's manifest has "${from}" ${found.length} times, not once.`)
    all[found[0]] = to
  }
  chunks[strings] = writeStrings(all)

  const idChunk = chunks.find((c) => c.readUInt16LE(0) === RESOURCE_IDS)
  const ids = Array.from({ length: (idChunk.length - 8) / 4 }, (_, i) => idChunk.readUInt32LE(8 + i * 4))
  for (const [id, value] of [[VERSION_CODE, versionCode], [ORIENTATION, orientation]]) {
    let count = 0
    for (const c of chunks) {
      if (c.readUInt16LE(0) !== START_ELEMENT) continue
      const first = 16 + c.readUInt16LE(24)
      const size = c.readUInt16LE(26)
      for (let i = 0; i < c.readUInt16LE(28); i++) {
        const at = first + i * size
        if (ids[c.readUInt32LE(at + 4)] !== id) continue
        c.writeInt32LE(value, at + 16)
        count++
      }
    }
    if (count !== 1) throw new Error(`The Android player's manifest has the attribute 0x${id.toString(16)} ${count} times, not once.`)
  }

  const header = Buffer.from(manifest.subarray(0, 8))
  header.writeUInt32LE(8 + chunks.reduce((n, c) => n + c.length, 0), 4)
  return Buffer.concat([header, ...chunks])
}

/** The texts of a manifest, in the order it names them by. */
export function readStrings(chunk) {
  const count = chunk.readUInt32LE(8)
  const utf8 = (chunk.readUInt32LE(16) & 0x100) !== 0
  const start = chunk.readUInt32LE(20)
  return Array.from({ length: count }, (_, i) => {
    let at = start + chunk.readUInt32LE(28 + i * 4)
    if (utf8) {
      at += chunk[at] & 0x80 ? 2 : 1 // its length in UTF-16, not needed
      const size = chunk[at] & 0x80 ? ((chunk[at] & 0x7f) << 8) | chunk[at + 1] : chunk[at]
      at += chunk[at] & 0x80 ? 2 : 1
      return chunk.toString('utf8', at, at + size)
    }
    const long = (chunk.readUInt16LE(at) & 0x8000) !== 0
    const size = long ? ((chunk.readUInt16LE(at) & 0x7fff) << 16) | chunk.readUInt16LE(at + 2) : chunk.readUInt16LE(at)
    at += long ? 4 : 2
    return chunk.toString('utf16le', at, at + size * 2)
  })
}

function writeStrings(strings) {
  const texts = strings.map((s) => {
    if (s.length >= 0x8000) throw new Error('A text is too long for an Android manifest.')
    const size = Buffer.alloc(2)
    size.writeUInt16LE(s.length)
    return Buffer.concat([size, Buffer.from(s, 'utf16le'), Buffer.alloc(2)])
  })
  const header = Buffer.alloc(28 + strings.length * 4)
  let offset = 0
  texts.forEach((t, i) => {
    header.writeUInt32LE(offset, 28 + i * 4)
    offset += t.length
  })
  const end = Buffer.alloc((4 - (offset % 4)) % 4)
  header.writeUInt16LE(STRINGS, 0)
  header.writeUInt16LE(28, 2)
  header.writeUInt32LE(header.length + offset + end.length, 4)
  header.writeUInt32LE(strings.length, 8)
  header.writeUInt32LE(header.length, 20)
  return Buffer.concat([header, ...texts, end])
}

// --- The key ------------------------------------------------------------------------------

/** How long a key signs for, in years: Google Play refuses one that ends before 2033. */
const KEY_YEARS = 100

/**
 * A new key to sign an app with, and the certificate that goes into the app to say whose it
 * is (`name`), as one PEM text: RSA, the one kind Google Play takes.
 */
export function newKey(name) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const now = new Date()
  const until = new Date(now)
  until.setUTCFullYear(now.getUTCFullYear() + KEY_YEARS)
  const who = der(0x30, der(0x31, der(0x30, oid('550403'), der(0x0c, Buffer.from(name, 'utf8'))))) // CN=name
  const sha256WithRsa = der(0x30, oid('2a864886f70d01010b'), der(0x05))
  // The first byte between 0x40 and 0x7f: a positive number, always of the same length.
  const serial = crypto.randomBytes(16)
  serial[0] = (serial[0] & 0x3f) | 0x40
  const body = der(0x30,
    der(0xa0, der(0x02, Buffer.from([2]))), // X.509 version 3
    der(0x02, serial),
    sha256WithRsa,
    who,
    der(0x30, time(now), time(until)),
    who,
    publicKey.export({ type: 'spki', format: 'der' }))
  const signature = crypto.sign('sha256', body, privateKey)
  const certificate = der(0x30, body, sha256WithRsa, der(0x03, Buffer.from([0]), signature))
  const lines = certificate.toString('base64').match(/.{1,64}/g).join('\n')
  return `${privateKey.export({ type: 'pkcs8', format: 'pem' })}-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`
}

/** A key made by `newKey`, read back. */
export function readKey(pem) {
  return { privateKey: crypto.createPrivateKey(pem), certificate: new crypto.X509Certificate(pem.slice(pem.indexOf('-----BEGIN CERTIFICATE-----'))) }
}

/** A DER value: its tag, its length, its content. */
export function der(tag, ...content) {
  const body = Buffer.concat(content)
  const n = body.length
  const size = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff]
  return Buffer.concat([Buffer.from([tag, ...size]), body])
}

export const oid = (hex) => der(0x06, Buffer.from(hex, 'hex'))

/** A date as a certificate writes it: the year in two digits until 2049, in four after. */
function time(date) {
  const digits = date.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z'
  return date.getUTCFullYear() < 2050 ? der(0x17, Buffer.from(digits.slice(2))) : der(0x18, Buffer.from(digits))
}

// --- The signature ------------------------------------------------------------------------

const V2_BLOCK = 0x7109871a
const RSA_SHA256 = 0x0103
const CHUNK = 1024 * 1024

/** An APK (a zip, see zip.mjs), signed with a key made by `newKey`. */
export function signApk(zip, pem) {
  const { privateKey, certificate } = readKey(pem)
  const { start, end } = zipEnd(zip)
  const files = zip.subarray(0, start)
  const list = zip.subarray(start, end)
  const tail = Buffer.from(zip.subarray(end))

  const signed = Buffer.concat([
    sized(sized(u32(RSA_SHA256), sized(contentDigest([files, list, tail])))),
    sized(sized(certificate.raw)),
    sized(), // no attributes
  ])
  const signature = crypto.sign('sha256', signed, privateKey)
  const publicKey = certificate.publicKey.export({ type: 'spki', format: 'der' })
  const signer = Buffer.concat([sized(signed), sized(sized(u32(RSA_SHA256), sized(signature))), sized(publicKey)])
  const value = Buffer.concat([u32(V2_BLOCK), sized(sized(signer))])
  const size = u64(8 + value.length + 8 + 16)
  const block = Buffer.concat([size, u64(value.length), value, size, Buffer.from('APK Sig Block 42', 'latin1')])
  // The signature stands before the list of files: the end record says where that is now. What
  // is signed is the end record as it was, as the phone checking it puts it back.
  tail.writeUInt32LE(start + block.length, 16)
  return Buffer.concat([files, block, list, tail])
}

/** The digest of an APK's parts: of the digests of each of their pieces of 1 MB. */
export function contentDigest(parts) {
  const digests = []
  for (const part of parts) {
    for (let at = 0; at < part.length; at += CHUNK) {
      const piece = part.subarray(at, at + CHUNK)
      digests.push(crypto.createHash('sha256').update(Buffer.from([0xa5])).update(u32(piece.length)).update(piece).digest())
    }
  }
  return crypto.createHash('sha256').update(Buffer.from([0x5a])).update(u32(digests.length)).update(Buffer.concat(digests)).digest()
}

function u32(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}

function u64(n) {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(BigInt(n))
  return b
}

/** Bytes after their length, as every list and value of the signature is written. */
function sized(...content) {
  const body = Buffer.concat(content)
  return Buffer.concat([u32(body.length), body])
}
