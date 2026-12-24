// A store's folder: items anyone can add to their game, each a small game folder of its own
// (decisions/store.md). What is submitted is one of them at once, as in the store online.
//
//   items/<name>/item.json         { "title": "Slime", "author": "…", "description": "…", "license": "CC0-1.0" }
//   items/<name>/thumbnail.png     optional 64 × 64 picture for the card, 32 KB at most
//   items/<name>/sprites/…, maps/…, actors/…   anything but render.ts, as in a game
//   items/<name>/game.json         its tags, its layers and its tile size, when it uses some
//   games/<name>.json, <name>.png  a game made with Lucarne, played elsewhere: what it is and where
//                                  ({ "title", "author", "description", "url" }), and a picture of it
//
// What is wrong with an item is said by `checkItem` (storeformat.mjs), the same for all.
// `lucarne store <folder>` makes it into plain files, `<folder>/dist/`, with the program that
// takes submissions next to them, `<folder>/worker/` (`buildStore`): the store online is that,
// on Cloudflare (server/storeworker.mjs). `lucarne dev --local-store <folder>` serves one on this
// computer (`lucarneStore`), at the same paths:
//
//   GET  /__lucarne/store/index.json            → { items: [{ name, title, author, description, license, files, thumbnail? }],
//                                                    games: [{ name, title, author, description, url }] },
//                                                  newest first
//   GET  /__lucarne/store/games/<name>.png      → a game's picture, when the index lists the game
//   GET  /__lucarne/store/news                  → { news: [...] }: Lucarne's releases, as the store online
//                                                  gives them (storenews.mjs), read from GitHub once an hour
//   GET  /__lucarne/store/items/<name>/<file>   → that file, when the index lists it (thumbnail.png too,
//                                                  when it says there is one)
//   POST /__lucarne/store/submit                → { name }: the item sent (see `packItem`) is
//                                                  items/<name>/ (400: what is wrong with it)

import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { BOARD_FILE, ENGINE_DIR, GAME_AGENTS_FILE, GAME_CLAUDE_FILE, GAME_CODE_FILE, PALETTE_FILE, TEXTS_FILE, TSCONFIG_FILE } from './layout.mjs'
import { nameFromFile, uniqueName } from './names.mjs'
import { fileURLToPath } from 'node:url'
import { GAMES_DIR, ITEMS_DIR, ITEM_FILE, MAX_PACKED, THUMBNAIL_FILE, checkGame, checkItem, checkSubmission, unpackItem } from './storeformat.mjs'
import { NEWS_PATH, NEWS_SECONDS, readReleases } from './storenews.mjs'

/** Where `buildStore` writes the store, in its folder: what is put online. */
export const BUILD_DIR = 'dist'
/** Where it writes the program that takes submissions (storeworker.mjs), with what it imports. */
export const WORKER_DIR = 'worker'

/** What the editor and `lucarne dev` write in any game folder: no part of the item. */
const NOT_THE_ITEMS = [PALETTE_FILE, BOARD_FILE, TEXTS_FILE, GAME_CODE_FILE, TSCONFIG_FILE, ENGINE_DIR, GAME_AGENTS_FILE, GAME_CLAUDE_FILE]

/**
 * Every item of the store in `root` that can be added and every game it shows, newest first,
 * and what is wrong with the others ("slime: …", "games/rally: …"), which are left out.
 */
export async function readStore(root) {
  const items = []
  const games = []
  const errors = []
  for (const name of await folders(root, ITEMS_DIR)) {
    try {
      items.push(checkItem(name, await readFiles(path.join(root, ITEMS_DIR, name))))
    } catch (err) {
      errors.push(`${name}: ${err.message}`)
    }
  }
  const { names, others } = await gameNames(root)
  for (const file of others) errors.push(`${GAMES_DIR}/${file} is no file of a game: a game is <name>.json and <name>.png.`)
  for (const name of names) {
    try {
      games.push(checkGame(name, await readGameFiles(root, name)))
    } catch (err) {
      errors.push(`${GAMES_DIR}/${name}: ${err.message}`)
    }
  }
  await newestFirst(root, ITEMS_DIR, items)
  await newestFirst(root, GAMES_DIR, games)
  return { items, games, errors }
}

/**
 * Sorts these, of `dir`, newest first, by when each came into the store: its first commit. A
 * store is a git repository, and its history is the one date nobody can forget to write or get
 * wrong. What git does not have yet (just taken) is newer than all, and without git all are the
 * same age: sorted by name before, two of the same age keep that order. One renamed came when it
 * took that name.
 */
async function newestFirst(root, dir, list) {
  const added = new Map()
  try {
    const { stdout } = await promisify(execFile)('git', ['log', '--format=%ct', '--diff-filter=A', '--no-renames', '--name-only', '--relative', '--', dir], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
    // Newest first: the last time one is seen is when it came. An item is a folder, a game its
    // files: either way, its name is the path's second part without its ending.
    let time = 0
    for (const line of stdout.split('\n')) {
      if (/^\d+$/.test(line)) time = Number(line)
      else if (line.startsWith(`${dir}/`)) added.set(line.split('/')[1].replace(/\..*$/, ''), time)
    }
  } catch {}
  const when = (one) => added.get(one.name) ?? Infinity
  list.sort((a, b) => Number(when(b) > when(a)) - Number(when(b) < when(a)))
}

/**
 * The names of the games in games/, sorted, by their files (one without the other is wrong:
 * `checkGame` says so), and what else is there. A store without games/ has none.
 */
async function gameNames(root) {
  const entries = await fs.readdir(path.join(root, GAMES_DIR), { withFileTypes: true }).catch((err) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  const names = new Set()
  const others = []
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    const [, name] = /^([^.]+)\.(?:json|png)$/.exec(e.name) ?? []
    if (e.isFile() && name) names.add(name)
    else others.push(e.name)
  }
  return { names: [...names].sort(), others: others.sort() }
}

/** A game's two files, by their names in games/, those there are. */
async function readGameFiles(root, name) {
  const files = new Map()
  for (const file of [`${name}.json`, `${name}.png`]) {
    const data = await fs.readFile(path.join(root, GAMES_DIR, file)).catch((err) => {
      if (err.code !== 'ENOENT') throw err
    })
    if (data) files.set(file, data)
  }
  return files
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
 * `lucarneStore` serves: `index.json`, `items/<name>/<file>`, `games/<name>.png`, and `_headers`,
 * which lets the editor read them from another site. Throws what is wrong, every item's and
 * game's, and writes nothing then: one that does not pass stops the store from being put online.
 * Gives the items.
 *
 * Items with scripts are built like the others: they reach the store's repo only from its
 * maintainers, as `/submit` refuses scripts (decisions/store.md).
 */
export async function buildStore(root) {
  const { items, games, errors } = await readStore(root)
  if (errors.length) throw new Error(errors.join('\n'))
  const out = path.join(root, BUILD_DIR)
  await fs.rm(out, { recursive: true, force: true })
  for (const item of items) {
    const files = await readFiles(path.join(root, ITEMS_DIR, item.name))
    for (const file of item.thumbnail ? [...item.files, THUMBNAIL_FILE] : item.files) {
      const to = path.join(out, ITEMS_DIR, item.name, file)
      await fs.mkdir(path.dirname(to), { recursive: true })
      await fs.writeFile(to, files.get(file))
    }
  }
  // A game's .json is in the index: only its picture is a file of its own.
  if (games.length) await fs.mkdir(path.join(out, GAMES_DIR), { recursive: true })
  for (const game of games) await fs.copyFile(path.join(root, GAMES_DIR, `${game.name}.png`), path.join(out, GAMES_DIR, `${game.name}.png`))
  await fs.mkdir(out, { recursive: true })
  await fs.writeFile(path.join(out, 'index.json'), JSON.stringify({ items, games }))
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
  const { title } = checkSubmission(files)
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
      const { items, games, errors } = await readStore(root)
      for (const error of errors) logger.error(`[lucarne] store: ${error}`)
      return sendJson(res, { items, games })
    }
    // A game's picture, when the game is all right: its .json is in the index.
    const [, game] = /^games\/([^/]+)\.png$/.exec(rel) ?? []
    if (game) {
      const { games } = await readStore(root)
      if (!games.some((g) => g.name === game)) throw failure(404, 'Not found')
      res.setHeader('Content-Type', 'image/png')
      return res.end(await fs.readFile(path.join(root, GAMES_DIR, `${game}.png`)))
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
    res.setHeader('Content-Type', file === THUMBNAIL_FILE ? 'image/png' : 'application/octet-stream')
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
