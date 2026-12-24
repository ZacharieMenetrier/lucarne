// The game folder: every file the engine and the editor know, at its fixed name and place,
// shared by the server and the editor. Nothing points to these files: they are found here.
//
//   game.json  palette.json  board.json  texts.json  game.js  tsconfig.json  render.ts
//   lucarne/ (lucarne.d.ts, text.d.ts, docs/, shaders/, render.ts, AGENTS.md): written by `lucarne dev`
//   AGENTS.md  CLAUDE.md: seeded with the guide, then owned by the game
//   actors/<name>.ts   services/<name>.ts   code/ (helpers and .txt texts, nothing special)
//   shaders/<name>.glsl: each of these four with any folders inside (see classFile and shaderIn)
//   sprites/  tiles/  fonts/  maps/  instruments/  songs/  sounds/
//   <group>/ inside sprites/, tiles/, fonts/, maps/, songs/ or sounds/: a group, one level (see GROUP_FOLDERS)

import { NAME_RE } from './names.mjs'

export const SETTINGS_FILE = 'game.json'
export const PALETTE_FILE = 'palette.json'
/** Every text of the game in each of its languages (see texts.mjs). */
export const TEXTS_FILE = 'texts.json'
export const BOARD_FILE = 'board.json'
/** The game's code, built from actors/, services/ and code/ (see build.mjs): what the editor plays. */
export const GAME_CODE_FILE = 'game.js'
/** Written by `lucarne dev`, never edited: how the game's code is type-checked (see gametypes.mjs). */
export const TSCONFIG_FILE = 'tsconfig.json'
/**
 * Written by `lucarne dev`, never edited: what the engine gives a game folder, in one place, so
 * that a person or an AI knows what is the engine's at a glance. Always matching the engine the
 * game runs on (see gametypes.mjs).
 */
export const ENGINE_DIR = 'lucarne'
/** The types of what a game imports from 'lucarne', each documented. */
export const TYPES_FILE = 'lucarne/lucarne.d.ts'
/** The type of what a game gets by importing a text file of code/ (`code/texts.txt`): its text. */
export const TEXT_TYPES_FILE = 'lucarne/text.d.ts'
/** The guide (the engine's docs/). */
export const GUIDE_DIR = 'lucarne/docs'
/** The engine's shaders, readable: its prelude (lucarne.glsl) and its base shaders (sprite, fill, text). */
export const ENGINE_SHADERS_DIR = 'lucarne/shaders'
/** The engine's pipeline (runtime/render.ts), readable: a game copies it to RENDER_FILE to own it. */
export const ENGINE_RENDER_FILE = 'lucarne/render.ts'
/** The game's own instructions and the import for Claude Code. */
export const GAME_AGENTS_FILE = 'AGENTS.md'
export const GAME_CLAUDE_FILE = 'CLAUDE.md'
/** The engine's instructions and guide index, refreshed with the guide. */
export const ENGINE_AGENTS_FILE = 'lucarne/AGENTS.md'

export const ACTORS_DIR = 'actors'
export const SERVICES_DIR = 'services'
export const CODE_DIR = 'code'
/** The extension of a text document imported by the game's code. */
export const TEXT_EXTENSION = '.txt'
/** The game's shaders, `<name>.glsl` (see shaders.mjs): written by hand, read by the editor. */
export const SHADERS_DIR = 'shaders'
/**
 * The game's own pipeline, when it has one: a copy of lucarne/render.ts it owns, built into
 * game.js with its code, drawing in place of the engine's (decisions/drawing.md).
 */
export const RENDER_FILE = 'render.ts'

export const SPRITES_DIR = 'sprites'
/** The sprite that is the game's icon on a phone, when the game has one (see android.mjs). */
export const ICON_SPRITE = 'icon'
export const TILES_DIR = 'tiles'
export const FONTS_DIR = 'fonts'
export const MAPS_DIR = 'maps'
export const INSTRUMENTS_DIR = 'instruments'
export const SONGS_DIR = 'songs'
export const SOUNDS_DIR = 'sounds'

/**
 * The folders the editor reads, each with the endings of its files: `<name>.<ending>`. Its
 * pages write them all but shaders/, which is written by hand, as code is; the editor reads it
 * to play the game, and syncs it with GitHub.
 */
export const EDITOR_FOLDERS = {
  [SHADERS_DIR]: ['glsl'],
  [SPRITES_DIR]: ['png', 'json', 'license.txt'],
  [TILES_DIR]: ['png', 'json', 'license.txt'],
  [FONTS_DIR]: ['png', 'json', 'license.txt'],
  [MAPS_DIR]: ['json', 'license.txt'],
  [INSTRUMENTS_DIR]: ['wav', 'json', 'license.txt'],
  [SONGS_DIR]: ['json', 'license.txt'],
  [SOUNDS_DIR]: ['json', 'license.txt'],
}

/**
 * The largest picture the editor draws, in pixels either way: a sprite's frame, a tileset, a
 * font. A store takes no larger (storeformat.mjs), since no editor could open it.
 */
export const MAX_ART_SIZE = 512

/** The folders of what sits on the board. */
export const ART_FOLDERS = [SPRITES_DIR, TILES_DIR, FONTS_DIR]

/**
 * The folders whose things go in groups: a folder in one of them is a group
 * (`sprites/farm/cow.png`, `maps/caves/entrance.json`), one level deep, only a way to sort things.
 * A name stays the file's alone (`sprite('cow')`), unique among all the groups, so changing a
 * thing's group breaks nothing.
 */
export const GROUP_FOLDERS = [...ART_FOLDERS, MAPS_DIR, SONGS_DIR, SOUNDS_DIR]

/**
 * The group a file is in ("farm" for sprites/farm/cow.png), "" for none. For a
 * shader, the folders it is in, at any depth ("effects/water" for shaders/effects/water/foam.glsl):
 * its name is its file's alone too.
 */
export function groupIn(path) {
  const folders = /^shaders\/((?:[^/.][^/]*\/)+)[^/]+$/.exec(path)
  if (folders) return folders[1].slice(0, -1)
  const [dir, group, file, ...more] = path.split('/')
  return file && !more.length && GROUP_FOLDERS.includes(dir) && NAME_RE.test(group) ? group : ''
}

/** A file's path without its group: sprites/farm/cow.png → sprites/cow.png, what it is known by. */
export function withoutGroup(path) {
  const group = groupIn(path)
  return group ? path.replace(`/${group}/`, '/') : path
}

/**
 * What is wrong when two files have one name in two groups (`paths`, from the game folder), or
 * null: the game could take either.
 */
export function sameNameError(paths) {
  const seen = new Map()
  for (const path of paths) {
    // Each thing by one of its files: art by its picture, the rest by its JSON.
    if (!path.endsWith(ART_FOLDERS.includes(path.split('/')[0]) ? '.png' : '.json')) continue
    const known = withoutGroup(path)
    const other = seen.get(known)
    if (other) return `${other} and ${path} have the same name, and the game could take either: rename one, or delete it.`
    seen.set(known, path)
  }
  return null
}

/** The files the editor reads and writes at the top of the folder. */
export const EDITOR_FILES = [SETTINGS_FILE, PALETTE_FILE, BOARD_FILE, TEXTS_FILE]

/** Is it a file the editor reads and writes, in a group or not (game.js is the server's, see build.mjs)? */
export function isEditorFile(path) {
  if (EDITOR_FILES.includes(path)) return true
  const m = /^([^/]+)\/[^/]+?\.([a-z.]+)$/.exec(withoutGroup(path))
  return m !== null && (EDITOR_FOLDERS[m[1]]?.includes(m[2]) ?? false)
}

/**
 * The actor or the service a file of the game is, or null: every .ts of actors/ and services/, in
 * any folders inside them (`actors/enemies/slime.ts` is the actor slime). The folders only sort:
 * a name stays the file's alone, unique among them all (rules.mjs), so moving a file changes no map.
 */
export function classFile(path) {
  const m = /^(actors|services)\/(?:.+\/)?([^/]+)\.ts$/.exec(path)
  return m && !path.endsWith('.d.ts') ? { kind: m[1] === ACTORS_DIR ? 'actor' : 'service', name: m[2] } : null
}

/** The name of the shader a file of the game is, in any folders inside shaders/, or null. */
export function shaderIn(path) {
  return /^shaders\/(?:.+\/)?([^/]+)\.glsl$/.exec(path)?.[1] ?? null
}

/** The folders of what a game writes by hand, each with any folders inside. */
export const CODE_ROOTS = [SERVICES_DIR, ACTORS_DIR, CODE_DIR, SHADERS_DIR]

/** Is it inside one of those folders, and not that folder itself? */
export function isInCode(path) {
  return CODE_ROOTS.some((dir) => path.startsWith(`${dir}/`) && path.length > dir.length + 1)
}

/** Is it a file the game's code is built from (a .ts of actors/ or services/, anything in code/, render.ts)? */
export function isCodeSource(path) {
  return path === RENDER_FILE || path.startsWith(`${CODE_DIR}/`) || ((path.startsWith(`${ACTORS_DIR}/`) || path.startsWith(`${SERVICES_DIR}/`)) && path.endsWith('.ts'))
}
