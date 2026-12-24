// Listing a folder of the game: its files, with those of its groups when its things go in groups
// (see GROUP_FOLDERS in layout.mjs), and shaders/ with all its folders.

import fs from 'node:fs/promises'
import path from 'node:path'
import { GROUP_FOLDERS, SHADERS_DIR, groupIn } from './layout.mjs'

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
