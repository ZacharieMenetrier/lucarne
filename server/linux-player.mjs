// The Linux player: an Electron window playing the game's web build. linux.mjs packs it, with
// packed.mjs next to it, in every game's Linux program; the script that starts the program gives
// that program's path in LUCARNE_GAME, and the game is read after its end.
//
// The page is served from memory at https://lucarne.game, as the Windows player does: a real
// https origin, so saves and online play work as in a browser. Its browser data (the saves) is
// kept per game in ~/.local/share/<id>. Nothing of the computer is given to the page.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, Menu, nativeImage, net, protocol, screen } from 'electron'
import { END_SIZE, gameIn, gameStart } from './packed.mjs'

const HOST = 'lucarne.game'
/** The most of the screen the window takes at first: the rest shows it is a window. */
const ROOM = 0.85
/** The game's icon among its files (linux.mjs). */
const ICON = 'icon.png'

const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json',
  png: 'image/png', svg: 'image/svg+xml', wav: 'audio/wav', wasm: 'application/wasm', txt: 'text/plain; charset=utf-8', glsl: 'text/plain; charset=utf-8',
}

/** The game after the end of the program: only that part of the file is read. */
function readGame(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const { size } = fs.fstatSync(fd)
    const end = Buffer.alloc(END_SIZE)
    fs.readSync(fd, end, 0, END_SIZE, Math.max(0, size - END_SIZE))
    const start = gameStart(end)
    if (start === null) throw new Error(`${file} holds no game: it may not have been copied whole.`)
    const rest = Buffer.alloc(size - start)
    for (let at = 0; at < rest.length;) {
      const read = fs.readSync(fd, rest, at, rest.length - at, start + at)
      if (!read) throw new Error(`${file} could not be read whole.`)
      at += read
    }
    return gameIn(rest, start)
  } finally {
    fs.closeSync(fd)
  }
}

const game = readGame(process.env.LUCARNE_GAME ?? '')

app.setName(game.name)
app.setPath('userData', path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), game.id))
Menu.setApplicationMenu(null)

/** @type {BrowserWindow | null} */
let win = null

// One window a game: two would write the same saves. Opening it again shows the one there is.
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  app.whenReady().then(play)
}

function serve(request) {
  const url = new URL(request.url)
  // Online play's meeting point, and anything else a game's page asks the internet for.
  if (url.hostname !== HOST) return net.fetch(request, { bypassCustomProtocolHandlers: true })
  const file = decodeURIComponent(url.pathname.slice(1))
  const data = game.files.get(file)
  if (!data) return new Response(null, { status: 404 })
  return new Response(data, { headers: { 'Content-Type': TYPES[file.split('.').pop()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' } })
}

function play() {
  protocol.handle('https', serve)
  // The window: the game at the largest whole number of pixels per game pixel that leaves room
  // around it. Steam's full screen interface (a Steam Deck) has no windows: the game fills it.
  const { size, scaleFactor } = screen.getPrimaryDisplay()
  const fits = Math.min((size.width * scaleFactor * ROOM) / game.width, (size.height * scaleFactor * ROOM) / game.height)
  const scale = Math.max(1, Math.floor(fits)) / scaleFactor
  win = new BrowserWindow({
    title: game.name,
    icon: nativeImage.createFromBuffer(game.files.get(ICON)),
    width: Math.round(game.width * scale),
    height: Math.round(game.height * scale),
    useContentSize: true,
    center: true,
    fullscreen: process.env.SteamGamepadUI === '1' || process.env.XDG_CURRENT_DESKTOP === 'gamescope',
    backgroundColor: '#000000',
    webPreferences: { autoplayPolicy: 'no-user-gesture-required', devTools: false, spellcheck: false },
  })
  // Full screen: F11 or Alt+Enter as in a browser; the game's own button is the page's.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat || !(input.key === 'F11' || (input.key === 'Enter' && input.alt))) return
    event.preventDefault()
    win.setFullScreen(!win.isFullScreen())
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.loadURL(`https://${HOST}/index.html`)
}
