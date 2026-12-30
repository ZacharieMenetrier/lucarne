// The editor's plugins: tools anyone makes, each a tab of the editor. A plugin is a folder with a
// web page in it, `~/.lucarne/plugins/<name>/index.html`, and whatever that page loads: the tab is
// called what the page's <title> says. They are this computer's, for every game, and never a
// game's: opening a game someone else made runs no tool of theirs (decisions/plugins.md).
// The ones pinned have their tab in the editor's top bar; the others open from the Plugins page.
// Which are is the person's too, for every game: `.pinned.json` next to them, a list of names.
//
//   GET    /__lucarne/plugins                → [{ name, title, pinned }]
//   POST   /__lucarne/plugins/add?file=…     → adds the .zip sent, named as its folder or file → { name };
//                                              409 when there is one with that name, unless &replace
//   POST   /__lucarne/plugins/pin?name=…     → its tab is in the top bar
//   POST   /__lucarne/plugins/unpin?name=…   → and no longer
//   POST   /__lucarne/plugins/reveal         → shows the plugins' folder
//   GET    /__lucarne/plugins/zip?name=…     → the plugin as a .zip, to give to someone
//   DELETE /__lucarne/plugins?name=…         → deletes its folder
//   GET    /__lucarne/plugin/<name>/<path>   → a file of the plugin
//
// A plugin's page is sandboxed, whichever way it is opened: it has an origin of its own, so it
// reaches neither the routes above nor the game folder's (fs-plugin.mjs). What it does to the game
// goes through the editor, by messages: PAGE_API below asks, editor/src/plugins/bridge.ts answers.
//
// The event `lucarne:plugins` says that the plugins changed: { name } that a file of that one did,
// {} that one was pinned or unpinned.

import { watch as fsWatch } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { filesUnder } from './files.mjs'
import { answering, checkOrigin, httpError, readBody, sendJson } from './http.mjs'
import { NAME_RE, nameError, nameFromFile } from './names.mjs'
import { openFolder } from './reveal.mjs'
import { unzip, zipOf } from './zip.mjs'

/** Where plugins are: the same place on every computer. */
export const PLUGINS_DIR = path.join(os.homedir(), '.lucarne', 'plugins')

/** What a plugin's page may do: run, open files and links, save files. Never be of the editor's origin. */
const SANDBOX = 'allow-scripts allow-forms allow-modals allow-downloads allow-pointer-lock allow-popups allow-popups-to-escape-sandbox'

const SETTLE_MS = 100

/** What a module, a style or a WebAssembly file must be served as to be taken. */
const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon',
  wasm: 'application/wasm', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
}

/**
 * `lucarne`, in a plugin's page before any script of its own. Without the editor (the page opened
 * on its own) there is none, which is how a page can tell.
 */
const PAGE_API = (game) => `<script>{
  const waiting = new Map(), listeners = []
  let last = 0
  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data) return
    if (e.data.lucarneChange) for (const f of listeners) f(e.data.lucarneChange)
    const asked = waiting.get(e.data.lucarne)
    if (!asked) return
    waiting.delete(e.data.lucarne)
    if (e.data.error === undefined) asked.resolve(e.data.value)
    else asked.reject(new Error(e.data.error))
  })
  const ask = (call, ...args) => new Promise((resolve, reject) => {
    waiting.set(++last, { resolve, reject })
    parent.postMessage({ lucarne: last, call, args }, '*')
  })
  window.lucarne = Object.freeze({
    game: ${JSON.stringify(game).replace(/</g, '\\u003c')},
    list: (folder) => ask('list', folder),
    read: (path) => ask('read', path),
    readText: async (path) => { const file = await ask('read', path); return file && new TextDecoder().decode(file) },
    write: async (path, data) => ask('write', path, data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data),
    onChange: (listener) => { listeners.push(listener) },
  })
}</script>`

/** The page's <title>, as it reads; null without one. */
export function titleOf(html) {
  const text = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1].replace(/\s+/g, ' ').trim()
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
  return text ? text.replace(/&(amp|lt|gt|quot|#39);/g, (_, n) => named[n]) : null
}

/** A page with `lucarne` in it, before its first script. */
export function withApi(html, game) {
  const at = /<head[^>]*>/i.exec(html) ?? /<html[^>]*>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html)
  const end = at ? at.index + at[0].length : 0
  return html.slice(0, end) + PAGE_API(game) + html.slice(end)
}

/** The file saying which plugins are pinned. No plugin's name starts with a dot, and none is served. */
const pinnedFile = (dir) => path.join(dir, '.pinned.json')

/** The names pinned; none when nothing was, or the file is not a list. */
async function readPinned(dir) {
  try {
    const names = JSON.parse(await fs.readFile(pinnedFile(dir), 'utf8'))
    return Array.isArray(names) ? names.filter((n) => typeof n === 'string') : []
  } catch {
    return []
  }
}

/** Pins or unpins a plugin. */
async function setPinned(dir, name, pinned) {
  const before = await readPinned(dir)
  if (before.includes(name) === pinned) return
  const names = before.filter((n) => n !== name)
  if (pinned) names.push(name)
  await fs.writeFile(pinnedFile(dir), `${JSON.stringify(names.sort())}\n`)
}

/**
 * Every plugin there: the folders with a page (a link to one counts), by name. None is pinned
 * until the person pins it: a tool added shows in the bar only once it is wanted there.
 */
export async function listPlugins(dir) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => NAME_RE.test(n)).sort()
  const pinned = await readPinned(dir)
  const found = await Promise.all(names.map(async (name) => {
    const html = await fs.readFile(path.join(dir, name, 'index.html'), 'utf8').catch(() => null)
    return html === null ? [] : [{ name, title: titleOf(html) ?? name, pinned: pinned.includes(name) }]
  }))
  return found.flat()
}

/**
 * The files of a plugin's zip, by their path in the plugin's folder, and the name it gives: that
 * of the folder everything is in, when there is one, else the .zip's. Throws for what is no plugin.
 */
export function readPlugin(zip, file) {
  let entries
  try {
    entries = unzip(zip)
  } catch {
    throw httpError(400, `${file} is not a .zip.`)
  }
  // What a Mac adds, and folders on their own, are nothing of the plugin's.
  entries = entries.filter(([p]) => !p.endsWith('/') && !p.split('/').some((part) => part === '__MACOSX' || part === '.DS_Store'))
  for (const [p] of entries) {
    if (p.includes('\\') || p.includes(':') || p.split('/').some((part) => part === '' || part.startsWith('.'))) throw httpError(400, `${file} has a file that cannot be in a plugin: ${p}`)
  }
  let name = nameFromFile(file, 'plugin')
  if (!entries.some(([p]) => p === 'index.html')) {
    const top = entries[0]?.[0].split('/')[0]
    if (!entries.some(([p]) => p === `${top}/index.html`) || !entries.every(([p]) => p.startsWith(`${top}/`))) {
      throw httpError(400, `${file} is not a plugin: it has no index.html.`)
    }
    entries = entries.map(([p, data]) => [p.slice(top.length + 1), data])
    // Not a file's name: what follows a dot is part of it.
    name = nameFromFile(`${top}.zip`, name)
  }
  return { name, entries }
}

/** What tells a plugin's files from what they were: reading them changes nothing of it. */
async function stateOf(folder) {
  const stats = await Promise.all((await filesUnder(folder)).map(async (p) => {
    const s = await fs.stat(path.join(folder, p)).catch(() => null)
    return `${p} ${s?.size} ${s?.mtimeMs}`
  }))
  return stats.join('\n')
}

export function lucarnePlugins(dir, game) {
  const root = path.resolve(dir)
  /** Each plugin's files when the editors last heard of them. */
  const known = new Map()
  let send = () => {}

  /** Tells every editor open that a plugin's files changed, once per change. */
  async function changed(name) {
    const state = await stateOf(path.join(root, name))
    if ((known.get(name) ?? '') === state) return
    known.set(name, state)
    send(name)
  }

  function folderOf(url) {
    const name = url.searchParams.get('name') ?? ''
    const wrong = nameError(name, 'plugin', 'model-to-sprite')
    if (wrong) throw httpError(400, wrong)
    return { name, folder: path.join(root, name) }
  }

  async function there(folder) {
    if (!(await fs.stat(path.join(folder, 'index.html')).catch(() => null))) throw httpError(404, 'No such plugin')
  }

  async function handle(req, res) {
    checkOrigin(req)
    const url = new URL(req.url, 'http://local')
    const route = `${req.method} ${url.pathname.replace(/\/$/, '')}`

    if (route === 'GET ') return sendJson(res, await listPlugins(root))

    if (route === 'POST /add') {
      const { name, entries } = readPlugin(await readBody(req), path.basename(url.searchParams.get('file') || 'plugin.zip'))
      const folder = path.join(root, name)
      if (await fs.lstat(folder).catch(() => null)) {
        if (!url.searchParams.has('replace')) throw httpError(409, name)
        await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 })
      }
      for (const [p, data] of entries) {
        const abs = path.join(folder, ...p.split('/'))
        await fs.mkdir(path.dirname(abs), { recursive: true })
        await fs.writeFile(abs, data)
      }
      await changed(name)
      return sendJson(res, { name })
    }

    if (route === 'POST /pin' || route === 'POST /unpin') {
      const { name, folder } = folderOf(url)
      await there(folder)
      await setPinned(root, name, route === 'POST /pin')
      send()
      return sendJson(res, {})
    }

    if (route === 'POST /reveal') {
      await fs.mkdir(root, { recursive: true })
      await openFolder(root)
      return sendJson(res, {})
    }

    if (route === 'GET /zip') {
      const { name, folder } = folderOf(url)
      await there(folder)
      const entries = await Promise.all((await filesUnder(folder)).map(async (p) => [`${name}/${p}`, await fs.readFile(path.join(folder, ...p.split('/')))]))
      res.setHeader('Content-Type', 'application/zip')
      res.setHeader('Content-Disposition', `attachment; filename="${name}.zip"`)
      return res.end(zipOf(entries))
    }

    if (route === 'DELETE ') {
      const { name, folder } = folderOf(url)
      await there(folder)
      // Of a link, only the link goes.
      await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 })
      // Another added later with its name is not pinned for it.
      await setPinned(root, name, false)
      return sendJson(res, {})
    }

    throw httpError(404, 'Unknown route')
  }

  /** A plugin's file. Asked for by a page with an origin of its own, so any origin may read it. */
  async function serve(req, res) {
    if (req.method !== 'GET') throw httpError(405, 'Read only')
    const parts = decodeURIComponent(new URL(req.url, 'http://local').pathname).split('/').slice(1)
    if (parts.at(-1) === '') parts[parts.length - 1] = 'index.html'
    if (parts.length < 2 || !NAME_RE.test(parts[0]) || parts.some((p) => p === '' || p.startsWith('.') || /[\\:]/.test(p))) throw httpError(404, 'Not found')
    const data = await fs.readFile(path.join(root, ...parts)).catch((err) => {
      if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes(err.code)) throw httpError(404, 'Not found')
      throw err
    })
    const type = TYPES[path.extname(parts.at(-1)).slice(1).toLowerCase()] ?? 'application/octet-stream'
    res.setHeader('Content-Type', type)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Content-Security-Policy', `sandbox ${SANDBOX}`)
    res.end(type === TYPES.html ? withApi(data.toString('utf8'), game) : data)
  }

  return {
    name: 'lucarne-plugins',
    async configureServer(server) {
      server.middlewares.use('/__lucarne/plugins', answering(handle, server.config.logger))
      server.middlewares.use('/__lucarne/plugin', answering(serve, server.config.logger))

      send = (name) => server.ws.send('lucarne:plugins', { name })
      const timers = new Map()
      try {
        await fs.mkdir(root, { recursive: true })
        for (const { name } of await listPlugins(root)) known.set(name, await stateOf(path.join(root, name)))
        const watcher = fsWatch(root, { recursive: true }, (_event, file) => {
          const name = String(file ?? '').split(/[\\/]/)[0]
          // Not `.pinned.json`, nor anything else that is no plugin.
          if (!NAME_RE.test(name)) return
          clearTimeout(timers.get(name))
          timers.set(name, setTimeout(() => void changed(name), SETTLE_MS))
        })
        watcher.on('error', () => {})
        server.httpServer?.on('close', () => watcher.close())
      } catch (err) {
        server.config.logger.error(`[lucarne] cannot watch the plugins: ${err.message}`)
      }
    },
  }
}
