// A game's program for a computer: a player, the same for every game, with the game after its
// end. windows.mjs and linux.mjs make them; a Mac's app has the game in a file of its own
// (mac.mjs), after nothing. What follows the player:
//
//   the files, one after the other
//   the list   lines of text: the game's name, its id, the width and height of its screen in
//              game pixels, then each file as "path<TAB>start<TAB>length"
//   24 bytes   where the files start, how long the list is (two u64, little-endian), and MAGIC
//
// Read by windows/src/main.rs on Windows, by mac/player.swift on a Mac and by linux-player.mjs on Linux, which is packed with
// this file: it imports nothing.

/** What ends a game's program, after where its files start and how long their list is. */
export const MAGIC = 'LUCARNE1'

/** How long the end is: two numbers and MAGIC. */
export const END_SIZE = 24

/** `player` with the game after it: its name, its id, its screen, and its web build's files, [path, bytes]. */
export function withGame(player, { name, id, width, height }, webFiles) {
  let at = 0
  const lines = [oneLine(name), id, String(width), String(height)]
  for (const [file, data] of webFiles) {
    lines.push(`${file}\t${at}\t${data.length}`)
    at += data.length
  }
  const list = Buffer.from(lines.join('\n'), 'utf8')
  const end = Buffer.alloc(END_SIZE)
  end.writeBigUInt64LE(BigInt(player.length), 0)
  end.writeBigUInt64LE(BigInt(list.length), 8)
  end.write(MAGIC, 16, 'latin1')
  return Buffer.concat([player, ...webFiles.map(([, data]) => data), list, end])
}

/** Where the game's files start in its program, from the program's last END_SIZE bytes; null when it holds no game. */
export function gameStart(end) {
  if (end.length < END_SIZE || end.toString('latin1', end.length - MAGIC.length) !== MAGIC) return null
  return Number(end.readBigUInt64LE(end.length - END_SIZE))
}

/**
 * The game a program holds after its player: { name, id, width, height, files: Map(path →
 * bytes) }, or null when it holds none (the player alone). `program` is the whole file, or what
 * is left of it without its first `skipped` bytes.
 */
export function gameIn(program, skipped = 0) {
  const from = gameStart(program)
  if (from === null) return null
  const start = from - skipped
  const listed = Number(program.readBigUInt64LE(program.length - 16))
  const [name, id, width, height, ...lines] = program.toString('utf8', program.length - END_SIZE - listed, program.length - END_SIZE).split('\n')
  const files = new Map(lines.map((line) => {
    const [file, at, length] = line.split('\t')
    return [file, program.subarray(start + Number(at), start + Number(at) + Number(length))]
  }))
  return { name, id, width: Number(width), height: Number(height), files }
}

/** A name on one line: the list's lines are split at line breaks. */
export function oneLine(text) {
  return text.replace(/[\r\n\t]+/g, ' ')
}
