// PNG files to and from pixels, without a browser: a game's icon, drawn from its sprite
// `icon` (android.mjs). The editor reads and writes its own through the browser (editor/src/png.ts).

import zlib from 'node:zlib'

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
/** Samples per pixel, by color type: gray, RGB, palette, gray and alpha, RGBA. */
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

/** A picture: `data` is its pixels row by row, 4 bytes each (red, green, blue, alpha). */

/** Reads a PNG of any kind but interlaced ones, which no pixel art tool writes. */
export function decodePng(bytes) {
  const file = Buffer.from(bytes)
  if (!file.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG file')
  let header = null
  let palette = null
  let transparent = null
  const packed = []
  for (let at = 8; at + 8 <= file.length; ) {
    const size = file.readUInt32BE(at)
    const type = file.toString('latin1', at + 4, at + 8)
    const data = file.subarray(at + 8, at + 8 + size)
    if (type === 'IHDR') header = data
    else if (type === 'PLTE') palette = data
    else if (type === 'tRNS') transparent = data
    else if (type === 'IDAT') packed.push(data)
    else if (type === 'IEND') break
    at += 12 + size
  }
  if (!header || !packed.length) throw new Error('not a whole PNG file')
  const width = header.readUInt32BE(0)
  const height = header.readUInt32BE(4)
  const depth = header[8]
  const color = header[9]
  const channels = CHANNELS[color]
  if (!channels || (color === 3 && !palette)) throw new Error('not a PNG file this engine reads')
  if (header[12]) throw new Error('an interlaced PNG: save it without interlacing')

  const stride = Math.ceil((width * channels * depth) / 8)
  const rows = unfilter(zlib.inflateSync(Buffer.concat(packed)), stride, height, Math.max(1, (channels * depth) >> 3))
  // A sample as it is in the file: several to a byte under 8 bits, the high byte of 16.
  const sample = (y, i) => {
    const row = y * stride
    if (depth === 8) return rows[row + i]
    if (depth === 16) return rows[row + i * 2]
    return (rows[row + ((i * depth) >> 3)] >> (8 - depth - ((i * depth) % 8))) & ((1 << depth) - 1)
  }
  const max = depth < 8 ? (1 << depth) - 1 : 255
  // The one color a gray or RGB picture calls transparent.
  const clear = transparent && color !== 3 ? Array.from({ length: channels }, (_, c) => transparent.readUInt16BE(c * 2) >> (depth === 16 ? 8 : 0)) : null

  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4
      const s = Array.from({ length: channels }, (_, c) => sample(y, x * channels + c))
      if (color === 3) {
        palette.copy(data, out, s[0] * 3, s[0] * 3 + 3)
        data[out + 3] = transparent?.[s[0]] ?? 255
        continue
      }
      const [r, g, b] = color === 0 || color === 4 ? [s[0], s[0], s[0]] : s
      data[out] = (r * 255) / max
      data[out + 1] = (g * 255) / max
      data[out + 2] = (b * 255) / max
      data[out + 3] = color === 4 ? s[1] : color === 6 ? s[3] : clear?.every((v, c) => v === s[c]) ? 0 : 255
    }
  }
  return { width, height, data }
}

/** Undoes the filter each row was written with (the PNG format's five), in place of its first byte. */
function unfilter(raw, stride, height, step) {
  if (raw.length < (stride + 1) * height) throw new Error('not a whole PNG file')
  const out = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    for (let i = 0; i < stride; i++) {
      const at = y * stride + i
      const left = i >= step ? out[at - step] : 0
      const up = y ? out[at - stride] : 0
      const corner = y && i >= step ? out[at - stride - step] : 0
      const guess = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? paeth(left, up, corner) : 0
      out[at] = raw[y * (stride + 1) + 1 + i] + guess
    }
  }
  return out
}

function paeth(left, up, corner) {
  const p = left + up - corner
  const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)]
  return a <= b && a <= c ? left : b <= c ? up : corner
}

/** Writes a picture as a PNG, in RGBA. */
export function encodePng({ width, height, data }) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1)
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per sample
  header[9] = 6 // RGBA
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const size = Buffer.alloc(4)
  size.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(zlib.crc32(body))
  return Buffer.concat([size, body, crc])
}
