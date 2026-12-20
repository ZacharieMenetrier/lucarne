// A game's Android app, next to its web build, which it holds whole and plays full screen. It is
// made twice, of the same files: build/<folder>.apk, which a phone installs, and
// build/<folder>.aab, the one format Google Play takes (see aab.mjs). Made with nothing to install:
// each is the engine's Android player (android-player.apk and .aab, compiled once from android/ by
// `npm run android`) with, for each game (in the .aab, inside base/):
//
//   assets/web/…         the web build's files (see export.mjs)
//   AndroidManifest.xml  its id, name, version and the way the phone is held (see apk.mjs)
//   res/…                its icon: the first frame of its sprite `icon`, or Lucarne's
//
// then signed with the game's own key. Nothing of it is set by the game (decisions/platforms.md):
// - its id, what Android knows an app by, is made from the folder's name: lucarne.my_game;
// - its version is the time of the build, so each build installs over the one before;
// - it is held the way its screen is: upright when the screen is taller than wide.
//
// Android installs an update only when it is signed with the same key as the app it replaces. Each
// game's is made at its first build and kept out of its folder, in the person's own
// (~/.lucarne/android/<id>.pem): in the game's, it would end up on GitHub, for anyone to sign with.

import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { editBundleManifest, signBundle } from './aab.mjs'
import { editManifest, newKey, signApk } from './apk.mjs'
import { ICON_SPRITE, SETTINGS_FILE, SPRITES_DIR } from './layout.mjs'
import { decodePng, encodePng } from './png.mjs'
import { unzip, zipOf } from './zip.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const PLAYER_APK = path.join(here, 'android-player.apk')
export const PLAYER_AAB = path.join(here, 'android-player.aab')

/** Where the keys are: the same place on every computer. */
const KEYS_DIR = path.join(os.homedir(), '.lucarne', 'android')

/** What android/AndroidManifest.xml has in place of each game's own. */
const PLAYER_ID = 'lucarne.player'
const PLAYER_LABEL = 'Lucarne Player Label'
const PLAYER_VERSION = 'Lucarne Player Version'

/** Android's numbers for the two ways a phone is held, either end up (android:screenOrientation). */
const SENSOR_LANDSCAPE = 6
const SENSOR_PORTRAIT = 7

/** Versions count the minutes since this day: a number Android can hold for 4000 years. */
const FIRST_DAY = Date.UTC(2026, 0, 1)

/** The side of an icon's picture, in pixels: what the sharpest phones show. */
const ICON_SIZE = 432

/** The screen of a game whose game.json does not say, in tiles (runtime/game.ts). */
export const DEFAULT_SCREEN = { columns: 20, rows: 11 }

/**
 * The game's app, signed, in its two formats: { apk, aab }. `webFiles` are its web build's,
 * [path, bytes]. Its key is read from `keys`, or made there.
 */
export async function androidApp(gameDir, webFiles, keys = KEYS_DIR) {
  const name = path.basename(gameDir)
  const id = appId(name)
  const now = new Date()
  const icon = await gameIcon(gameDir)
  const { columns, rows } = { ...DEFAULT_SCREEN, ...JSON.parse((await read(path.join(gameDir, SETTINGS_FILE)))?.toString('utf8') ?? '{}') }
  const values = {
    texts: { [PLAYER_ID]: id, [PLAYER_LABEL]: name, [PLAYER_VERSION]: now.toISOString().slice(0, 16).replace('T', ' ') },
    versionCode: Math.floor((now.getTime() - FIRST_DAY) / 60000),
    orientation: rows > columns ? SENSOR_PORTRAIT : SENSOR_LANDSCAPE,
  }
  const filled = async (player, edit, assets) => [
    ...unzip(await fs.readFile(player)).map(([file, data]) => {
      const last = path.posix.basename(file)
      return [file, last === 'AndroidManifest.xml' ? edit(data, values) : icon?.[last] ?? data]
    }),
    ...webFiles.map(([file, data]) => [`${assets}/web/${file}`, data]),
  ]
  const apk = await filled(PLAYER_APK, editManifest, 'assets')
  const aab = await filled(PLAYER_AAB, editBundleManifest, 'base/assets')
  const key = await gameKey(keyPath(gameDir, keys), name)
  return {
    apk: signApk(zipOf(apk, { date: now, stored: ['resources.arsc'] }), key),
    aab: zipOf(signBundle(aab, key), { date: now }),
  }
}

/** The id of a game's app: lowercase letters, digits and "_", starting with a letter. */
export function appId(name) {
  const word = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  // A name in another alphabet has none of these letters: its bytes tell it from the others.
  if (!word) return `lucarne.game_${crypto.createHash('sha256').update(name).digest('hex').slice(0, 8)}`
  return `lucarne.${/^[a-z]/.test(word) ? word : `game_${word}`}`
}

/** Where the game's key is: named after the app's id. */
export function keyPath(gameDir, keys = KEYS_DIR) {
  return path.join(keys, `${appId(path.basename(gameDir))}.pem`)
}

/** The game's key, in the file `file`: made the first time, and never written over. */
async function gameKey(file, name) {
  const key = await read(file)
  if (key) return key.toString('utf8')
  const made = newKey(name)
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await fs.writeFile(file, made, { flag: 'wx', mode: 0o600 })
  return made
}

/**
 * The pictures of the game's icon, by the name they have in the player (android/res), or null
 * when the game has no sprite `icon`. The frame is drawn larger by a whole number, so that its
 * pixels stay sharp once the phone fits it to its screen, on black as the game is.
 */
async function gameIcon(gameDir) {
  const base = path.join(gameDir, SPRITES_DIR, ICON_SPRITE)
  const png = await read(`${base}.png`)
  if (!png) return null
  let sheet, meta
  try {
    sheet = decodePng(png)
    meta = JSON.parse((await read(`${base}.json`))?.toString('utf8') ?? '{}')
  } catch (err) {
    throw new Error(`The app's icon, the sprite "${ICON_SPRITE}", could not be read: ${err.message}`)
  }
  const width = Math.min(meta.frameWidth ?? sheet.width, sheet.width)
  const height = Math.min(meta.frameHeight ?? sheet.height, sheet.height)
  const scale = Math.max(1, Math.floor(ICON_SIZE / Math.max(width, height)))
  const side = Math.max(width, height) * scale
  const left = Math.floor((side - width * scale) / 2)
  const top = Math.floor((side - height * scale) / 2)
  const data = Buffer.alloc(side * side * 4)
  for (let y = 0; y < height * scale; y++) {
    for (let x = 0; x < width * scale; x++) {
      const from = (Math.floor(y / scale) * sheet.width + Math.floor(x / scale)) * 4
      sheet.data.copy(data, ((top + y) * side + left + x) * 4, from, from + 4)
    }
  }
  return {
    'icon.png': encodePng({ width: side, height: side, data }),
    'icon_back.png': encodePng({ width: 1, height: 1, data: Buffer.from([0, 0, 0, 255]) }),
  }
}

/** A file's bytes, or null when there is none. */
function read(file) {
  return fs.readFile(file).catch((err) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
}
