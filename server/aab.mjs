// What an Android app is made of as Google Play takes it, a bundle (AAB), written in Node like the
// app itself (apk.mjs): its manifest, which is here a protocol buffer, and its signature. Google
// makes from it the app each phone downloads, and signs that one with a key of its own: the
// signature here only says who sends the bundle. What goes into a game's is android.mjs's.
//
// The formats:
// - the bundle: developer.android.com/guide/app-bundle/app-bundle-format
// - the manifest: XmlNode in frameworks/base/tools/aapt2/Resources.proto
// - the signature: a signed JAR's (docs.oracle.com/en/java/javase/21/docs/specs/jar/jar.html),
//   with its block as PKCS #7 (RFC 2315).

import crypto from 'node:crypto'
import { ORIENTATION, VERSION_CODE, der, oid, readKey } from './apk.mjs'

// --- The manifest -------------------------------------------------------------------------

/** The fields read here, by their numbers in Resources.proto. */
const NODE_ELEMENT = 1
const ELEMENT_ATTRIBUTE = 4
const ELEMENT_CHILD = 5
const ATTRIBUTE_VALUE = 3
const ATTRIBUTE_ID = 5
const ATTRIBUTE_COMPILED = 6
const ITEM_PRIMITIVE = 7
const PRIMITIVE_INT = 6

/** The same as `editManifest` (apk.mjs), for a manifest compiled for a bundle. */
export function editBundleManifest(manifest, { texts, versionCode, orientation }) {
  const numbers = new Map([[VERSION_CODE, versionCode], [ORIENTATION, orientation]])
  const found = new Map([...Object.keys(texts), ...numbers.keys()].map((what) => [what, 0]))
  const attribute = (bytes) => {
    const fields = readFields(bytes)
    const value = fields.find((f) => f.number === ATTRIBUTE_VALUE)
    const id = fields.find((f) => f.number === ATTRIBUTE_ID)?.data
    if (numbers.has(id)) {
      found.set(id, found.get(id) + 1)
      value.data = Buffer.from(`${numbers.get(id)}`)
      fields.find((f) => f.number === ATTRIBUTE_COMPILED).data = writeFields([
        { number: ITEM_PRIMITIVE, data: writeFields([{ number: PRIMITIVE_INT, data: numbers.get(id) }]) },
      ])
    }
    const text = value?.data.toString('utf8')
    if (Object.hasOwn(texts, text)) {
      found.set(text, found.get(text) + 1)
      value.data = Buffer.from(texts[text])
    }
    return writeFields(fields)
  }
  const element = (bytes) => change(bytes, { [ELEMENT_ATTRIBUTE]: attribute, [ELEMENT_CHILD]: node })
  const node = (bytes) => change(bytes, { [NODE_ELEMENT]: element })
  const edited = node(manifest)
  for (const [what, count] of found) {
    if (count !== 1) throw new Error(`The Android player's bundle manifest has "${what}" ${count} times, not once.`)
  }
  return edited
}

/** A message with some of its fields changed: `by` gives each one's new bytes, by its number. */
function change(bytes, by) {
  return writeFields(readFields(bytes).map((f) => (by[f.number] ? { ...f, data: by[f.number](f.data) } : f)))
}

/** The fields of a protocol buffer message, in order: numbers as numbers, the rest as bytes. */
export function readFields(bytes) {
  const fields = []
  let at = 0
  const varint = () => {
    let n = 0
    for (let scale = 1; ; scale *= 128) {
      const byte = bytes[at++]
      n += (byte & 0x7f) * scale
      if (byte < 0x80) return n
    }
  }
  while (at < bytes.length) {
    const key = varint()
    const type = key & 7
    if (type !== 0 && type !== 2) throw new Error(`The Android player's bundle manifest has a field of type ${type}.`)
    const n = varint()
    fields.push({ number: key >>> 3, data: type === 0 ? n : bytes.subarray(at, at + n) })
    if (type === 2) at += n
  }
  return fields
}

/** A protocol buffer message of these fields. */
export function writeFields(fields) {
  return Buffer.concat(fields.flatMap(({ number, data }) =>
    typeof data === 'number' ? [varint(number * 8), varint(data)] : [varint(number * 8 + 2), varint(data.length), data]))
}

function varint(n) {
  const bytes = []
  for (; n >= 128; n = Math.floor(n / 128)) bytes.push((n % 128) | 0x80)
  return Buffer.from([...bytes, n])
}

// --- The signature ------------------------------------------------------------------------

const SHA256 = '608648016503040201'
const RSA = '2a864886f70d010101'
const PKCS7_DATA = '2a864886f70d010701'
const PKCS7_SIGNED = '2a864886f70d010702'

/**
 * The files of a bundle ([path, bytes]) with the three that sign them, made with a key of
 * `newKey` (apk.mjs): the digest of each file, the digests of those, and their signature.
 */
export function signBundle(entries, pem) {
  const head = lines(['Manifest-Version', '1.0'])
  const sections = entries.map(([name, data]) => [name, lines(['Name', name], ['SHA-256-Digest', digest(data)])])
  const manifest = Buffer.concat([head, ...sections.map(([, section]) => section)])
  const list = Buffer.concat([
    lines(['Signature-Version', '1.0'], ['SHA-256-Digest-Manifest', digest(manifest)]),
    ...sections.map(([name, section]) => lines(['Name', name], ['SHA-256-Digest', digest(section)])),
  ])
  return [['META-INF/MANIFEST.MF', manifest], ['META-INF/LUCARNE.SF', list], ['META-INF/LUCARNE.RSA', signatureBlock(list, pem)], ...entries]
}

const digest = (data) => crypto.createHash('sha256').update(data).digest('base64')

/** A section of a JAR's manifest: "Name: value" lines of 72 bytes at most, then an empty one. */
function lines(...pairs) {
  const out = []
  for (const [name, value] of pairs) {
    const line = Buffer.from(`${name}: ${value}`, 'utf8')
    out.push(line.subarray(0, 70), Buffer.from('\r\n'))
    // What does not fit goes on after a space.
    for (let at = 70; at < line.length; at += 69) out.push(Buffer.from(' '), line.subarray(at, at + 69), Buffer.from('\r\n'))
  }
  return Buffer.concat([...out, Buffer.from('\r\n')])
}

/** The PKCS #7 signature of `data`, which it does not hold, with the certificate of its key. */
function signatureBlock(data, pem) {
  const { privateKey, certificate } = readKey(pem)
  // A certificate: its body, whose fields are the version, the serial number, the algorithm, the issuer…
  const [, serial, , issuer] = derParts(derParts(certificate.raw)[0])
  const one = der(0x02, Buffer.from([1]))
  const algorithm = (id) => der(0x30, oid(id), der(0x05))
  const signer = der(0x30, one, der(0x30, issuer, serial), algorithm(SHA256), algorithm(RSA), der(0x04, crypto.sign('sha256', data, privateKey)))
  const signed = der(0x30, one, der(0x31, algorithm(SHA256)), der(0x30, oid(PKCS7_DATA)), der(0xa0, certificate.raw), der(0x31, signer))
  return der(0x30, oid(PKCS7_SIGNED), der(0xa0, signed))
}

/** The values inside a DER value, each whole: its tag, its length, its content. */
export function derParts(value) {
  const header = (at) => {
    const first = value[at + 1]
    const more = first < 0x80 ? 0 : first & 0x7f
    return { start: at + 2 + more, length: more ? value.readUIntBE(at + 2, more) : first }
  }
  const { start, length } = header(0)
  const parts = []
  for (let at = start; at < start + length; ) {
    const part = header(at)
    parts.push(value.subarray(at, part.start + part.length))
    at = part.start + part.length
  }
  return parts
}
