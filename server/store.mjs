// The store: items anyone can add to their game, each a small game folder of its own
// (decisions/store.md). `readStore` reads a store's folder and says what is wrong with each
// item: the same check for a store on this computer and for the one online, once there is one.
//
//   items/<name>/item.json         { "title": "Slime", "author": "…", "license": "CC0-1.0" }
//   items/<name>/sprites/…, sounds/…   as in a game
//   items/<name>/game.json         the names of the tags of its boxes, when it has some
//
// `lucarne dev --local-store <folder>` serves one on this computer, to try items (`lucarneStore`):
//
//   GET /__lucarne/store/index.json            → { items: [{ name, title, author, license, files }] }
//   GET /__lucarne/store/items/<name>/<file>   → that file, when the index lists it

import fs from 'node:fs/promises'
import path from 'node:path'
import { BOARD_FILE, EDITOR_FOLDERS, ENGINE_DIR, GAME_CODE_FILE, PALETTE_FILE, SETTINGS_FILE, SOUNDS_DIR, SPRITES_DIR, TSCONFIG_FILE } from './layout.mjs'
import { NAME_RE, NAME_RULE } from './names.mjs'
import { ITEMS_DIR, ITEM_FILE, ITEM_FOLDERS, LICENSES } from './storeformat.mjs'

/** What the editor and `lucarne dev` write in any game folder: no part of the item. */
const NOT_THE_ITEMS = [PALETTE_FILE, BOARD_FILE, GAME_CODE_FILE, TSCONFIG_FILE, ENGINE_DIR]

/**
 * Every item of the store in `root` that can be added, by name, and what is wrong with the
 * others ("slime: …"), which are left out.
 */
export async function readStore(root) {
  const entries = await fs.readdir(path.join(root, ITEMS_DIR), { withFileTypes: true }).catch((err) => {
    throw new Error(err.code === 'ENOENT' ? `No ${ITEMS_DIR}/ folder in ${root}: it is no store.` : err.message)
  })
  const items = []
  const errors = []
  for (const name of entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort()) {
    try {
      items.push(await readItem(path.join(root, ITEMS_DIR, name), name))
    } catch (err) {
      errors.push(`${name}: ${err.message}`)
    }
  }
  return { items, errors }
}

async function readItem(dir, name) {
  if (!NAME_RE.test(name)) throw new Error(`the name of an item is ${NAME_RULE}.`)
  const about = await readJson(dir, ITEM_FILE)
  for (const key of ['title', 'author', 'license']) {
    // One line each: they are written in the license that goes with the files.
    if (typeof about?.[key] !== 'string' || !about[key].trim() || /[\r\n]/.test(about[key])) throw new Error(`${ITEM_FILE} needs its "${key}", a line of text.`)
  }
  if (!Object.hasOwn(LICENSES, about.license)) throw new Error(`the license is ${Object.keys(LICENSES).join(' or ')}, not ${about.license}.`)

  const files = []
  for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name.startsWith('.') || entry.name === ITEM_FILE || NOT_THE_ITEMS.includes(entry.name)) continue
    if (entry.name === SETTINGS_FILE && entry.isFile()) {
      await readJson(dir, SETTINGS_FILE)
      files.push(SETTINGS_FILE)
    } else if (entry.isDirectory() && ITEM_FOLDERS.includes(entry.name)) {
      for (const file of (await fs.readdir(path.join(dir, entry.name))).filter((f) => !f.startsWith('.')).sort()) {
        const rel = `${entry.name}/${file}`
        const [, base, ext] = /^([^.]*)\.(.+)$/.exec(file) ?? []
        if (!NAME_RE.test(base ?? '') || !EDITOR_FOLDERS[entry.name].includes(ext) || ext === 'license.txt') throw new Error(`${rel} is no file of an item.`)
        files.push(rel)
      }
    } else throw new Error(`${entry.name} is no file of an item: it holds ${ITEM_FOLDERS.map((d) => `${d}/`).join(' and ')} only.`)
  }
  if (!files.some((f) => f.includes('/'))) throw new Error('there is nothing in it.')
  for (const file of files) {
    const [folder] = file.split('/')
    if (folder === SOUNDS_DIR) await readJson(dir, file)
    if (folder === SPRITES_DIR) await checkSprite(dir, file, files)
  }
  return { name, title: about.title.trim(), author: about.author.trim(), license: about.license, files }
}

/** A sprite is its two files, and its sheet holds its frames exactly. */
async function checkSprite(dir, file, files) {
  const base = file.replace(/\.[^.]+$/, '')
  const other = `${base}.${file.endsWith('.png') ? 'json' : 'png'}`
  if (!files.includes(other)) throw new Error(`${file} comes without ${other}.`)
  if (!file.endsWith('.png')) return
  const png = await fs.readFile(path.join(dir, file))
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file} is no PNG.`)
  const { frameWidth, frameHeight, frames } = await readJson(dir, `${base}.json`)
  const width = frameWidth * (frames?.length ?? 1)
  if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== frameHeight) {
    throw new Error(`${file} is ${png.readUInt32BE(16)} × ${png.readUInt32BE(20)}, its frames make ${width} × ${frameHeight}.`)
  }
}

async function readJson(dir, file) {
  let text
  try {
    text = await fs.readFile(path.join(dir, file), 'utf8')
  } catch {
    throw new Error(`no ${file}.`)
  }
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new Error(`${file} could not be read: ${err.message}`)
  }
}

/**
 * The store in `folder`, inside `lucarne dev --local-store <folder>`: a Vite plugin serving
 * /__lucarne/store/. It says so in the page (a meta tag), which shows the Store then. The
 * folder is read at each request, so an item shows as it is now.
 */
export function lucarneStore(folder) {
  const root = path.resolve(folder)
  return {
    name: 'lucarne-store',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'lucarne-store', content: '/__lucarne/store' }, injectTo: 'head' }]
    },
    configureServer(server) {
      server.middlewares.use('/__lucarne/store', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store')
        try {
          const rel = new URL(req.url ?? '/', 'http://local').pathname.slice(1)
          const { items, errors } = await readStore(root)
          if (rel === 'index.json') {
            for (const error of errors) server.config.logger.error(`[lucarne] store item ${error}`)
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            return res.end(JSON.stringify({ items }))
          }
          // Only what the index lists is served: no path leads out of an item.
          const item = items.find((i) => rel.startsWith(`${ITEMS_DIR}/${i.name}/`))
          const file = item && rel.slice(`${ITEMS_DIR}/${item.name}/`.length)
          if (!item || !item.files.includes(file)) {
            res.statusCode = 404
            return res.end('Not found')
          }
          res.setHeader('Content-Type', 'application/octet-stream')
          res.end(await fs.readFile(path.join(root, ITEMS_DIR, item.name, file)))
        } catch (err) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          res.end(err.message)
        }
      })
    },
  }
}
