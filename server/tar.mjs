// Tar archives, written: a game's Linux player (linux.mjs), unpacked by the tar every Linux has.

const BLOCK = 512

/** What ends an archive: two empty blocks. */
export const TAR_END = Buffer.alloc(BLOCK * 2)

/**
 * The files of an archive, `entries` ([path, bytes, runs], paths with "/", `runs` for a
 * program), without what ends it (TAR_END): one part can follow another.
 */
export function tarOf(entries) {
  const blocks = []
  for (const [name, data, runs] of entries) {
    if (Buffer.byteLength(name) > 100) throw new Error(`${name}: too long a path for an archive.`)
    const header = Buffer.alloc(BLOCK)
    header.write(name, 0, 'utf8')
    header.write(runs ? '0000755\0' : '0000644\0', 100, 'latin1')
    header.write('0000000\0', 108, 'latin1') // owner
    header.write('0000000\0', 116, 'latin1') // group
    header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 'latin1')
    header.write('00000000000\0', 136, 'latin1') // time: always the same, so is the archive
    header.write('        ', 148, 'latin1') // the sum below is made with spaces in its place
    header.write('0', 156, 'latin1') // a file
    header.write('ustar\0' + '00', 257, 'latin1')
    let sum = 0
    for (const byte of header) sum += byte
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1')
    blocks.push(header, data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK))
  }
  return Buffer.concat(blocks)
}
