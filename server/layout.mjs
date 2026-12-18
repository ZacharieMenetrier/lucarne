// The game folder: every file the engine and the editor know, at its fixed name and place,
// shared by the server and the editor. Nothing points to these files: they are found here.
//
//   game.json  palette.json  board.json  game.js  tsconfig.json  render.ts
//   lucarne/ (lucarne.d.ts, docs/, shaders/, render.ts)  .claude/rules/lucarne.md: the engine's, written by `lucarne dev`
//   actors/<name>.ts   services/<name>.ts   code/ (helpers, nothing special)   shaders/<name>.glsl
//   sprites/  tiles/  fonts/  maps/  instruments/  songs/  sounds/

export const SETTINGS_FILE = 'game.json'
export const PALETTE_FILE = 'palette.json'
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
/** The guide (the engine's docs/). */
export const GUIDE_DIR = 'lucarne/docs'
/** The engine's shaders, readable: its prelude (lucarne.glsl) and its base shaders (sprite, fill, text). */
export const ENGINE_SHADERS_DIR = 'lucarne/shaders'
/** The engine's pipeline (runtime/render.ts), readable: a game copies it to RENDER_FILE to own it. */
export const ENGINE_RENDER_FILE = 'lucarne/render.ts'
/** The guide's index, where Claude Code loads it at the start of every session in the folder. */
export const AGENT_RULES_FILE = '.claude/rules/lucarne.md'

export const ACTORS_DIR = 'actors'
export const SERVICES_DIR = 'services'
export const CODE_DIR = 'code'
/** The game's shaders, `<name>.glsl` (see shaders.mjs): written by hand, read by the editor. */
export const SHADERS_DIR = 'shaders'
/**
 * The game's own pipeline, when it has one: a copy of lucarne/render.ts it owns, built into
 * game.js with its code, drawing in place of the engine's (decisions/drawing.md).
 */
export const RENDER_FILE = 'render.ts'

export const SPRITES_DIR = 'sprites'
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
  [FONTS_DIR]: ['png', 'license.txt'],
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

/** The files the editor reads and writes at the top of the folder. */
export const EDITOR_FILES = [SETTINGS_FILE, PALETTE_FILE, BOARD_FILE]

/** Is it a file the editor reads and writes (game.js is the server's, see build.mjs)? */
export function isEditorFile(path) {
  if (EDITOR_FILES.includes(path)) return true
  const m = /^([^/]+)\/[^/]+?\.([a-z.]+)$/.exec(path)
  return m !== null && (EDITOR_FOLDERS[m[1]]?.includes(m[2]) ?? false)
}

/** Is it a file the game's code is built from (actors/<name>.ts, services/<name>.ts, anything in code/, render.ts)? */
export function isCodeSource(path) {
  return path === RENDER_FILE || path.startsWith(`${CODE_DIR}/`) || ((path.startsWith(`${ACTORS_DIR}/`) || path.startsWith(`${SERVICES_DIR}/`)) && path.endsWith('.ts'))
}
