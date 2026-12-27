// A game's Mac app: build/<folder>.app.zip, which a Mac unpacks into <folder>.app when it is
// opened. It holds the web build whole and plays it in a window. Made with nothing to install, on
// any system: the app is the engine's Mac player (mac-player.zip, compiled once from mac/ by
// `npm run mac`, for Apple Silicon and Intel) with, for each game (in Contents/):
//
//   Resources/game        the web build's files (see export.mjs), laid out as in packed.mjs
//   Resources/icon.icns   the first frame of its sprite `icon` (icon.mjs), or Lucarne's
//   Info.plist            its name, its id and its version
//
// A zip because a Mac app is a folder, and only a zip can be made everywhere and is opened by
// every Mac.
//
// The app is signed ad hoc, by nobody: a Mac runs no program without a signature, and says of an
// app that does not match its own that it is damaged. A signature is a list of the hashes of what
// the app holds, so that the player's, made by Apple's codesign, only needs the hashes of what
// changed, and the app's id, written over the player's: they have the same length (`sign`).
// macOS still asks once whether to open an app Apple does not know (Privacy & Security).
//
// Nothing of it is set by the game (decisions/platforms.md): its id, under which macOS keeps
// its saves (~/Library/WebKit/<id>), is the one its other apps have, written as a Mac takes it.

import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { screenSize } from '../runtime/screen-settings.mjs'
import { appId, versionNumber } from './android.mjs'
import { screenSettings } from './gamefiles.mjs'
import { iconFrame, iconPicture, smaller } from './icon.mjs'
import { oneLine, withGame } from './packed.mjs'
import { encodePng } from './png.mjs'
import { unzip, zipOf } from './zip.mjs'

/**
 * The player: its app's files, from Contents/. Zipped rather than as they are: packaging the desktop
 * app signs every program in it again (app/electron-builder.config.cjs), which would undo this one's.
 */
export const PLAYER_ZIP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mac-player.zip')

/** What the player is signed as: longer than a game's id, which is written over it. */
export const PLAYER_ID = 'lucarne.player.'.padEnd(128, '-')

const PROGRAM = 'Contents/MacOS/player'
const INFO = 'Contents/Info.plist'
const HASHES = 'Contents/_CodeSignature/CodeResources'

/** An icon's picture, and the rounded tile in it: Apple's grid, which macOS expects of every app. */
const ICON_SIZE = 1024
const TILE = { at: 100, size: 824, radius: 185 }

/** The pictures of a Mac's icon, by the name of each in an .icns: 128 to 512 points, and the small ones for sharp screens. */
const ICON_KINDS = [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]

/** The game's app, zipped: `webFiles` are its web build's, [path, bytes]. */
export async function macApp(gameDir, webFiles) {
  const name = path.basename(gameDir)
  const { width, height } = screenSize(await screenSettings(gameDir))
  const now = new Date()
  // A Mac's ids have letters, digits, "-" and ".", and no "_".
  const id = appId(name).replaceAll('_', '-')
  const player = new Map(unzip(await fs.readFile(PLAYER_ZIP)))
  const frame = await iconFrame(gameDir)
  const app = sign(player, id, {
    [INFO]: Buffer.from(infoOf(player.get(INFO).toString('utf8'), {
      Id: id,
      Name: oneLine(name),
      Day: `${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}`,
      Version: String(versionNumber(now)),
    })),
    'Contents/Resources/game': withGame(Buffer.alloc(0), { name, id, width, height }, webFiles),
    ...(frame && { 'Contents/Resources/icon.icns': icnsOf(tilePicture(frame)) }),
  })
  return zipOf([...app].map(([file, data]) => [`${name}.app/${file}`, data, file === PROGRAM]), { date: now })
}

/** The player's Info.plist with the game's values in place of its own ("Lucarne Player Name"). */
function infoOf(plist, values) {
  return plist.replace(/<string>Lucarne Player (\w+)<\/string>/g, (_, key) => `<string>${escapeXml(values[key])}</string>`)
}

/**
 * The app's files with `changed` in place of the player's, and its signature made theirs. The
 * signature is in two places: a list of the resources' hashes (HASHES), and, in the program, once
 * for each kind of processor, the app's id and the hashes of its Info.plist and of that list.
 */
function sign(player, id, changed) {
  const app = new Map([...player, ...Object.entries(changed)])
  let hashes = player.get(HASHES).toString('utf8')
  for (const file of Object.keys(changed).filter((f) => f !== INFO)) {
    for (const kind of ['sha1', 'sha256']) {
      const [old, now] = [player, app].map((files) => hash(files.get(file), kind).toString('base64'))
      if (!hashes.includes(old)) throw stale(`its signature does not list ${file}`)
      hashes = hashes.replaceAll(old, now)
    }
  }
  app.set(HASHES, Buffer.from(hashes))

  const program = Buffer.from(player.get(PROGRAM))
  for (const file of [INFO, HASHES]) writeOver(program, hash(player.get(file)), hash(app.get(file)), file)
  // What is left of the player's id is emptied: the first empty byte ends the game's.
  const own = Buffer.alloc(PLAYER_ID.length)
  own.write(id.slice(0, PLAYER_ID.length), 'latin1')
  writeOver(program, Buffer.from(PLAYER_ID), own, 'its id')
  app.set(PROGRAM, program)
  return app
}

/** Writes `now` over `old`, as long, wherever it is in the program. */
function writeOver(program, old, now, what) {
  let at = program.indexOf(old)
  if (at < 0) throw stale(`its program does not hold ${what}`)
  for (; at >= 0; at = program.indexOf(old, at + old.length)) now.copy(program, at)
}

const hash = (data, kind = 'sha256') => createHash(kind).update(data).digest()

const stale = (why) => new Error(`The Mac player cannot be signed for a game (${why}): build it again with \`npm run mac\`.`)

/**
 * A frame as a Mac's icon: filling Apple's rounded tile, on black as the game is. A Mac shows an
 * app's icon as it is, or, since macOS 26, shrunk on a gray tile when it is no such tile.
 */
function tilePicture(frame) {
  const side = Math.max(frame.width, frame.height)
  const square = iconPicture(frame, side)
  const data = Buffer.alloc(ICON_SIZE * ICON_SIZE * 4)
  for (let y = 0; y < TILE.size; y++) {
    for (let x = 0; x < TILE.size; x++) {
      const from = (Math.floor((y * side) / TILE.size) * side + Math.floor((x * side) / TILE.size)) * 4
      const to = ((TILE.at + y) * ICON_SIZE + TILE.at + x) * 4
      const alpha = square.data[from + 3] / 255
      for (let c = 0; c < 3; c++) data[to + c] = Math.round(square.data[from + c] * alpha)
      data[to + 3] = Math.round(255 * inTile(x + 0.5, y + 0.5))
    }
  }
  return { width: ICON_SIZE, height: ICON_SIZE, data }
}

/** How much of the pixel around this point of the tile is in it: less than 1 on the edge of a corner. */
function inTile(x, y) {
  const out = (at) => Math.max(TILE.radius - at, at - (TILE.size - TILE.radius), 0)
  return Math.min(1, Math.max(0, TILE.radius - Math.hypot(out(x), out(y)) + 0.5))
}

/** A picture of ICON_SIZE as a Mac's icon file: each size a PNG, after its name and its length. */
export function icnsOf(picture) {
  const pngs = new Map([...new Set(ICON_KINDS.map(([, size]) => size))].map((size) => [size, encodePng(size === picture.width ? picture : smaller(picture, size))]))
  const part = (name, data) => {
    const head = Buffer.alloc(8)
    head.write(name, 0, 'latin1')
    head.writeUInt32BE(8 + data.length, 4)
    return Buffer.concat([head, data])
  }
  return part('icns', Buffer.concat(ICON_KINDS.map(([name, size]) => part(name, pngs.get(size)))))
}

function escapeXml(text) {
  return text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
}
