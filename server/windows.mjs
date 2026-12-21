// A game's Windows app: build/<folder>.exe, next to its web build, which it holds whole and plays
// in a window. Made with nothing to install: the app is the engine's Windows player
// (windows-player.exe, compiled once from windows/ by `npm run windows`) with, for each game:
//
//   after its end   the web build's files (see export.mjs), and how to find them (the layout
//                   is described in windows/src/main.rs)
//   its icon        the first frame of its sprite `icon` (icon.mjs), drawn over the player's
//                   own pictures, in place; Lucarne's when it has none
//   its name        in place of the player's, in what Windows says the program is
//
// Nothing of it is set by the game (decisions/platforms.md): its id, under which Windows keeps
// its saves (%LOCALAPPDATA%\<id>), is the one its Android app has; its window opens as big as
// its screen allows at a whole number of pixels per game pixel.
//
// The exe is not signed: Windows asks once, before running it the first time, whether to run
// a program from an unknown publisher (SmartScreen: More info, then Run anyway).

import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseScreenSettings, readSettings, screenSize } from '../runtime/screen-settings.mjs'
import { appId } from './android.mjs'
import { iconFrame, iconPicture } from './icon.mjs'
import { SETTINGS_FILE } from './layout.mjs'

export const PLAYER_EXE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'windows-player.exe')

/** What ends a game's exe, after where its files start and how long their list is. */
export const MAGIC = 'LUCARNE1'

/** What windows/player.rc names the player, in its 64 characters: a game's exe has its own name there. */
export const PLAYER_NAME = 'Lucarne Player'.padEnd(64)

/** Windows' number for icons among a program's resources (RT_ICON). */
const ICON_RESOURCE = 3

/** The game's app: `webFiles` are its web build's, [path, bytes]. */
export async function windowsApp(gameDir, webFiles) {
  const name = path.basename(gameDir)
  const settings = readSettings((await read(path.join(gameDir, SETTINGS_FILE)))?.toString('utf8') ?? null)
  const { width, height } = screenSize(parseScreenSettings(settings))
  const exe = Buffer.from(await fs.readFile(PLAYER_EXE))
  nameIn(exe, name)
  const frame = await iconFrame(gameDir)
  if (frame) for (const picture of iconPictures(exe)) drawIcon(exe, picture, iconPicture(frame, picture.size))

  let at = 0
  const lines = [oneLine(name), appId(name), String(width), String(height)]
  for (const [file, data] of webFiles) {
    lines.push(`${file}\t${at}\t${data.length}`)
    at += data.length
  }
  const list = Buffer.from(lines.join('\n'), 'utf8')
  const end = Buffer.alloc(24)
  end.writeBigUInt64LE(BigInt(exe.length), 0)
  end.writeBigUInt64LE(BigInt(list.length), 8)
  end.write(MAGIC, 16, 'latin1')
  return Buffer.concat([exe, ...webFiles.map(([, data]) => data), list, end])
}

/**
 * The files a game's exe holds after its end: { name, id, width, height, files: Map(path →
 * bytes) }, or null when it holds none (the player alone). What the player reads, read here.
 */
export function gameIn(exe) {
  if (exe.length < 24 || exe.toString('latin1', exe.length - 8) !== MAGIC) return null
  const start = Number(exe.readBigUInt64LE(exe.length - 24))
  const listed = Number(exe.readBigUInt64LE(exe.length - 16))
  const [name, id, width, height, ...lines] = exe.toString('utf8', exe.length - 24 - listed, exe.length - 24).split('\n')
  const files = new Map(lines.map((line) => {
    const [file, from, length] = line.split('\t')
    return [file, exe.subarray(start + Number(from), start + Number(from) + Number(length))]
  }))
  return { name, id, width: Number(width), height: Number(height), files }
}

/** A name on one line: the list's lines are split at line breaks. */
function oneLine(text) {
  return text.replace(/[\r\n\t]+/g, ' ')
}

/**
 * Writes the game's name over the player's, where Windows reads what the program is (Task
 * Manager, the file's properties): as long, the rest left empty, which ends it.
 */
function nameIn(exe, name) {
  const placeholder = Buffer.from(PLAYER_NAME, 'utf16le')
  const own = Buffer.alloc(placeholder.length)
  own.write(oneLine(name).slice(0, PLAYER_NAME.length), 'utf16le')
  let found = 0
  for (let at = exe.indexOf(placeholder); at >= 0; at = exe.indexOf(placeholder, at + placeholder.length)) {
    own.copy(exe, at)
    found++
  }
  if (!found) throw new Error('The Windows player has no name to replace: build it again with `npm run windows`.')
}

/**
 * The player's icon pictures, each where its pixels are in the exe: { size, at } (at: the
 * BITMAPINFOHEADER of an uncompressed 32-bit picture, as windows/player.rc's icon is made).
 */
export function iconPictures(exe) {
  const pe = exe.readUInt32LE(0x3c)
  if (exe.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('The Windows player is not a program.')
  const sections = exe.readUInt16LE(pe + 6)
  const optional = pe + 24
  const optionalSize = exe.readUInt16LE(pe + 20)
  // The resources are the third of the optional header's directories (64-bit: after 112 bytes).
  const resources = exe.readUInt32LE(optional + 112 + 2 * 8)
  const table = optional + optionalSize
  const fileAt = (rva) => {
    for (let i = 0; i < sections; i++) {
      const s = table + i * 40
      const start = exe.readUInt32LE(s + 12)
      if (rva >= start && rva < start + Math.max(exe.readUInt32LE(s + 8), exe.readUInt32LE(s + 16))) return rva - start + exe.readUInt32LE(s + 20)
    }
    throw new Error('The Windows player\'s resources could not be read.')
  }
  const root = fileAt(resources)
  // A directory's entries, by id: each a directory (the high bit) or, at the last level, data.
  const entries = (dir) => {
    const count = exe.readUInt16LE(dir + 12) + exe.readUInt16LE(dir + 14)
    return Array.from({ length: count }, (_, i) => ({ id: exe.readUInt32LE(dir + 16 + i * 8), to: exe.readUInt32LE(dir + 20 + i * 8) }))
  }
  const icons = entries(root).find((e) => e.id === ICON_RESOURCE)
  if (!icons) throw new Error('The Windows player has no icon: build it again with `npm run windows`.')
  const out = []
  for (const icon of entries(root + (icons.to & 0x7fffffff))) {
    for (const language of entries(root + (icon.to & 0x7fffffff))) {
      const data = fileAt(exe.readUInt32LE(root + language.to))
      const size = exe.readInt32LE(data + 4)
      if (exe.readUInt32LE(data) !== 40 || exe.readUInt16LE(data + 14) !== 32 || exe.readUInt32LE(data + 16) !== 0) {
        throw new Error('The Windows player\'s icon is compressed: build it again with `npm run windows`.')
      }
      out.push({ size, at: data })
    }
  }
  return out
}

/** Draws `picture` (RGBA, as big as the icon's picture) over the icon picture at `at`. */
function drawIcon(exe, { size, at }, picture) {
  exe.set(iconBitmap(picture).subarray(40), at + 40)
}

/**
 * A picture as Windows keeps an icon's (an ICO's or a program's): its header, its pixels in
 * BGRA from the bottom row up, then a mask of one bit per pixel, unused with 32 bits.
 */
export function iconBitmap({ width, height, data }) {
  const maskRow = Math.ceil(width / 32) * 4
  const out = Buffer.alloc(40 + width * height * 4 + maskRow * height)
  out.writeUInt32LE(40, 0)
  out.writeInt32LE(width, 4)
  out.writeInt32LE(height * 2, 8)
  out.writeUInt16LE(1, 12)
  out.writeUInt16LE(32, 14)
  out.writeUInt32LE(width * height * 4 + maskRow * height, 20)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4
      const to = 40 + ((height - 1 - y) * width + x) * 4
      out[to] = data[from + 2]
      out[to + 1] = data[from + 1]
      out[to + 2] = data[from]
      out[to + 3] = data[from + 3]
    }
  }
  return out
}

/** A file's bytes, or null when there is none. */
function read(file) {
  return fs.readFile(file).catch((err) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
}
