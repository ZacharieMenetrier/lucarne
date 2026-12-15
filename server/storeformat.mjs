// What a store holds (decisions/store.md), and the check every item goes through, the same
// wherever it is: as the editor submits it, as a store receives it, as a store's folder is read
// (store.mjs). No Node and no DOM here.

import { EDITOR_FOLDERS, SETTINGS_FILE, SOUNDS_DIR, SPRITES_DIR } from './layout.mjs'
import { NAME_RE, NAME_RULE } from './names.mjs'

/** A store's items are folders of this one: items/<name>/. */
export const ITEMS_DIR = 'items'
/** What was submitted and waits for approval: submissions/<name>/, the same folders. */
export const SUBMISSIONS_DIR = 'submissions'
/** What an item says of itself: its title, its author and its license. */
export const ITEM_FILE = 'item.json'
/** The folders of an item: art and sounds, never code. */
export const ITEM_FOLDERS = [SPRITES_DIR, SOUNDS_DIR]

/** The licenses an item may have: its name for a person, what it means, and its text online. */
export const LICENSES = {
  'CC0-1.0': { name: 'CC0 1.0', about: 'Anyone may use it, with no conditions.', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'CC-BY-4.0': { name: 'CC BY 4.0', about: 'Anyone may use it, and must credit you.', url: 'https://creativecommons.org/licenses/by/4.0/' },
}

/** The longest title and author, in characters. */
export const MAX_LINE = 60
/** The most an item holds: files, and bytes in all. Hundreds of sprites fit. */
export const MAX_FILES = 200
export const MAX_BYTES = 1024 * 1024

/**
 * Checks an item, from all its files (path → bytes, item.json among them), and gives it as the
 * store's index lists it. Throws what is wrong, for a person to read.
 */
export function checkItem(name, files) {
  if (!NAME_RE.test(name)) throw new Error(`the name of an item is ${NAME_RULE}.`)
  const about = readJson(files, ITEM_FILE)
  for (const key of ['title', 'author', 'license']) {
    // One line each: they are written in the license that goes with the files.
    const text = about?.[key]
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_LINE || /[\u0000-\u001f\u007f]/.test(text)) throw new Error(`${ITEM_FILE} needs its "${key}", a line of text (${MAX_LINE} characters at most).`)
  }
  if (!Object.hasOwn(LICENSES, about.license)) throw new Error(`the license is ${Object.keys(LICENSES).join(' or ')}, not ${about.license}.`)

  const listed = [...files.keys()].filter((f) => f !== ITEM_FILE).sort()
  for (const file of listed) {
    if (file === SETTINGS_FILE) continue
    const [, folder, base, ext] = /^([^/]+)\/([^/.]+)\.([^/]+)$/.exec(file) ?? []
    if (!ITEM_FOLDERS.includes(folder)) throw new Error(`${file} is no file of an item: it holds ${ITEM_FOLDERS.map((d) => `${d}/`).join(' and ')} only.`)
    // Its license is the item's: item.json says it.
    if (!NAME_RE.test(base) || !EDITOR_FOLDERS[folder].includes(ext) || ext === 'license.txt') throw new Error(`${file} is no file of an item.`)
  }
  if (!listed.some((f) => f !== SETTINGS_FILE)) throw new Error('there is nothing in it.')
  if (listed.length > MAX_FILES) throw new Error(`it has ${listed.length} files: ${MAX_FILES} at most.`)
  let bytes = 0
  for (const data of files.values()) bytes += data.length
  if (bytes > MAX_BYTES) throw new Error(`it is ${Math.ceil(bytes / 1024)} KB: ${MAX_BYTES / 1024} at most.`)

  for (const file of listed) {
    if (file.endsWith('.json')) readJson(files, file)
    if (file.startsWith(`${SPRITES_DIR}/`)) checkSprite(files, file)
  }
  return { name, title: about.title.trim(), author: about.author.trim(), license: about.license, files: listed }
}

/** A sprite is its two files, and its sheet holds its frames exactly. */
function checkSprite(files, file) {
  const base = file.replace(/\.[^.]+$/, '')
  const other = `${base}.${file.endsWith('.png') ? 'json' : 'png'}`
  if (!files.has(other)) throw new Error(`${file} comes without ${other}.`)
  if (!file.endsWith('.png')) return
  const data = files.get(file)
  const png = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length < 24 || png.getUint32(0) !== 0x89504e47) throw new Error(`${file} is no PNG.`)
  const { frameWidth, frameHeight, frames } = readJson(files, `${base}.json`) ?? {}
  const width = frameWidth * (frames?.length ?? 1)
  if (png.getUint32(16) !== width || png.getUint32(20) !== frameHeight) {
    throw new Error(`${file} is ${png.getUint32(16)} × ${png.getUint32(20)}, its frames make ${width} × ${frameHeight}.`)
  }
}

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
