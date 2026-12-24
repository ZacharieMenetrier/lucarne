// Vite plugin that exposes the game folder to the editor, locally only.
//
//   GET    /__lucarne/info              → { name, root }: the game folder, its name and its path (for the language server)
//   GET    /__lucarne/list?dir=sprites  → ["hero.png", "hero.json", "farm/cow.png", …] (files only, those of its groups too: see gamefiles.mjs)
//   GET    /__lucarne/files?dir=sprites → every file of the folder in one response (see sendFiles)
//   GET    /__lucarne/fs?path=…         → raw content (404 if missing)
//   PUT    /__lucarne/fs?path=…         → writes the request body
//   DELETE /__lucarne/fs?path=…         → deletes the file
//   POST   /__lucarne/build             → rebuilds game.js from actors/, services/ and code/, and
//                                         type-checks it → { ok, error?, missing?, typeErrors? }
//   GET    /__lucarne/build/map         → the source map of the last game.js built (in memory only)
//   GET    /__lucarne/code              → { files, folders }: the Code page's. Its files: every .ts of actors/, services/, code/, render.ts, every .txt of code/, every .glsl of shaders/;
//                                         the folders inside those four, empty ones too
//   POST   /__lucarne/folder?path=…     → makes a folder of the code
//   POST   /__lucarne/folder?path=…&to=… → moves it, with all it holds (409 when `to` is there)
//   DELETE /__lucarne/folder?path=…     → deletes it when it is empty (409 when it is not)
//   GET    /__lucarne/export            → { zip, apk, aab, exe, sh }: the last builds, { path, size, time } each, or null
//   POST   /__lucarne/export?platform=web → builds the game for one platform (see export.mjs)
//                                         → { ok, zip?, apk?, aab?, exe?, sh?, error?, typeErrors? }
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
// - Every change to a file of the editor's (in the folder, one folder down, or the code at any
//   depth) is sent to it over Vite's websocket, which every page of the editor already has
//   open: the event `lucarne:change`, { path, version } (version null: the file is gone). The
//   editor's own writes come back too; it knows their versions, and lets them pass. A folder of
//   the code that came, went or changed is `lucarne:folder`, { path }.

import { watch as fsWatch } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { gameBuilder } from './build.mjs'
import { PLATFORMS, exportGame, lastBuild, revealBuild } from './export.mjs'
import { lspBridge } from './lsp.mjs'
import { listFiles } from './gamefiles.mjs'
import { EDITOR_FOLDERS, GROUP_FOLDERS, SHADERS_DIR, groupIn, isCodeSource, isInCode, withoutGroup } from './layout.mjs'
import { replaceFile } from './replace.mjs'
import { codeFolders, gameSources, gameTexts } from './rules.mjs'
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
      if (dir !== '') resolveSafe(dir)
      return sendJson(res, await listFiles(root, dir))
    }

    if (route === '/files' && req.method === 'GET') {
      const dir = url.searchParams.get('dir')
      const abs = resolveSafe(dir)
      const names = await listFiles(root, dir)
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
      // The code, render.ts among it, the texts it imports, then the shaders: what the Code page lists.
      const shaders = (await listFiles(root, SHADERS_DIR)).filter((n) => n.endsWith('.glsl')).map((n) => `${SHADERS_DIR}/${n}`)
      return sendJson(res, { files: [...gameSources(root), ...gameTexts(root), ...shaders], folders: codeFolders(root) })
    }

    if (route === '/folder' && (req.method === 'POST' || req.method === 'DELETE')) {
      const from = url.searchParams.get('path')
      const to = url.searchParams.get('to')
      for (const p of to === null ? [from] : [from, to]) {
        resolveSafe(p)
        if (!isInCode(p)) throw httpError(400, `No folder of the code: ${p}`)
      }
      const abs = resolveSafe(from)
      if (req.method === 'DELETE') {
        // What the Finder leaves in a folder it showed is no file of the game's.
        const held = await fs.readdir(abs).catch(() => null)
        if (held?.some((n) => n !== '.DS_Store')) throw httpError(409, `${from}/ is not empty`)
        await fs.rm(abs, { recursive: true, force: true })
      } else if (to === null) await fs.mkdir(abs, { recursive: true })
      else {
        if (to.startsWith(`${from}/`)) throw httpError(400, `${from}/ cannot go inside itself`)
        const there = await fs.stat(resolveSafe(to)).catch(() => null)
        // On a disk that does not tell Enemies from enemies, that is the folder itself, renamed.
        if (there && there.ino !== (await fs.stat(abs)).ino) throw httpError(409, `${to}/ is there already`)
        await fs.mkdir(path.dirname(resolveSafe(to)), { recursive: true })
        await fs.rename(abs, resolveSafe(to))
      }
      res.statusCode = 204
      return res.end()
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
          // Its folder can go as it is written, a group's with its last file (DELETE below): made again.
          await fs.writeFile(tmp, body).catch(async (err) => {
            if (err.code !== 'ENOENT') throw err
            await fs.mkdir(path.dirname(abs), { recursive: true })
            await fs.writeFile(tmp, body)
          })
          await replaceFile(tmp, abs)
        })
        res.statusCode = 204
        return res.end()
      }
      if (req.method === 'DELETE') {
        await alone(abs, async () => {
          await checkBase(req, abs)
          await fs.rm(abs, { force: true })
          // A group's folder goes with its last file (rmdir refuses one that holds something).
          // The code's stay: they are made and deleted on the Code page.
          const rel = url.searchParams.get('path')
          if (groupIn(rel) && GROUP_FOLDERS.includes(rel.split('/')[0])) await fs.rmdir(path.dirname(abs)).catch(() => {})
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
      const changed = changeFeed(root, (rel, version) => server.ws.send('lucarne:change', { path: rel, version }), (rel) => server.ws.send('lucarne:folder', { path: rel }))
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
 * it is not the one sent last. Only the editor's files: in the folder, one folder down
 * (sprites/hero.png), in a group (sprites/farm/cow.png) or the code at any depth
 * (code/ai/path.ts), never hidden (.git, a temporary file). A folder of these files or a group's,
 * moved whole (in the Finder), is heard of alone: the files in it are looked at then, or, gone, its
 * path is sent. So is a folder of the code: `sendFolder` gets its path.
 */
export function changeFeed(root, send, sendFolder = () => {}) {
  const timers = new Map()
  const sent = new Map()
  const changed = (rel) => {
    const parts = rel.split('/')
    if ((withoutGroup(rel).split('/').length > 2 && !isInCode(rel)) || parts.some((p) => p === '' || p.startsWith('.'))) return
    clearTimeout(timers.get(rel))
    timers.set(rel, setTimeout(async () => {
      timers.delete(rel)
      let version
      try {
        version = versionOf(await fs.readFile(path.join(root, ...parts)))
      } catch (err) {
        // A folder is not a file; anything else unreadable will change again.
        if (parts.length === 1 ? Object.hasOwn(EDITOR_FOLDERS, rel) : parts.length === 2 && GROUP_FOLDERS.includes(parts[0])) {
          if (err.code === 'EISDIR') for (const name of await listFiles(root, parts[0])) if (`${parts[0]}/${name}`.startsWith(`${rel}/`)) changed(`${parts[0]}/${name}`)
          // Gone whole, what was sent of it says nothing any more: put back, its files are sent again.
          if (err.code === 'ENOENT') for (const file of [...sent.keys()]) if (file === rel || file.startsWith(`${rel}/`)) sent.delete(file)
        }
        // Gone, a folder is told from a file by its name, which has no ending.
        if (isInCode(rel) && (err.code === 'EISDIR' || (err.code === 'ENOENT' && !parts.at(-1).includes('.')))) return sendFolder(rel)
        if (err.code !== 'ENOENT') return
        version = null
      }
      // Next to the code, deep in its folders, are files of no use to the editor.
      if (parts.length > 2 && !groupIn(rel) && !isCodeSource(rel)) return
      if (sent.get(rel) === version) return
      sent.set(rel, version)
      send(rel, version)
    }, SETTLE_MS))
  }
  return changed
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
