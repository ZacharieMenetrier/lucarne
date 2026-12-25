// Listing a folder of the game: its files, with those of its groups when its things go in groups
// (see GROUP_FOLDERS in layout.mjs), and shaders/ with all its folders. And what several parts of
// the server read of a game: its shaders, its tilesets' names, its screen.

import fs from 'node:fs/promises'
import path from 'node:path'
import { parseScreenSettings, readSettings } from '../runtime/screen-settings.mjs'
import { readOrNull } from './files.mjs'
import { GROUP_FOLDERS, SETTINGS_FILE, SHADERS_DIR, TILES_DIR, groupIn } from './layout.mjs'

/**
 * The files (not folders, not hidden) of `dir`, a folder of the game ('' for the top), sorted:
 * "cow.png", and "farm/cow.png" for one in a group. None when the folder does not exist.
 */
export async function listFiles(gameDir, dir) {
  const entries = await entriesOf(path.join(gameDir, dir))
  const names = entries.filter((e) => e.isFile()).map((e) => e.name)
  if (dir === SHADERS_DIR) return [...names.sort(), ...(await deeper(path.join(gameDir, dir), entries)).sort()]
  if (!GROUP_FOLDERS.includes(dir)) return names.sort()
  const groups = entries.filter((e) => e.isDirectory() && groupIn(`${dir}/${e.name}/-`))
  const inside = await Promise.all(groups.map(async (g) =>
    (await entriesOf(path.join(gameDir, dir, g.name))).filter((e) => e.isFile()).map((e) => `${g.name}/${e.name}`)))
  return [...names.sort(), ...inside.flat().sort()]
}

/** The game's own shaders, in any folders of shaders/, those in none first ("shaders/water/ripple.glsl"). */
export async function shaderFiles(gameDir) {
  return (await listFiles(gameDir, SHADERS_DIR)).filter((n) => n.endsWith('.glsl')).map((n) => `${SHADERS_DIR}/${n}`)
}

/** The names of the game's tilesets, sorted: tiles/<name>.png, in a group or not. */
export async function tilesetNames(gameDir) {
  const names = (await listFiles(gameDir, TILES_DIR)).map((n) => path.posix.basename(n))
  return names.filter((n) => n.endsWith('.png')).map((n) => n.slice(0, -4)).filter((n) => !n.includes("'")).sort()
}

/** The game's screen, as game.json sets it. */
export async function screenSettings(gameDir) {
  return parseScreenSettings(readSettings((await readOrNull(path.join(gameDir, SETTINGS_FILE)))?.toString('utf8') ?? null))
}

/** The files in the folders among `entries` of `abs`, at any depth. */
async function deeper(abs, entries) {
  const inside = await Promise.all(entries.filter((e) => e.isDirectory()).map(async ({ name }) => {
    const held = await entriesOf(path.join(abs, name))
    return [...held.filter((e) => e.isFile()).map((e) => e.name), ...(await deeper(path.join(abs, name), held))].map((n) => `${name}/${n}`)
  }))
  return inside.flat()
}

async function entriesOf(abs) {
  try {
    return (await fs.readdir(abs, { withFileTypes: true })).filter((e) => !e.name.startsWith('.'))
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
}
