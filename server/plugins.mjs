// The editor's plugins: tools anyone makes, each a tab of the editor. A plugin is a folder with a
// web page in it, `~/.lucarne/plugins/<name>/index.html`, and whatever that page loads: the tab is
// called what the page's <title> says. They are this computer's, for every game, and never a
// game's: opening a game someone else made runs no tool of theirs (decisions/plugins.md).
//
//   GET    /__lucarne/plugins                → [{ name, title }]
//   POST   /__lucarne/plugins/new?name=…     → makes a plugin with a page to start from
//   POST   /__lucarne/plugins/add?file=…     → adds the .zip sent, named as its folder or file → { name };
//                                              409 when there is one with that name, unless &replace
//   POST   /__lucarne/plugins/reveal         → shows the plugins' folder
//   GET    /__lucarne/plugins/zip?name=…     → the plugin as a .zip, to give to someone
//   DELETE /__lucarne/plugins?name=…         → deletes its folder
//   GET    /__lucarne/plugin/<name>/<path>   → a file of the plugin
//
// A plugin's page is sandboxed, whichever way it is opened: it has an origin of its own, so it
// reaches neither the routes above nor the game folder's (fs-plugin.mjs). What it does to the game
// goes through the editor, by messages: PAGE_API below asks, editor/src/plugins/bridge.ts answers.
//
// The event `lucarne:plugins`, { name }, says that a file of a plugin changed.

import { watch as fsWatch } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { checkOrigin, httpError, readBody, sendJson } from './http.mjs'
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

/** The page a new plugin starts from: it reads the game, and writes to it. */
const newPage = (title) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  <style>
    body { margin: 0; padding: 24px; background: #161616; color: #eee; font: 14px system-ui; }
  </style>
</head>
<body>
  <p id="sprites"></p>
  <button id="make">Make a sprite</button>
  <script type="module">
    // What a plugin can do: docs/plugins.md, in the engine's guide.
    async function show() {
      const files = await lucarne.list('sprites')
      document.querySelector('#sprites').textContent = files.filter((f) => f.endsWith('.png')).length + ' sprites in ' + lucarne.game
    }
    document.querySelector('#make').onclick = async () => {
      const canvas = new OffscreenCanvas(16, 16)
      const c = canvas.getContext('2d')
      c.fillStyle = '#e43b44'
      c.fillRect(4, 4, 8, 8)
      await lucarne.write('sprites/from-plugin.png', await canvas.convertToBlob())
    }
    lucarne.onChange(show)
    show()
  </script>
</body>
</html>
`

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

/** Every plugin there: the folders with a page (a link to one counts), by name. */
export async function listPlugins(dir) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => NAME_RE.test(n)).sort()
  const found = await Promise.all(names.map(async (name) => {
    const html = await fs.readFile(path.join(dir, name, 'index.html'), 'utf8').catch(() => null)
    return html === null ? [] : [{ name, title: titleOf(html) ?? name }]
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

/** Every file under a folder, with "/", hidden ones left out; none when there is no folder. */
async function filesUnder(folder) {
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(folder, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .filter((p) => !p.split('/').some((part) => part.startsWith('.')))
    .sort()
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

    if (route === 'POST /new') {
      const { name, folder } = folderOf(url)
      await fs.mkdir(root, { recursive: true })
      await fs.mkdir(folder).catch((err) => {
        throw err.code === 'EEXIST' ? httpError(409, 'A plugin with this name already exists.') : err
      })
      const title = name.replace(/[-_]+/g, ' ').trim()
      await fs.writeFile(path.join(folder, 'index.html'), newPage(title[0].toUpperCase() + title.slice(1)))
      await changed(name)
      return sendJson(res, { name })
    }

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
      const { folder } = folderOf(url)
      await there(folder)
      // Of a link, only the link goes.
      await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 })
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
      const answer = (fn) => (req, res) => {
        fn(req, res).catch((err) => {
          res.statusCode = err.status ?? 500
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          res.end(err.status ? err.message : `Server error: ${err.message}`)
          if (!err.status) server.config.logger.error(`[lucarne] ${err.stack ?? err}`)
        })
      }
      server.middlewares.use('/__lucarne/plugins', answer(handle))
      server.middlewares.use('/__lucarne/plugin', answer(serve))

      send = (name) => server.ws.send('lucarne:plugins', { name })
      const timers = new Map()
      try {
        await fs.mkdir(root, { recursive: true })
        for (const { name } of await listPlugins(root)) known.set(name, await stateOf(path.join(root, name)))
        const watcher = fsWatch(root, { recursive: true }, (_event, file) => {
          const name = String(file ?? '').split(/[\\/]/)[0]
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
