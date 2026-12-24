// A game's Linux program: build/<folder>.sh, one file for x64 Linux, a Steam Deck included. It
// holds the web build and the engine's Linux player, which plays it in a window:
//
//   a script     what the system runs, SCRIPT_SIZE bytes: it unpacks the player the first time
//                (~/.local/share/lucarne/player-…, shared by every game made with the same one)
//                and starts it on this file
//   the player   a tar.gz: Electron, then linux-player.mjs and packed.mjs, its program
//   the game     the web build's files, and how to find them (packed.mjs)
//
// Linux has no browser that every computer has, as Windows does, so the player brings its own:
// Electron, too large for the engine's package. The first Linux build downloads it from
// Electron's releases, checks it is the very file named here, and keeps what a player needs of
// it in ~/.lucarne/linux/. Later builds need no connection (decisions/platforms.md).
//
// Nothing of it is set by the game: its id, under which its saves are kept
// (~/.local/share/<id>), is the one its Android and Windows apps have.

import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { parseScreenSettings, readSettings, screenSize } from '../runtime/screen-settings.mjs'
import { appId } from './android.mjs'
import { iconFrame, iconPicture } from './icon.mjs'
import { SETTINGS_FILE } from './layout.mjs'
import { withGame } from './packed.mjs'
import { encodePng } from './png.mjs'
import { replaceFile } from './replace.mjs'
import { TAR_END, tarOf } from './tar.mjs'
import { unzip } from './zip.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const gzip = promisify(zlib.gzip)

/** The Electron in the player, and its checksum in its release's SHASUMS256.txt: change both together. */
const ELECTRON = { version: '45.7.0', sha256: '12d485d751fd7b301898d7186704f8826e639d9d246be12edc7f3bb0090e768d' }
const ELECTRON_URL = `https://github.com/electron/electron/releases/download/v${ELECTRON.version}/electron-v${ELECTRON.version}-linux-x64.zip`

/** Where the downloaded player is kept: the same place on every computer. */
const PLAYERS_DIR = path.join(os.homedir(), '.lucarne', 'linux')
export const ELECTRON_FILE = `electron-${ELECTRON.version}-x64.tar.gz`

/** The player's program, once unpacked. */
const PROGRAM = 'lucarne-player'

/** How long the script is, filled with line breaks: where the player starts. */
export const SCRIPT_SIZE = 4096

/** The side of the window's icon, in pixels. */
const ICON_SIZE = 256

/** The game's program: `webFiles` are its web build's, [path, bytes]. Electron is read from `players`, or downloaded there. */
export async function linuxApp(gameDir, webFiles, players = PLAYERS_DIR) {
  const name = path.basename(gameDir)
  const settings = readSettings((await read(path.join(gameDir, SETTINGS_FILE)))?.toString('utf8') ?? null)
  const { width, height } = screenSize(parseScreenSettings(settings))
  const frame = await iconFrame(gameDir)
  const icon = frame ? encodePng(iconPicture(frame, ICON_SIZE)) : await fs.readFile(path.join(here, '../editor/public/icon-192.png'))

  const own = await ownFiles()
  // Named after all it holds: another engine's player is unpacked next to this one, never over it.
  const key = createHash('sha256').update(ELECTRON.sha256).update(own).digest('hex').slice(0, 16)
  // Two gzips, one after the other, are one to tar.
  const player = Buffer.concat([await electron(players), await gzip(own)])
  return withGame(Buffer.concat([script(key, player.length), player]), { name, id: appId(name), width, height }, [...webFiles, ['icon.png', icon]])
}

/** The end of the player's archive: the engine's files in it, where Electron looks for its program. */
async function ownFiles() {
  const files = [['resources/app/package.json', Buffer.from(JSON.stringify({ name: PROGRAM, type: 'module', main: 'linux-player.mjs' }))]]
  for (const file of ['linux-player.mjs', 'packed.mjs']) files.push([`resources/app/${file}`, await fs.readFile(path.join(here, file))])
  return Buffer.concat([tarOf(files), TAR_END])
}

/**
 * The start of the player's archive: Electron, without what a game has no use for (its
 * languages but one, its default page, and a sandbox helper that only works installed by root).
 */
async function electron(players) {
  const file = path.join(players, ELECTRON_FILE)
  const kept = await read(file)
  if (kept) return kept
  const zip = await download()
  const entries = unzip(zip)
    .filter(([name]) => !name.endsWith('/') && name !== 'chrome-sandbox' && name !== 'resources/default_app.asar' && (!name.startsWith('locales/') || name === 'locales/en-US.pak'))
    .map(([name, data]) => [name === 'electron' ? PROGRAM : name, data, data.toString('latin1', 0, 4) === '\x7fELF'])
  const packed = await gzip(tarOf(entries), { level: 9 })
  await fs.mkdir(players, { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, packed)
  await replaceFile(tmp, file)
  return packed
}

async function download() {
  let zip
  try {
    const res = await fetch(ELECTRON_URL)
    if (!res.ok) throw new Error(`error ${res.status}`)
    zip = Buffer.from(await res.arrayBuffer())
  } catch (err) {
    throw new Error(`The first Linux build downloads its player, and could not (${err.cause?.message ?? err.message}): connect to the internet and build again.`)
  }
  if (createHash('sha256').update(zip).digest('hex') !== ELECTRON.sha256) throw new Error(`The Linux player downloaded is not the one expected, and was not used: ${ELECTRON_URL}`)
  return zip
}

/**
 * What the system runs. Unpacked next to its place, then moved there: a player is whole or
 * absent, even when two games are opened at once or one is stopped halfway.
 *
 * Chromium's sandbox needs a right some Linuxes keep from programs that are not installed
 * (Ubuntu): it is left out there, or the game would not open. X11, which every desktop and the
 * Steam Deck's have, so that the window is the same everywhere. Steam's overlay, loaded into every
 * program it starts, is made for games that draw their own window, not for a browser.
 */
function script(key, size) {
  const text = `#!/bin/sh
# A game made with Lucarne, in one file. To play, let it run as a program and open it.
set -e
game=$(readlink -f "$0")
data="\${XDG_DATA_HOME:-$HOME/.local/share}/lucarne"
player="$data/player-${key}"
if [ ! -x "$player/${PROGRAM}" ]; then
  mkdir -p "$data"
  new=$(mktemp -d "$data/new-XXXXXX")
  trap 'rm -rf "$new"' EXIT
  tail -c +${SCRIPT_SIZE + 1} "$game" | head -c ${size} | tar -xzf - -C "$new"
  mv -T "$new" "$player" 2>/dev/null || [ -x "$player/${PROGRAM}" ]
  rm -rf "$new"
  trap - EXIT
fi
sandbox=
unshare -Ur true 2>/dev/null || sandbox=--no-sandbox
unset LD_PRELOAD
export LUCARNE_GAME="$game"
exec "$player/${PROGRAM}" --ozone-platform=x11 $sandbox
`
  const out = Buffer.alloc(SCRIPT_SIZE, '\n')
  if (out.write(text, 'utf8') !== Buffer.byteLength(text)) throw new Error('The Linux script is longer than its place.')
  return out
}

/** A file's bytes, or null when there is none. */
function read(file) {
  return fs.readFile(file).catch((err) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
}
