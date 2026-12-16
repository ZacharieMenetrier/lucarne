// A store's folder: items anyone can add to their game, each a small game folder of its own
// (decisions/store.md). What is submitted is one of them at once, as in the store online.
//
//   items/<name>/item.json         { "title": "Slime", "author": "…", "description": "…", "license": "CC0-1.0" }
//   items/<name>/sprites/…, maps/…, actors/…   anything but render.ts, as in a game
//   items/<name>/game.json         its tags, its layers and its tile size, when it uses some
//
// What is wrong with an item is said by `checkItem` (storeformat.mjs), the same for all.
// `lucarne store <folder>` makes it into plain files, `<folder>/dist/`, with the program that
// takes submissions next to them, `<folder>/worker/` (`buildStore`): the store online is that,
// on Cloudflare (server/storeworker.mjs). `lucarne dev --local-store <folder>` serves one on this
// computer (`lucarneStore`), at the same paths:
//
//   GET  /__lucarne/store/index.json            → { items: [{ name, title, author, description, license, files }] },
//                                                  newest first
//   GET  /__lucarne/store/news                  → { news: [...] }: Lucarne's releases, as the store online
//                                                  gives them (storenews.mjs), read from GitHub once an hour
//   GET  /__lucarne/store/items/<name>/<file>   → that file, when the index lists it
//   POST /__lucarne/store/submit                → { name }: the item sent (see `packItem`) is
//                                                  items/<name>/ (400: what is wrong with it)

import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { BOARD_FILE, ENGINE_DIR, GAME_CODE_FILE, PALETTE_FILE, TSCONFIG_FILE } from './layout.mjs'
import { nameFromFile, uniqueName } from './names.mjs'
import { fileURLToPath } from 'node:url'
import { CODE_FOLDERS, ITEMS_DIR, ITEM_FILE, MAX_PACKED, checkItem, hasCode, unpackItem } from './storeformat.mjs'
import { NEWS_PATH, NEWS_SECONDS, readReleases } from './storenews.mjs'

/** Where `buildStore` writes the store, in its folder: what is put online. */
export const BUILD_DIR = 'dist'
/** Where it writes the program that takes submissions (storeworker.mjs), with what it imports. */
export const WORKER_DIR = 'worker'

/** What the editor and `lucarne dev` write in any game folder: no part of the item. */
const NOT_THE_ITEMS = [PALETTE_FILE, BOARD_FILE, GAME_CODE_FILE, TSCONFIG_FILE, ENGINE_DIR]

/**
 * Every item of the store in `root` that can be added, newest first, and what is wrong with the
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
  const added = await addedTimes(root)
  const when = (item) => added.get(item.name) ?? Infinity
  // Sorted by name before: two of the same age keep that order.
  items.sort((a, b) => Number(when(b) > when(a)) - Number(when(b) < when(a)))
  return { items, errors }
}

/**
 * When each item came into the store, in seconds, by its first commit: a store is a git
 * repository, and its history is the one date nobody can forget to write or get wrong. An item
 * git does not have yet (just taken) is newer than all, and without git all are the same age.
 */
async function addedTimes(root) {
  const added = new Map()
  try {
    const { stdout } = await promisify(execFile)('git', ['log', '--format=%ct', '--diff-filter=A', '--name-only', '--relative', '--', ITEMS_DIR], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
    // Newest first: the last time an item is seen is when it came.
    let time = 0
    for (const line of stdout.split('\n')) {
      if (/^\d+$/.test(line)) time = Number(line)
      else if (line.startsWith(`${ITEMS_DIR}/`)) added.set(line.split('/')[1], time)
    }
  } catch {}
  return added
}

/** The folders in items/ (there must be one), sorted. */
async function folders(root, dir) {
  const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true }).catch((err) => {
    if (err.code !== 'ENOENT') throw err
    throw new Error(`No ${ITEMS_DIR}/ folder in ${root}: it is no store.`)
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
 * Writes the store in `root` as plain files into `root/dist/` (emptied first), at the paths
 * `lucarneStore` serves: `index.json`, `items/<name>/<file>`, and `_headers`, which lets the
 * editor read them from another site. Throws what is wrong, every item's, and writes nothing
 * then: an item that does not pass stops the store from being put online. Gives the items.
 *
 * Online, no item holds scripts yet: a game's code still runs next to the editor's GitHub token
 * (decisions/store.md). Maps with actors wait with them, as their actors are scripts.
 */
export async function buildStore(root) {
  const { items, errors } = await readStore(root)
  for (const item of items) {
    if (hasCode(item.files)) errors.push(`${item.name}: it has scripts (${CODE_FOLDERS.join('/, ')}/), which the store online does not take yet.`)
  }
  if (errors.length) throw new Error(errors.join('\n'))
  const out = path.join(root, BUILD_DIR)
  await fs.rm(out, { recursive: true, force: true })
  for (const item of items) {
    const files = await readFiles(path.join(root, ITEMS_DIR, item.name))
    for (const file of item.files) {
      const to = path.join(out, ITEMS_DIR, item.name, file)
      await fs.mkdir(path.dirname(to), { recursive: true })
      await fs.writeFile(to, files.get(file))
    }
  }
  await fs.mkdir(out, { recursive: true })
  await fs.writeFile(path.join(out, 'index.json'), JSON.stringify({ items }))
  // Static files on Cloudflare take their headers from this file: any site may read them (the
  // editor runs on GitHub Pages, and on this computer).
  await fs.writeFile(path.join(out, '_headers'), '/*\n  Access-Control-Allow-Origin: *\n')
  await writeWorker(path.join(root, WORKER_DIR))
  return items
}

/**
 * Copies storeworker.mjs into `dir` (emptied first), with every file of the engine it imports,
 * as they are: the store's wrangler.toml deploys `worker/storeworker.mjs`.
 */
async function writeWorker(dir) {
  await fs.rm(dir, { recursive: true, force: true })
  await fs.mkdir(dir, { recursive: true })
  const here = path.dirname(fileURLToPath(import.meta.url))
  const todo = ['storeworker.mjs']
  for (const file of todo) {
    const text = await fs.readFile(path.join(here, file), 'utf8')
    await fs.writeFile(path.join(dir, file), text)
    for (const [, next] of text.matchAll(/^import [^\n]* from '\.\/([a-z-]+\.mjs)'/gm)) if (!todo.includes(next)) todo.push(next)
  }
}

/**
 * Takes an item submitted into items/, under a name made from its title that the store has not,
 * and gives that name: it is in the store at once, as online (storeworker.mjs). Throws what is
 * wrong with it: nothing is written then.
 */
export async function takeSubmission(root, files) {
  // Checked under any name first: its title is what its own is made from.
  const { title } = checkItem('item', files)
  const taken = await folders(root, ITEMS_DIR)
  const name = uniqueName(nameFromFile(title, 'item'), (n) => taken.includes(n))
  const dir = path.join(root, ITEMS_DIR, name)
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
 * The store in `place`, inside `lucarne dev --local-store <place>`, as a Vite plugin. It says
 * where in the page (a meta tag), which the editor reads and submits to (`<place>/submit`)
 * instead of the store online. A folder is served at /__lucarne/store/, read at each request so
 * that an item shows as it is now. An address (`http://localhost:8787`) is a store built by
 * `buildStore`, served by `wrangler dev`.
 */
export function lucarneStore(place) {
  if (/^https?:\/\//.test(place)) {
    return { name: 'lucarne-store', transformIndexHtml: () => [meta('lucarne-store', place.replace(/\/+$/, ''))] }
  }
  const root = path.resolve(place)
  /** The news, and when they were read. */
  let news = null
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
      logger.info(`[lucarne] store: “${name}” is in ${ITEMS_DIR}/${name}. Delete its folder to take it out.`)
      return sendJson(res, { name })
    }
    if (rel === 'index.json') {
      const { items, errors } = await readStore(root)
      for (const error of errors) logger.error(`[lucarne] store item ${error}`)
      return sendJson(res, { items })
    }
    if (`/${rel}` === NEWS_PATH) {
      // Kept an hour, as online: GitHub answers 60 requests an hour without a token.
      if (!news || Date.now() - news.at > NEWS_SECONDS * 1000) news = { at: Date.now(), body: readReleases(fetch) }
      try {
        return sendJson(res, await news.body)
      } catch (err) {
        news = null
        throw failure(502, `The news could not be read: ${err.message}`)
      }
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
      return [meta('lucarne-store', '/__lucarne/store')]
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

function meta(name, content) {
  return { tag: 'meta', attrs: { name, content }, injectTo: 'head' }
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
