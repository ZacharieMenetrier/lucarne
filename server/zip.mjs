// Zip files, written and read: a game's web build (export.mjs), its Mac app (mac.mjs) and its
// Android app (android.mjs), an APK being a zip.

import zlib from 'node:zlib'

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data) {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** The DOS time and date of a zip entry: the build's own time, the same for every file. */
function dosTime(date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

/**
 * A zip of `entries` ([path, bytes, runs], paths with "/", `runs` for a program): each file deflated, or stored when that
 * is no smaller (PNGs, already compressed). `stored` names files never to deflate, and each
 * stored file starts on a multiple of 4 bytes: Android reads an app's resources in place.
 */
export function zipOf(entries, { date = new Date(), stored: plain = [] } = {}) {
  const { time, date: day } = dosTime(date)
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, data, runs] of entries) {
    const nameBytes = Buffer.from(name, 'utf8')
    const deflated = zlib.deflateRawSync(data, { level: 9 })
    const stored = plain.includes(name) || deflated.length >= data.length
    const body = stored ? data : deflated
    const crc = crc32(data)
    const extra = stored ? padding(offset + 30 + nameBytes.length) : Buffer.alloc(0)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed: 2.0
    local.writeUInt16LE(0x0800, 6) // names in UTF-8
    local.writeUInt16LE(stored ? 0 : 8, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(day, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(extra.length, 28)
    locals.push(local, nameBytes, extra, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4) // made by: 2.0
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(stored ? 0 : 8, 10)
    central.writeUInt16LE(time, 12)
    central.writeUInt16LE(day, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    // Only a Unix's files say they are programs: made by one, with its rights (rwxr-xr-x).
    if (runs) {
      central.writeUInt8(3, 5)
      central.writeUInt32LE(0o100755 * 0x10000, 38)
    }
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBytes)
    offset += local.length + nameBytes.length + extra.length + body.length
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

/**
 * The extra field that makes a file's bytes start on a multiple of 4, when they would start at
 * `at` without it: empty when they already do. 0xD935 is the field Android's own tools use.
 */
function padding(at) {
  if (at % 4 === 0) return Buffer.alloc(0)
  const size = 6 + ((4 - ((at + 6) % 4)) % 4)
  const extra = Buffer.alloc(size)
  extra.writeUInt16LE(0xd935, 0)
  extra.writeUInt16LE(size - 4, 2)
  extra.writeUInt16LE(4, 4)
  return extra
}

/** Where a zip's list of files starts, how long it is, and where the zip's end record is. */
export function zipEnd(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) throw new Error('Not a zip file.')
  return { end, count: zip.readUInt16LE(end + 10), size: zip.readUInt32LE(end + 12), start: zip.readUInt32LE(end + 16) }
}

/** Every file of a zip, as `zipOf` takes them: [path, bytes], in the zip's order. */
export function unzip(zip) {
  let { start: at, count } = zipEnd(zip)
  const entries = []
  for (; count > 0; count--) {
    const method = zip.readUInt16LE(at + 10)
    const nameLength = zip.readUInt16LE(at + 28)
    const local = zip.readUInt32LE(at + 42)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const body = zip.subarray(start, start + zip.readUInt32LE(at + 20))
    entries.push([name, method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body)])
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return entries
}
