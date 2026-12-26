// PNG files read and written without a browser (server/png.mjs): a game's icon may come from any
// tool, so every kind of PNG is read, each made here by hand.
import zlib from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { decodePng, encodePng } from '../server/png.mjs'

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

/** A PNG of these rows, each its filter then its bytes; `more`: chunks before the pixels. */
function png({ width, height, depth = 8, color, interlaced = 0, more = [] }, rows) {
  const chunk = (type, data) => {
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    return Buffer.concat([size, Buffer.from(type), data, Buffer.alloc(4)])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([depth, color, 0, 0, interlaced], 8)
  const pixels = zlib.deflateSync(Buffer.from(rows.flat()))
  // The pixels in two chunks, as large files have them.
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), ...more.map(([type, data]) => chunk(type, Buffer.from(data))), chunk('IDAT', pixels.subarray(0, 5)), chunk('IDAT', pixels.subarray(5)), chunk('IEND', Buffer.alloc(0))])
}

/** The pixels of a file, each [red, green, blue, alpha]. */
function pixels(file) {
  const { data } = decodePng(file)
  return Array.from({ length: data.length / 4 }, (_, i) => [...data.subarray(i * 4, i * 4 + 4)])
}

const [GRAY, RGB, INDEXED, GRAY_ALPHA, RGBA] = [0, 2, 3, 4, 6]

describe('a PNG', () => {
  it('comes back as it was written, see-through pixels too', () => {
    const data = Uint8Array.from({ length: 3 * 2 * 4 }, (_, i) => i * 10)
    const read = decodePng(encodePng({ width: 3, height: 2, data }))
    expect([read.width, read.height, [...read.data]]).toEqual([3, 2, [...data]])
  })

  it('is read in every kind of color', () => {
    expect(pixels(png({ width: 2, height: 1, color: RGB }, [[0, 1, 2, 3, 4, 5, 6]]))).toEqual([[1, 2, 3, 255], [4, 5, 6, 255]])
    expect(pixels(png({ width: 1, height: 1, color: RGBA }, [[0, 1, 2, 3, 4]]))).toEqual([[1, 2, 3, 4]])
    expect(pixels(png({ width: 2, height: 1, color: GRAY }, [[0, 7, 200]]))).toEqual([[7, 7, 7, 255], [200, 200, 200, 255]])
    expect(pixels(png({ width: 2, height: 1, color: GRAY_ALPHA }, [[0, 7, 0, 200, 90]]))).toEqual([[7, 7, 7, 0], [200, 200, 200, 90]])
  })

  it('is read from a palette, several pixels to a byte, its first colors see-through', () => {
    const more = [['PLTE', [255, 0, 0, 0, 255, 0, 0, 0, 255]], ['tRNS', [0, 128]]]
    const [clear, half, blue] = [[255, 0, 0, 0], [0, 255, 0, 128], [0, 0, 255, 255]]
    expect(pixels(png({ width: 3, height: 1, color: INDEXED, more }, [[0, 2, 0, 1]]))).toEqual([blue, clear, half])
    // 2 bits each: 10 00 01, then a new byte for the next row.
    expect(pixels(png({ width: 3, height: 2, depth: 2, color: INDEXED, more }, [[0, 0b10000100], [0, 0b01100000]]))).toEqual([blue, clear, half, half, blue, clear])
  })

  it('is read in few levels of gray, and in 16 bits', () => {
    expect(pixels(png({ width: 3, height: 1, depth: 1, color: GRAY }, [[0, 0b10100000]])).map((p) => p[0])).toEqual([255, 0, 255])
    expect(pixels(png({ width: 2, height: 1, depth: 4, color: GRAY }, [[0, 0x3f]])).map((p) => p[0])).toEqual([51, 255])
    expect(pixels(png({ width: 1, height: 1, depth: 16, color: RGBA }, [[0, 10, 99, 20, 99, 30, 99, 40, 99]]))).toEqual([[10, 20, 30, 40]])
  })

  it('has the one color its file calls transparent see-through', () => {
    const more = [['tRNS', [0, 1, 0, 2, 0, 3]]]
    expect(pixels(png({ width: 2, height: 1, color: RGB, more }, [[0, 1, 2, 3, 1, 2, 4]]))).toEqual([[1, 2, 3, 0], [1, 2, 4, 255]])
    expect(pixels(png({ width: 2, height: 1, color: GRAY, more: [['tRNS', [0, 7]]] }, [[0, 7, 8]])).map((p) => p[3])).toEqual([0, 255])
  })

  it('is read whichever way its rows are filtered', () => {
    // The same three rows, 50 60 70 / 51 62 73 / 50 60 70, under each filter.
    const first = [0, 50, 60, 70]
    const filtered = { none: [0, 51, 62, 73], left: [1, 51, 11, 11], up: [2, 1, 2, 3], average: [3, 26, 7, 7], paeth: [4, 1, 2, 3] }
    for (const [name, row] of Object.entries(filtered)) {
      expect(pixels(png({ width: 3, height: 2, color: GRAY }, [first, row])).map((p) => p[0]), name).toEqual([50, 60, 70, 51, 62, 73])
    }
  })

  it('that cannot be read says why', () => {
    const one = { width: 1, height: 1 }
    expect(() => decodePng(Buffer.from('GIF89a, not a PNG'))).toThrow('not a PNG file')
    expect(() => decodePng(SIGNATURE)).toThrow('not a whole PNG file')
    expect(() => decodePng(png({ ...one, height: 9, color: GRAY }, [[0, 1]]))).toThrow('not a whole PNG file')
    expect(() => decodePng(png({ ...one, color: 5 }, [[0, 1]]))).toThrow('not a PNG file this engine reads')
    expect(() => decodePng(png({ ...one, color: INDEXED }, [[0, 0]]))).toThrow('not a PNG file this engine reads')
    expect(() => decodePng(png({ ...one, color: GRAY, interlaced: 1 }, [[0, 1]]))).toThrow('save it without interlacing')
  })
})
