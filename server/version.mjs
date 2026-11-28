// A file's version: a hash of its bytes. The server and the editor compute it the same way,
// from this one file, so neither has to send it to the other: a save says the version it
// replaces, a change on disk says the version it made (see fs-plugin.mjs).
//
// 53 bits (cyrb53): two different contents of a file sharing a version is out of reach.
// Not cryptographic, and need not be: nobody forges a version, it only tells changes apart.

/** @param {Uint8Array} data @returns {string} */
export function versionOf(data) {
  let a = 0xdeadbeef ^ data.length
  let b = 0x41c6ce57 ^ data.length
  for (let i = 0; i < data.length; i++) {
    a = Math.imul(a ^ data[i], 2654435761)
    b = Math.imul(b ^ data[i], 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}
