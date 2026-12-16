// A store's folder: items anyone can add to their game, each a small game folder of its own
// (decisions/store.md), and those submitted, which wait for approval.
//
//   items/<name>/item.json         { "title": "Slime", "author": "…", "license": "CC0-1.0" }
//   items/<name>/sprites/…, maps/…, actors/…   anything but render.ts, as in a game
//   items/<name>/game.json         its tags, its layers and its tile size, when it uses some
//   submissions/<name>/            the same, not in the store yet: moved to items/, it is
//
// What is wrong with an item is said by `checkItem` (storeformat.mjs), the same for all.
// `lucarne dev --local-store <folder>` serves one on this computer (`lucarneStore`):
//
//   GET  /__lucarne/store/index.json            → { items: [{ name, title, author, license, files }] }
//   GET  /__lucarne/store/items/<name>/<file>   → that file, when the index lists it
//   POST /__lucarne/store/submit                → { name }: the item sent (see `packItem`) waits
//                                                  in submissions/<name>/ (400: what is wrong with it)

import fs from 'node:fs/promises'
import path from 'node:path'
import { BOARD_FILE, ENGINE_DIR, GAME_CODE_FILE, PALETTE_FILE, TSCONFIG_FILE } from './layout.mjs'
import { nameFromFile, uniqueName } from './names.mjs'
import { ITEMS_DIR, ITEM_FILE, MAX_PACKED, SUBMISSIONS_DIR, checkItem, unpackItem } from './storeformat.mjs'

/** What the editor and `lucarne dev` write in any game folder: no part of the item. */
const NOT_THE_ITEMS = [PALETTE_FILE, BOARD_FILE, GAME_CODE_FILE, TSCONFIG_FILE, ENGINE_DIR]

/**
 * Every item of the store in `root` that can be added, by name, and what is wrong with the
 * others ("slime: …"), which are left out.
 */
export async function readStore(root) {
  const items = []
  const errors = []
  for (const name of await folders(root, ITEMS_DIR)) {
    try {
      items.push(checkItem(name, await readFiles(path.join(root, ITEMS_DIR, name))))
    } catch (err) {
      errors.push(`${name}: ${err.message}`)
    }
  }
  return { items, errors }
}

/** The folders in items/ (there must be one) or submissions/, sorted. */
async function folders(root, dir) {
  const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true }).catch((err) => {
    if (err.code !== 'ENOENT') throw err
    if (dir === ITEMS_DIR) throw new Error(`No ${ITEMS_DIR}/ folder in ${root}: it is no store.`)
    return []
  })
  return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort()
}

/** The files of an item's folder, by path, without those the editor writes in any game. */
async function readFiles(dir, under = '') {
  const files = new Map()
  for (const e of await fs.readdir(path.join(dir, under), { withFileTypes: true })) {
    if (e.name.startsWith('.') || (!under && NOT_THE_ITEMS.includes(e.name))) continue
    const rel = under + e.name
    if (e.isDirectory()) for (const [file, data] of await readFiles(dir, `${rel}/`)) files.set(file, data)
    else files.set(rel, await fs.readFile(path.join(dir, rel)))
  }
  return files
}

/**
 * Takes an item submitted into submissions/, under a name made from its title that neither the
 * store nor another submission has, and gives that name. Throws what is wrong with it: nothing
 * is written then.
 */
export async function takeSubmission(root, files) {
  // Checked under any name first: its title is what its own is made from.
  const { title } = checkItem('item', files)
  const taken = [...await folders(root, ITEMS_DIR), ...await folders(root, SUBMISSIONS_DIR)]
  const name = uniqueName(nameFromFile(title, 'item'), (n) => taken.includes(n))
  const dir = path.join(root, SUBMISSIONS_DIR, name)
  await fs.mkdir(path.dirname(dir), { recursive: true })
  // Not `recursive`: of two sent at once under one name, the second fails rather than mixing in.
  await fs.mkdir(dir)
  // `checkItem` knows every path: none leads out of the folder.
  for (const [file, data] of files) {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true })
    await fs.writeFile(path.join(dir, file), data)
  }
  return name
}

/**
 * The store in `folder`, inside `lucarne dev --local-store <folder>`: a Vite plugin serving
 * /__lucarne/store/. It says so in the page (a meta tag), which shows the Store then. The
 * folder is read at each request, so an item shows as it is now.
 */
export function lucarneStore(folder) {
  const root = path.resolve(folder)
  const handle = async (req, res, logger) => {
    const rel = new URL(req.url ?? '/', 'http://local').pathname.slice(1)
    if (rel === 'submit') {
      // Another site open in the browser cannot send JSON here without asking first, and is
      // never answered yes.
      if (req.method !== 'POST' || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw failure(405, 'A submission is a POST of JSON.')
      let name
      try {
        name = await takeSubmission(root, unpackItem(await readBody(req)))
      } catch (err) {
        throw err.code ? err : failure(400, err.message)
      }
      logger.info(`[lucarne] store: “${name}” waits in ${SUBMISSIONS_DIR}/${name}. Move it to ${ITEMS_DIR}/ to approve it, delete it to refuse it.`)
      return sendJson(res, { name })
    }
    if (rel === 'index.json') {
      const { items, errors } = await readStore(root)
      for (const error of errors) logger.error(`[lucarne] store item ${error}`)
      return sendJson(res, { items })
    }
    // Only what the index would list is served: no path leads out of an item.
    const [, name, file] = /^items\/([^/]+)\/(.+)$/.exec(rel) ?? []
    if (!name || !(await folders(root, ITEMS_DIR)).includes(name)) throw failure(404, 'Not found')
    const files = await readFiles(path.join(root, ITEMS_DIR, name))
    if (file === ITEM_FILE || !files.has(file)) throw failure(404, 'Not found')
    res.setHeader('Content-Type', 'application/octet-stream')
    res.end(files.get(file))
  }
  return {
    name: 'lucarne-store',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'lucarne-store', content: '/__lucarne/store' }, injectTo: 'head' }]
    },
    configureServer(server) {
      const { logger } = server.config
      server.middlewares.use('/__lucarne/store', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store')
        try {
          await handle(req, res, logger)
        } catch (err) {
          res.statusCode = err.status ?? 500
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          res.end(err.message)
        }
      })
    },
  }
}

function failure(status, message) {
  return Object.assign(new Error(message), { status })
}

function sendJson(res, value) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(value))
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    // Past the limit the rest is not kept: it is refused once it ends.
    if (size <= MAX_PACKED) chunks.push(chunk)
  }
  if (size > MAX_PACKED) throw new Error('it is too large.')
  return Buffer.concat(chunks).toString('utf8')
}
