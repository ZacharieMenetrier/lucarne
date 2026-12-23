// Vite plugin that exposes the game folder to the editor, locally only.
//
//   GET    /__lucarne/info              → { name, root }: the game folder, its name and its path (for the language server)
//   GET    /__lucarne/list?dir=sprites  → ["hero.png", "hero.json", …] (files only)
//   GET    /__lucarne/files?dir=sprites → every file of the folder in one response (see sendFiles)
//   GET    /__lucarne/fs?path=…         → raw content (404 if missing)
//   PUT    /__lucarne/fs?path=…         → writes the request body
//   DELETE /__lucarne/fs?path=…         → deletes the file
//   POST   /__lucarne/build             → rebuilds game.js from actors/, services/ and code/, and
//                                         type-checks it → { ok, error?, missing?, typeErrors? }
//   GET    /__lucarne/build/map         → the source map of the last game.js built (in memory only)
//   GET    /__lucarne/code              → the files of the Code page: every .ts of actors/, services/, code/, render.ts, shaders/*.glsl
//   GET    /__lucarne/export            → { zip, apk, aab, exe, sh }: the last builds, { path, size, time } each, or null
//   POST   /__lucarne/export?platform=web → builds the game for one platform (see export.mjs)
//                                         → { ok, zip?, apk?, aab?, exe?, error?, typeErrors? }
//   POST   /__lucarne/export/reveal?platform=web → { shown }: the platform's build, shown in its folder
//
// Paths are relative to the game folder. Paths that leave it, and paths that
// go through a hidden entry (.git, .env…), are rejected.
//
// Other apps change the folder while the editor is open (an AI, git, an editor in another
// window), so the editor never writes over a version of a file it has not seen:
// - A write or a delete says the version it replaces (X-Lucarne-Base, see version.mjs, or
//   NONE for a file that should not exist yet). When the file is another one by then, it is
//   refused with 409, and the editor reads the file again instead.
// - Every change to a file of the editor's (in the folder, or one folder down) is sent to it
//   over Vite's websocket, which every page of the editor already has open: the event
//   `lucarne:change`, { path, version } (version null: the file is gone). The editor's own
//   writes come back too; it knows their versions, and lets them pass.

import { watch as fsWatch } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { gameBuilder } from './build.mjs'
import { PLATFORMS, exportGame, lastBuild, revealBuild } from './export.mjs'
import { lspBridge } from './lsp.mjs'
import { SHADERS_DIR } from './layout.mjs'
import { replaceFile } from './replace.mjs'
import { gameSources } from './rules.mjs'
import { versionOf } from './version.mjs'

const MAX_BODY = 32 * 1024 * 1024
/** X-Lucarne-Base for a file that should not exist: not a version, which is base 36. */
const NONE = '-'
/** How long a file is left alone after it changes before its version is sent: an app saving
 * a file often touches it several times in a row. */
const SETTLE_MS = 30

export function lucarneFs(gameDir) {
  const root = path.resolve(gameDir)
  let builder = null
  /** The build under way, if any: the next one waits for it rather than building alongside. */
  let exporting = Promise.resolve()
  /** The write or delete under way on each file: the next one waits for it (see `alone`). */
  const busy = new Map()
  let writes = 0

  /**
   * Runs a write or a delete of `abs` once the one before it is done: checking the version it
   * replaces, then writing, is one step that no other write of that file comes between (two
   * windows saving at once would both pass the check otherwise).
   */
  function alone(abs, fn) {
    // What `busy` holds never rejects.
    const run = (busy.get(abs) ?? Promise.resolve()).then(fn)
    const settled = run.catch(() => {})
    busy.set(abs, settled)
    void settled.then(() => {
      if (busy.get(abs) === settled) busy.delete(abs)
    })
    return run
  }

  function resolveSafe(rel) {
    if (typeof rel !== 'string' || rel === '') throw httpError(400, 'Missing path')
    const parts = rel.split('/')
    if (parts.some((p) => p === '' || p.startsWith('.') || p.includes('\\'))) {
      throw httpError(400, `Path rejected: ${rel}`)
    }
    const abs = path.resolve(root, ...parts)
    if (!abs.startsWith(root + path.sep)) throw httpError(400, `Path rejected: ${rel}`)
    return abs
  }

  async function handle(req, res) {
    // Reject requests from another site (the server only listens locally,
    // but a web page open in the browser could still call it).
    const site = req.headers['sec-fetch-site']
    if (site && site !== 'same-origin' && site !== 'none') throw httpError(403, 'Origin rejected')
    const origin = req.headers.origin
    // "null" from a sandboxed frame or a file:// page is no URL: refused too.
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== req.headers.host)) throw httpError(403, 'Origin rejected')

    const url = new URL(req.url, 'http://local')
    const route = url.pathname

    if (route === '/info' && req.method === 'GET') {
      return sendJson(res, { name: path.basename(root), root })
    }

    if (route === '/list' && req.method === 'GET') {
      const dir = url.searchParams.get('dir') ?? ''
      return sendJson(res, await listFiles(dir === '' ? root : resolveSafe(dir)))
    }

    if (route === '/files' && req.method === 'GET') {
      const abs = resolveSafe(url.searchParams.get('dir'))
      const names = await listFiles(abs)
      const contents = new Array(names.length)
      // A few files at a time: thousands opened at once would run out of file descriptors.
      let next = 0
      await Promise.all(Array.from({ length: 32 }, async () => {
        while (next < names.length) {
          const i = next++
          contents[i] = await fs.readFile(path.join(abs, names[i]))
        }
      }))
      return sendFiles(res, names, contents)
    }

    if (route === '/build' && req.method === 'POST') {
      return sendJson(res, await builder.build())
    }

    if (route === '/export' && req.method === 'GET') {
      return sendJson(res, await lastBuild(root))
    }

    if (route === '/export' && req.method === 'POST') {
      const platform = platformOf(url)
      const made = exporting.then(() => exportGame(root, builder, platform))
      exporting = made.catch(() => {})
      return sendJson(res, await made)
    }

    if (route === '/export/reveal' && req.method === 'POST') {
      return sendJson(res, { shown: await revealBuild(root, platformOf(url)) })
    }

    if (route === '/code' && req.method === 'GET') {
      // The code, render.ts among it, then the shaders: what the Code page lists.
      const shaders = (await fs.readdir(path.join(root, SHADERS_DIR)).catch(() => [])).filter((n) => n.endsWith('.glsl')).sort().map((n) => `${SHADERS_DIR}/${n}`)
      return sendJson(res, [...gameSources(root), ...shaders])
    }

    if (route === '/build/map' && req.method === 'GET') {
      const map = builder.sourceMap()
      if (!map) throw httpError(404, 'No game.js built yet')
      return sendJson(res, map)
    }

    if (route === '/fs') {
      const abs = resolveSafe(url.searchParams.get('path'))
      if (req.method === 'GET') {
        try {
          const data = await fs.readFile(abs)
          res.setHeader('Content-Type', 'application/octet-stream')
          res.setHeader('Cache-Control', 'no-store')
          return res.end(data)
        } catch (err) {
          if (err.code === 'ENOENT') throw httpError(404, 'Not found')
          throw err
        }
      }
      if (req.method === 'PUT') {
        const body = await readBody(req)
        await alone(abs, async () => {
          await checkBase(req, abs)
          await fs.mkdir(path.dirname(abs), { recursive: true })
          // Atomic write: a hidden temporary file of its own, then rename.
          const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.${++writes}.tmp`)
          await fs.writeFile(tmp, body)
          await replaceFile(tmp, abs)
        })
        res.statusCode = 204
        return res.end()
      }
      if (req.method === 'DELETE') {
        await alone(abs, async () => {
          await checkBase(req, abs)
          await fs.rm(abs, { force: true })
        })
        res.statusCode = 204
        return res.end()
      }
    }

    throw httpError(404, 'Unknown route')
  }

  return {
    name: 'lucarne-fs',
    configureServer(server) {
      builder = gameBuilder(root, server.config.logger)
      void builder.build()
      // The Code page's language server, over the same websocket (see lsp.mjs).
      lspBridge(server, root)
      const changed = changeFeed(root, (rel, version) => server.ws.send('lucarne:change', { path: rel, version }))
      const unwatch = watchFolder(root, server.config.logger, (rel) => {
        builder.changed(rel)
        changed(rel)
      })
      server.httpServer?.on('close', unwatch)
      server.middlewares.use('/__lucarne', (req, res) => {
        handle(req, res).catch((err) => {
          res.statusCode = err.status ?? 500
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          res.end(err.status ? err.message : `Server error: ${err.message}`)
          if (!err.status) server.config.logger.error(`[lucarne] ${err.stack ?? err}`)
        })
      })
    },
  }
}

/** Refuses a write or a delete that does not replace the version it says (X-Lucarne-Base). */
async function checkBase(req, abs) {
  const base = req.headers['x-lucarne-base']
  if (base === undefined) return
  if (((await versionAt(abs)) ?? NONE) !== base) throw httpError(409, 'Changed on disk since the editor read it')
}

/** The version of the file there, null when there is none (or a folder). */
async function versionAt(abs) {
  try {
    return versionOf(await fs.readFile(abs))
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EISDIR') return null
    throw err
  }
}

/** Calls `onFile` with the path (relative, with "/") of every file that changes in the
 * folder, at any depth. Returns a function that stops watching. */
function watchFolder(root, logger, onFile) {
  let watcher
  try {
    watcher = fsWatch(root, { recursive: true }, (_event, file) => {
      if (file) onFile(String(file).split(path.sep).join('/'))
    })
  } catch (err) {
    logger.error(`[lucarne] cannot watch the game folder: ${err.message}`)
    return () => {}
  }
  return () => watcher.close()
}

/**
 * Takes the paths that changed; once each has settled, sends its version to the editor when
 * it is not the one sent last. Only the editor's files: in the folder or one folder down
 * (sprites/hero.png), never hidden (.git, a temporary file).
 */
export function changeFeed(root, send) {
  const timers = new Map()
  const sent = new Map()
  return (rel) => {
    const parts = rel.split('/')
    if (parts.length > 2 || parts.some((p) => p === '' || p.startsWith('.'))) return
    clearTimeout(timers.get(rel))
    timers.set(rel, setTimeout(async () => {
      timers.delete(rel)
      let version
      try {
        version = versionOf(await fs.readFile(path.join(root, ...parts)))
      } catch (err) {
        // A folder is not a file; anything else unreadable will change again.
        if (err.code !== 'ENOENT') return
        version = null
      }
      if (sent.get(rel) === version) return
      sent.set(rel, version)
      send(rel, version)
    }, SETTLE_MS))
  }
}

/** The names of the files (not folders, not hidden) directly inside a folder, sorted;
 * none when the folder does not exist. */
async function listFiles(abs) {
  try {
    const entries = await fs.readdir(abs, { withFileTypes: true })
    return entries.filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name).sort()
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
}

/**
 * Many files in one response: their names and sizes as JSON, then their contents one after
 * the other. The JSON's length in bytes comes first, as 4 bytes (big-endian):
 *
 *   [length][{"names": ["hero.png", …], "sizes": [812, …]}][hero.png's bytes][…]
 */
function sendFiles(res, names, contents) {
  const head = Buffer.from(JSON.stringify({ names, sizes: contents.map((c) => c.length) }))
  const length = Buffer.alloc(4)
  length.writeUInt32BE(head.length)
  res.setHeader('Content-Type', 'application/octet-stream')
  res.setHeader('Cache-Control', 'no-store')
  res.end(Buffer.concat([length, head, ...contents]))
}

/** The platform a build route is asked for. */
function platformOf(url) {
  const platform = url.searchParams.get('platform')
  if (!Object.hasOwn(PLATFORMS, platform)) throw httpError(400, `platform: ${Object.keys(PLATFORMS).join(' or ')}`)
  return platform
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

function sendJson(res, value) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(httpError(413, 'File too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}
