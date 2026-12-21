// What a store holds (decisions/store.md), anything a game folder does, and the check every item goes through, the same
// wherever it is: as the editor submits it, as a store receives it, as a store's folder is read
// (store.mjs); and the games it shows, made with Lucarne, with their check. No Node and no DOM here.

import { ACTORS_DIR, CODE_DIR, EDITOR_FOLDERS, FONTS_DIR, INSTRUMENTS_DIR, MAPS_DIR, MAX_ART_SIZE, SERVICES_DIR, SETTINGS_FILE, SHADERS_DIR, SONGS_DIR, SOUNDS_DIR, SPRITES_DIR, TEXT_EXTENSION, TILES_DIR } from './layout.mjs'
import { NAME_RE, NAME_RULE } from './names.mjs'
import { parseShader } from './shaders.mjs'

/** A store's items are folders of this one: items/<name>/. */
export const ITEMS_DIR = 'items'
/** What an item says of itself: its title, its author, what it is (its description) and its license. */
export const ITEM_FILE = 'item.json'
/**
 * An optional cover for the item's card. The index lists it as `thumbnail: true` beside `files`,
 * so older editors still recognize the item. Download copies only the entries in `files`.
 */
export const THUMBNAIL_FILE = 'thumbnail.png'
/** How large that picture is, in pixels either way, and the most it weighs (as plain pixels, 16 KB). */
export const THUMBNAIL_SIZE = 64
export const MAX_THUMBNAIL_BYTES = 32 * 1024
/** The folders of an item that hold its code. */
export const CODE_FOLDERS = [ACTORS_DIR, SERVICES_DIR, CODE_DIR]
/** The kinds of things an item holds, as the store shows and filters them, each with its folders. */
export const KINDS = [
  { label: 'Sprites', folders: [SPRITES_DIR] },
  { label: 'Tilesets', folders: [TILES_DIR] },
  { label: 'Maps', folders: [MAPS_DIR] },
  { label: 'Fonts', folders: [FONTS_DIR] },
  { label: 'Music', folders: [SONGS_DIR, INSTRUMENTS_DIR] },
  { label: 'Sounds', folders: [SOUNDS_DIR] },
  { label: 'Shaders', folders: [SHADERS_DIR] },
  { label: 'Scripts', folders: CODE_FOLDERS },
]
/** How many of these kinds do the files of an item hold? More than one: it is a pack. */
export function kindsIn(files) {
  return KINDS.filter((k) => files.some((f) => k.folders.some((d) => f.startsWith(`${d}/`)))).length
}
/** Each folder of an item. */
export const ITEM_FOLDERS = KINDS.flatMap((k) => k.folders)
/** The engine's base shaders (runtime/shaders/): a game's file of that name replaces one everywhere. */
const BASE_SHADERS = ['sprite', 'fill', 'text']

/** The licenses an item may have: its name for a person, what it means, and its text online. */
export const LICENSES = {
  'CC0-1.0': { name: 'CC0 1.0', about: 'Anyone may use it, with no conditions.', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'CC-BY-4.0': { name: 'CC BY 4.0', about: 'Anyone may use it, and must credit you.', url: 'https://creativecommons.org/licenses/by/4.0/' },
}

/** The longest title and author, in characters. */
export const MAX_LINE = 60
/** The longest description: one sentence, that says what the title cannot (a slime that hops toward the player). */
export const MAX_DESCRIPTION = 120

/**
 * A store's games, made with Lucarne and played where they are: games/<name>.json says what it is
 * and where (`{ "title", "author", "description", "url" }`), games/<name>.png is a picture of it.
 * They are added in the store's repo by its maintainers, never submitted (decisions/store.md).
 */
export const GAMES_DIR = 'games'
/**
 * The sites a game is played on, by domain (a subdomain is one of them: ana.itch.io), with their
 * names on a card. Sites made for games only: a link is there before anyone has looked at it, so
 * it leads nowhere else.
 */
export const GAME_SITES = {
  'itch.io': 'itch.io',
  'newgrounds.com': 'Newgrounds',
  'gamejolt.com': 'Game Jolt',
  'store.steampowered.com': 'Steam',
  'github.io': 'GitHub Pages',
}
/** The largest picture of a game: a screenshot, in bytes and pixels either way. */
export const MAX_PICTURE_BYTES = 1024 * 1024
export const MAX_PICTURE_SIZE = 2048

/** The name of the site a game's address is on (`GAME_SITES`), or null when it is on none, or no https address. */
export function gameSite(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null
  const host = parsed.hostname.toLowerCase()
  const domain = Object.keys(GAME_SITES).find((d) => host === d || host.endsWith(`.${d}`))
  return domain ? GAME_SITES[domain] : null
}

/**
 * Checks a game of the store, from its two files, and gives it as the store's index lists it.
 * Throws what is wrong, for a person to read.
 */
export function checkGame(name, files) {
  if (!NAME_RE.test(name)) throw new Error(`the name of a game is ${NAME_RULE}.`)
  const file = `${name}.json`
  const about = readJson(files, file)
  needLines(about, file, [['title', MAX_LINE], ['author', MAX_LINE], ['description', MAX_DESCRIPTION]])
  if (typeof about.url !== 'string' || !gameSite(about.url)) {
    const sites = Object.keys(GAME_SITES)
    throw new Error(`${file} needs its "url", an https address on ${sites.slice(0, -1).join(', ')} or ${sites.at(-1)}.`)
  }
  const picture = `${name}.png`
  if (!files.has(picture)) throw new Error(`${file} comes without ${picture}, a picture of the game.`)
  const { width, height } = pngSize(files, picture)
  if (files.get(picture).length > MAX_PICTURE_BYTES || width > MAX_PICTURE_SIZE || height > MAX_PICTURE_SIZE) {
    throw new Error(`${picture} is ${width} × ${height}, ${Math.ceil(files.get(picture).length / 1024)} KB: ${MAX_PICTURE_SIZE} × ${MAX_PICTURE_SIZE} and ${MAX_PICTURE_BYTES / 1024} KB at most.`)
  }
  return { name, title: about.title.trim(), author: about.author.trim(), description: about.description.trim(), url: about.url }
}

/** Throws unless each of these keys of `about` (read from `file`) is a line of text, of at most so many characters. */
function needLines(about, file, keys) {
  for (const [key, most] of keys) {
    const text = about?.[key]
    if (typeof text !== 'string' || !text.trim() || text.length > most || /[\u0000-\u001f\u007f]/.test(text)) throw new Error(`${file} needs its "${key}", a line of text (${most} characters at most).`)
  }
}
/** The most an item holds: files, and bytes in all. A recording is the largest, 32 KB a second. */
export const MAX_FILES = 200
export const MAX_BYTES = 4 * 1024 * 1024

/**
 * What is wrong with the path of a file of an item (item.json and its thumbnail aside), or null.
 * No path that passes leads out of the item's folder.
 */
export function fileError(file) {
  if (file === SETTINGS_FILE) return null
  const folder = file.slice(0, file.indexOf('/'))
  if (!ITEM_FOLDERS.includes(folder)) return `${file} is no file of an item.`
  if (file === `${SERVICES_DIR}/game.ts`) return `${file} is each game's own: an item cannot bring one.`
  if (folder === CODE_DIR) {
    const dot = file.lastIndexOf('.')
    const ext = file.slice(dot)
    if ((ext === '.ts' || ext === TEXT_EXTENSION) && /^([A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(file.slice(folder.length + 1, dot))) return null
    return `${file} is no file of an item.`
  }
  const [, name = '', ext = ''] = /^[^/]+\/([^/.]+)\.([^/]+)$/.exec(file) ?? []
  if (!NAME_RE.test(name)) return `${file} is no file of an item.`
  if (CODE_FOLDERS.includes(folder)) return ext === 'ts' && /^[a-z]/.test(name) ? null : `${file} is no file of an item.`
  // Its license is the item's: item.json says it.
  if (!EDITOR_FOLDERS[folder].includes(ext) || ext === 'license.txt') return `${file} is no file of an item.`
  if (folder === SHADERS_DIR && BASE_SHADERS.includes(name)) return `${file} would replace the engine's own: name it otherwise.`
  return null
}

/** Does it hold code (scripts; a shader is not one)? */
export function hasCode(files) {
  return files.some((f) => CODE_FOLDERS.some((d) => f.startsWith(`${d}/`)))
}

/**
 * Checks an item, from all its files (path → bytes, item.json among them), and gives it as the
 * store's index lists it. Throws what is wrong, for a person to read.
 */
export function checkItem(name, files) {
  if (!NAME_RE.test(name)) throw new Error(`the name of an item is ${NAME_RULE}.`)
  const about = readJson(files, ITEM_FILE)
  // One line each: the title and the author are written in the license that goes with the files.
  needLines(about, ITEM_FILE, [['title', MAX_LINE], ['author', MAX_LINE], ['description', MAX_DESCRIPTION], ['license', MAX_LINE]])
  if (!Object.hasOwn(LICENSES, about.license)) throw new Error(`the license is ${Object.keys(LICENSES).join(' or ')}, not ${about.license}.`)

  const listed = [...files.keys()].filter((f) => f !== ITEM_FILE && f !== THUMBNAIL_FILE).sort()
  for (const file of listed) {
    const error = fileError(file)
    if (error) throw new Error(error)
  }
  if (!listed.some((f) => f !== SETTINGS_FILE)) throw new Error('there is nothing in it.')
  if (listed.length > MAX_FILES) throw new Error(`it has ${listed.length} files: ${MAX_FILES} at most.`)
  let bytes = 0
  for (const data of files.values()) bytes += data.length
  if (bytes > MAX_BYTES) throw new Error(`it is ${Math.ceil(bytes / 1024)} KB: ${MAX_BYTES / 1024} at most.`)
  const thumbnail = files.has(THUMBNAIL_FILE)
  if (thumbnail) checkThumbnail(files)

  for (const file of listed) {
    const folder = file.slice(0, file.indexOf('/'))
    if (file.endsWith('.json')) readJson(files, file)
    if (file.endsWith('.png')) pngSize(files, file)
    if (folder === SPRITES_DIR) checkSprite(files, file)
    else if (folder === MAPS_DIR) checkMap(files, file)
    else if (folder === SHADERS_DIR) {
      const [error] = parseShader(file.slice(SHADERS_DIR.length + 1, -'.glsl'.length), textOf(files, file)).errors
      if (error) throw new Error(`${file}:${error.line}: ${error.message}`)
    } else if (CODE_FOLDERS.includes(folder) && file.endsWith('.ts')) checkImports(files, file)
    // A tileset's, a font's or an instrument's .json says more of the other file: alone, it is nothing
    // (or, for an instrument, it would change how loud the engine's own is).
    else if (folder === TILES_DIR || folder === FONTS_DIR) needs(files, file, '.png')
    else if (folder === INSTRUMENTS_DIR) needs(files, file, '.wav')
    if ([SPRITES_DIR, TILES_DIR, FONTS_DIR].includes(folder) && file.endsWith('.png')) checkArtSize(files, file)
  }
  return { name, title: about.title.trim(), author: about.author.trim(), description: about.description.trim(), license: about.license, files: listed, ...(thumbnail ? { thumbnail } : {}) }
}

/** Submissions use the same item check and reserve code packs for the store's maintainers. */
export function checkSubmission(files) {
  const item = checkItem('item', files)
  if (hasCode(item.files)) throw new Error('The store takes scripts and their text files from its maintainers only.')
  return item
}

/** Throws unless the item's picture is a PNG of the one size they all have. */
function checkThumbnail(files) {
  const { width, height } = pngSize(files, THUMBNAIL_FILE)
  if (width !== THUMBNAIL_SIZE || height !== THUMBNAIL_SIZE) throw new Error(`${THUMBNAIL_FILE} is ${width} × ${height}: it must be ${THUMBNAIL_SIZE} × ${THUMBNAIL_SIZE}.`)
  const bytes = files.get(THUMBNAIL_FILE).length
  if (bytes > MAX_THUMBNAIL_BYTES) throw new Error(`${THUMBNAIL_FILE} is ${Math.ceil(bytes / 1024)} KB: ${MAX_THUMBNAIL_BYTES / 1024} at most.`)
}

/** Throws unless the item has `file` with that other ending. */
function needs(files, file, ext) {
  const other = file.replace(/\.[^.]+$/, ext)
  if (!files.has(other)) throw new Error(`${file} comes without ${other}.`)
}

/** A sprite is its two files, and its sheet holds its frames exactly. */
function checkSprite(files, file) {
  needs(files, file, file.endsWith('.png') ? '.json' : '.png')
  if (!file.endsWith('.png')) return
  const { frameWidth, frameHeight, frames } = readJson(files, file.replace(/png$/, 'json')) ?? {}
  const width = frameWidth * (frames?.length ?? 1)
  const size = pngSize(files, file)
  if (size.width !== width || size.height !== frameHeight) throw new Error(`${file} is ${size.width} × ${size.height}, its frames make ${width} × ${frameHeight}.`)
}

/**
 * Throws unless the editor can open this picture (MAX_ART_SIZE), as it refuses an item on
 * download otherwise: a sprite by its frames (its .json), an autotile tileset by its square
 * frames side by side, a plain tileset or a font whole.
 */
function checkArtSize(files, file) {
  const json = file.replace(/png$/, 'json')
  const meta = files.has(json) ? readJson(files, json) : null
  const sprite = file.startsWith(`${SPRITES_DIR}/`)
  let { width, height } = pngSize(files, file)
  if (sprite) [width, height] = [meta?.frameWidth, meta?.frameHeight]
  else if (file.startsWith(`${TILES_DIR}/`) && meta?.format) width = height
  if (width > MAX_ART_SIZE || height > MAX_ART_SIZE) {
    throw new Error(`${file} ${sprite ? 'has frames of' : 'is'} ${width} × ${height}: the editor opens none larger than ${MAX_ART_SIZE} × ${MAX_ART_SIZE}.`)
  }
}

function pngSize(files, file) {
  const data = files.get(file)
  const png = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length < 24 || png.getUint32(0) !== 0x89504e47) throw new Error(`${file} is no PNG.`)
  return { width: png.getUint32(16), height: png.getUint32(20) }
}

/** A map comes with all it shows: its tilesets, its actors' code, its sprites. */
function checkMap(files, file) {
  for (const path of mapItemFiles(readJson(files, file))) {
    if (!files.has(path)) throw new Error(`${file} uses ${path}, which is not in the item.`)
  }
}

/** The files a map must bring along. The submission picker uses the same dependencies. */
export function mapItemFiles(map) {
  return [
    ...list(map?.tilesets).map((name) => `${TILES_DIR}/${name}.png`),
    ...list(map?.actors).map((t) => `${ACTORS_DIR}/${t?.actor}.ts`),
    ...list(map?.sprites).map((s) => `${SPRITES_DIR}/${s?.sprite}.png`),
  ]
}

const list = (v) => (Array.isArray(v) ? v : [])

/** The files a file of code imports: every one is in the item, or the engine ('lucarne'). */
function checkImports(files, file) {
  for (const path of importsOf(file, textOf(files, file))) {
    if (path.startsWith('.') || !files.has(path)) throw new Error(`${file} imports ${path.replace(/^\./, '')}, which is not in the item.`)
  }
}

/**
 * What a file of code imports but the engine, by path in the game folder (`code/ai/path.ts`);
 * what is no path in it (a package) as it is written, after a dot.
 */
export function importsOf(file, text) {
  const out = []
  for (const [, from] of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"\n]+)['"]/g)) {
    if (from === 'lucarne') continue
    if (!/^\.\.?\//.test(from)) {
      out.push(`.${from}`)
      continue
    }
    const parts = file.split('/').slice(0, -1)
    for (const p of from.split('/')) {
      if (p === '..') parts.pop()
      else if (p !== '.') parts.push(p)
    }
    out.push(parts.join('/') + (from.endsWith('.ts') || from.endsWith(TEXT_EXTENSION) ? '' : '.ts'))
  }
  return out
}

const textOf = (files, file) => new TextDecoder().decode(files.get(file))

function readJson(files, file) {
  const data = files.get(file)
  if (!data) throw new Error(`no ${file}.`)
  try {
    return JSON.parse(new TextDecoder().decode(data))
  } catch (err) {
    throw new Error(`${file} could not be read: ${err.message}`)
  }
}

/** The files of an item as they are submitted: JSON, each file's bytes in base64. */
export function packItem(files) {
  const packed = {}
  for (const [file, data] of files) {
    let text = ''
    for (const byte of data) text += String.fromCharCode(byte)
    packed[file] = btoa(text)
  }
  return JSON.stringify({ files: packed })
}

/** The largest a submission is, as text: base64 takes a third more than the bytes. */
export const MAX_PACKED = Math.ceil(MAX_BYTES * 1.4) + 64 * 1024

/** The files of a submission; throws when it is none. */
export function unpackItem(text) {
  try {
    const { files } = JSON.parse(text)
    return new Map(Object.entries(files).map(([file, data]) => [file, Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]))
  } catch {
    throw new Error('it could not be read.')
  }
}
