// The game folder: every file the engine and the editor know, at its fixed name and place,
// shared by the server and the editor. Nothing points to these files: they are found here.
//
//   game.json  palette.json  board.json  game.js
//   actors/<name>.ts   code/main.ts (and the rest of code/)
//   sprites/  tiles/  fonts/  maps/  instruments/  songs/  sounds/

export const SETTINGS_FILE = 'game.json'
export const PALETTE_FILE = 'palette.json'
export const BOARD_FILE = 'board.json'
/** The game's code, built from actors/ and code/ (see build.mjs): what the editor plays. */
export const GAME_CODE_FILE = 'game.js'

export const ACTORS_DIR = 'actors'
export const CODE_DIR = 'code'
/** The game itself, optional: it exports `game({ … })`. */
export const MAIN_FILE = `${CODE_DIR}/main.ts`

export const SPRITES_DIR = 'sprites'
export const TILES_DIR = 'tiles'
export const FONTS_DIR = 'fonts'
export const MAPS_DIR = 'maps'
export const INSTRUMENTS_DIR = 'instruments'
export const SONGS_DIR = 'songs'
export const SOUNDS_DIR = 'sounds'

/** The editor's folders, each with the endings of its files: `<name>.<ending>`. */
export const EDITOR_FOLDERS = {
  [SPRITES_DIR]: ['png', 'json'],
  [TILES_DIR]: ['png', 'json'],
  [FONTS_DIR]: ['png', 'license.txt'],
  [MAPS_DIR]: ['json'],
  [INSTRUMENTS_DIR]: ['wav', 'json', 'license.txt'],
  [SONGS_DIR]: ['json'],
  [SOUNDS_DIR]: ['json'],
}

/** The files the editor reads and writes at the top of the folder. */
export const EDITOR_FILES = [SETTINGS_FILE, PALETTE_FILE, BOARD_FILE]

/** Is it a file the editor reads and writes (game.js is the server's, see build.mjs)? */
export function isEditorFile(path) {
  if (EDITOR_FILES.includes(path)) return true
  const m = /^([^/]+)\/[^/]+?\.([a-z.]+)$/.exec(path)
  return m !== null && (EDITOR_FOLDERS[m[1]]?.includes(m[2]) ?? false)
}

/** Is it a file the game's code is built from (actors/<name>.ts, anything in code/)? */
export function isCodeSource(path) {
  return path.startsWith(`${CODE_DIR}/`) || (path.startsWith(`${ACTORS_DIR}/`) && path.endsWith('.ts'))
}
