// The desktop app: Lucarne for whoever does not use a terminal. One window, which shows the
// hub (hub.html: the games, a new one, an update) or the editor of one game, served by the
// engine of this repo (server/start.mjs, as `lucarne dev` does) at http://localhost:5172.
//
// One game at a time, on one fixed port: saves are per origin, so the port never moves, and it
// is not 5173, so the app runs next to `lucarne dev`. Games are made in ~/Documents/Lucarne Games;
// one opened from elsewhere is remembered (recent.json, in the app's data folder).
//
// `npm run app` (at the root) runs it from this checkout; the release workflow packages it
// (electron-builder.config.cjs). Why it is this way: decisions/platforms.md.

import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { nameError } from '../server/names.mjs'
import { start } from '../server/start.mjs'
import { installUpdate, latestRelease } from './update.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const PORT = 5172
const ORIGIN = `http://localhost:${PORT}`
const VERSION = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8')).version

// The same data folder from this checkout as packaged (app/package.json is named otherwise).
app.setName('Lucarne')
app.setPath('userData', path.join(app.getPath('appData'), 'Lucarne'))
const GAMES = path.join(app.getPath('documents'), 'Lucarne Games')
const RECENT = path.join(app.getPath('userData'), 'recent.json')

// The window has no title bar of its own: the page's top bar is one, with the system's window
// buttons over its end (the traffic lights at the left on a Mac, minimize, maximize and close at
// the right elsewhere), as in other desktop apps. The page makes room for them and drags the
// window by its bar (editor/src/titlebar.ts; the hub's frosted pane, which holds nothing else).
// The buttons take the bar's height less its bottom border (the editor's --topbar is 52px), and
// its color on each page: the hub's pane over the night, the editor's panel (--panel).
const TITLEBAR = 51
const HUB_BAR = { color: '#141e41', symbolColor: '#f4f1ea', height: TITLEBAR }
const EDITOR_BAR = { color: '#1e1e1e', symbolColor: '#ededed', height: TITLEBAR }
/** On a Mac the traffic lights are not painted, only placed: centered in the bar. */
const TRAFFIC_LIGHTS = { x: 19, y: 19 }

/** The window buttons' colors for the page shown (a Mac's never change). */
function titlebar(bar) {
  if (process.platform !== 'darwin') win?.setTitleBarOverlay(bar)
}

/** @type {BrowserWindow | null} */
let win = null
/** The editor's server, and the game it serves, while one is open. */
let server = null
let game = null

// One app: opening it again shows the window already there (the port is taken anyway).
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

app.whenReady().then(() => {
  Menu.setApplicationMenu(menu())
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    title: 'Lucarne',
    backgroundColor: '#0b1530',   // the hub's night, also while a game opens
    titleBarStyle: 'hidden',
    titleBarOverlay: HUB_BAR,
    trafficLightPosition: TRAFFIC_LIGHTS,
    webPreferences: { preload: path.join(here, 'preload.cjs') },
  })
  // The hub and the editor stay in the window; a link to anywhere else opens in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(ORIGIN + '/')) return { action: 'allow' }
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(ORIGIN + '/') || url.startsWith('file:')) return
    e.preventDefault()
    if (/^https?:/.test(url)) void shell.openExternal(url)
  })
  // The window is named after the game it shows, not after the editor's page.
  win.on('page-title-updated', (e) => game && e.preventDefault())
  win.on('closed', () => (win = null))
  void showHub()
})

app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => void server?.close())

async function showHub() {
  await stopGame()
  win?.setTitle('Lucarne')
  titlebar(HUB_BAR)
  await win?.loadFile(path.join(here, 'hub.html'))
}

async function stopGame() {
  const s = server
  server = null
  game = null
  Menu.setApplicationMenu(menu())
  await s?.close()
}

/** Opens the editor on `dir`, made if missing. */
async function openGame(dir) {
  await stopGame()
  try {
    server = await start({ gameDir: dir, port: PORT, cacheDir: path.join(app.getPath('userData'), 'vite') })
  } catch (err) {
    console.error(err)
    dialog.showErrorBox('Lucarne could not open this game', String(err?.message ?? err))
    await showHub()
    return
  }
  game = dir
  await remember(dir)
  Menu.setApplicationMenu(menu())
  win?.setTitle(path.basename(dir))
  titlebar(EDITOR_BAR)
  await win?.loadURL(ORIGIN + '/')
}

async function chooseGame() {
  if (!win) return
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Open a game folder',
    defaultPath: GAMES,
    properties: ['openDirectory', 'createDirectory'],
  })
  if (!canceled && filePaths[0]) await openGame(filePaths[0])
}

function menu() {
  const mac = process.platform === 'darwin'
  return Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Games', accelerator: 'CmdOrCtrl+Shift+H', click: () => void showHub() },
        { label: 'Open Game…', accelerator: 'CmdOrCtrl+O', click: () => void chooseGame() },
        { label: mac ? 'Show Game in Finder' : 'Show Game Folder', enabled: !!game, click: () => game && shell.openPath(game) },
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ])
}

// --- The games ----------------------------------------------------------------------------

/** Games opened from outside ~/Documents/Lucarne Games, newest first: { path, opened }. */
async function recent() {
  try {
    const list = JSON.parse(await fsp.readFile(RECENT, 'utf8'))
    return Array.isArray(list) ? list.filter((g) => typeof g?.path === 'string') : []
  } catch {
    return []
  }
}

async function remember(dir) {
  const list = (await recent()).filter((g) => g.path !== dir)
  list.unshift({ path: dir, opened: Date.now() })
  await fsp.mkdir(path.dirname(RECENT), { recursive: true })
  await fsp.writeFile(RECENT, JSON.stringify(list.slice(0, 50), null, 2))
}

/** Every game the hub shows, last opened (or changed) first: { name, path, time }. */
async function games() {
  const opened = new Map((await recent()).map((g) => [g.path, g.opened]))
  const dirs = new Set()
  try {
    for (const e of await fsp.readdir(GAMES, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.')) dirs.add(path.join(GAMES, e.name))
    }
  } catch {}
  for (const dir of opened.keys()) dirs.add(dir)
  const list = []
  for (const dir of dirs) {
    const stat = await fsp.stat(dir).catch(() => null)
    if (!stat?.isDirectory()) continue
    list.push({ name: path.basename(dir), path: dir, inGames: path.dirname(dir) === GAMES, time: Math.max(opened.get(dir) ?? 0, stat.mtimeMs) })
  }
  return list.sort((a, b) => b.time - a.time)
}

// --- What the hub asks (preload.cjs) -------------------------------------------------------

/** `ipcMain.handle`, for the hub's page only (a file of the app, never the editor's). */
function handle(channel, fn) {
  ipcMain.handle(channel, (e, ...args) => {
    if (!e.senderFrame?.url.startsWith('file:')) throw new Error(`${channel} is the hub's.`)
    return fn(e, ...args)
  })
}

handle('hub:state', async () => ({ version: VERSION, folder: GAMES, home: app.getPath('home'), games: await games() }))
handle('hub:open', (_e, dir) => openGame(String(dir)))
handle('hub:choose', () => chooseGame())
handle('hub:reveal', (_e, dir) => shell.openPath(String(dir)))
/** A folder to make a new game in, chosen in the system's dialog; null if none was. */
handle('hub:pick-folder', async () => {
  if (!win) return null
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Where to make the game',
    buttonLabel: 'Choose',
    defaultPath: GAMES,
    properties: ['openDirectory', 'createDirectory'],
  })
  return canceled ? null : filePaths[0] ?? null
})
/**
 * Makes <parent>/<name> (~/Documents/Lucarne Games without a parent) and opens it; the error
 * to show, if the name is wrong. A game made elsewhere is remembered as one opened from there.
 */
handle('hub:create', async (_e, name, parent) => {
  name = String(name).trim()
  const dir = parent ? String(parent) : GAMES
  const error = nameError(name, 'game', 'my-game', (n) => fs.existsSync(path.join(dir, n)))
  if (error) return error
  await openGame(path.join(dir, name))
  return null
})
/** The newer release, if there is one: { version }. Never from this checkout. */
handle('hub:update-check', async () => {
  if (!app.isPackaged) return null
  const release = await latestRelease().catch(() => null)
  return release && newer(release.version, VERSION) ? { version: release.version } : null
})
/** Downloads the new app and restarts into it; the error to show, if it could not. */
handle('hub:update', async (e) => {
  try {
    await installUpdate((done) => e.sender.send('hub:progress', done))
    return null
  } catch (err) {
    return String(err?.message ?? err)
  }
})

/** Whether version `a` comes after `b` (both x.y.z). */
function newer(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0)
  return false
}
