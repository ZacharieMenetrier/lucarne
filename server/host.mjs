// lucarne host: a server with nobody at it. The game runs on this computer with no player of
// its own and no window, open to players from its first update: it prints the code they join
// with, and runs until it is stopped (Ctrl+C).
//
// The game runs in a browser without a window (Chrome, Edge or Chromium, whichever this
// computer has), on the page the editor plays games on: the same engine, the same code and
// the same connections as on a player's machine, so what the server decides is what a player's
// machine guesses, and there is no second engine to keep in step (decisions/online.md). The
// browser keeps its own folder (~/.lucarne/host/<game>), where the game's saves stay from one
// run to the next.
//
// A server has one code for good: players' games join it by themselves, with no code to type
// (`net.join('…')` in the game's code, or `net.servers()`). The code comes from a key made
// the first time and kept in the server's folder (`key`): the meeting point gives that room to
// whoever has the key, and to nobody else (meet.mjs). The page asks this command for it
// (GET /__lucarne/hosting). Deleting the file gives the server a new code.
//
// The page tells this command what happens (POST /__lucarne/hosting): the code, how many
// play, an error that stopped the game, and every few seconds that it is still running.
//
// A server stays up. Once the game has opened its room, whatever stops it (an error in the
// game's code, the browser ending, a page that no longer answers) is said, and the game starts
// again by itself, in the same room: at once the first time, then after longer waits while it
// keeps stopping, so a game that cannot run does not spin. Before its first room, a mistake
// ends the command instead: there is someone at the terminal to read it.

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { start } from './start.mjs'

/** How long the game has to start and open its room. */
const START_MS = 120000
/** The page says it runs every few seconds (ALIVE_TICKS in the editor's play.ts): silent this long, it is stuck. */
const STUCK_MS = 30000
/** The wait before the game starts again: doubled each time it stops soon after, up to the longest. */
const AGAIN_MS = 1000
const LONGEST_AGAIN_MS = 60000
/** A game that ran this long was running well: the next wait is the first one again. */
const WELL_MS = 60000

/** Where the browsers that can run a game without a window are, on each system. */
function browsers() {
  if (process.platform === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)
    return roots.flatMap((r) => [path.join(r, 'Google/Chrome/Application/chrome.exe'), path.join(r, 'Microsoft/Edge/Application/msedge.exe'), path.join(r, 'Chromium/Application/chrome.exe')])
  }
  if (process.platform === 'darwin') {
    return ['Google Chrome', 'Microsoft Edge', 'Chromium'].map((name) => `/Applications/${name}.app/Contents/MacOS/${name}`)
  }
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']
  return (process.env.PATH ?? '').split(path.delimiter).flatMap((dir) => names.map((name) => path.join(dir, name)))
}

/** The server's key (see the top of this file): read from its folder, or made and kept there. */
async function keyOf(profile) {
  const file = path.join(profile, 'key')
  const kept = (await fs.readFile(file, 'utf8').catch(() => '')).trim()
  if (/^[0-9a-f]{32}$/.test(kept)) return kept
  const key = randomBytes(16).toString('hex')
  await fs.writeFile(file, `${key}\n`, { mode: 0o600 })
  return key
}

/** The routes the page reports to (each report is given to `told`), and reads its key from. */
function hostingRoutes(told, key) {
  return {
    name: 'lucarne-hosting',
    configureServer(server) {
      server.middlewares.use('/__lucarne/hosting', (req, res) => {
        let text = ''
        req.on('data', (chunk) => {
          if (text.length < 65536) text += chunk
        })
        req.on('end', () => {
          if (req.method === 'GET') {
            // The key is the server's alone: only its own page reads it, never another site's.
            const site = req.headers['sec-fetch-site']
            if (site !== undefined && site !== 'same-origin') {
              res.statusCode = 403
              return res.end()
            }
            res.setHeader('Content-Type', 'application/json')
            return res.end(JSON.stringify({ key }))
          }
          try {
            if (req.method === 'POST') told(JSON.parse(text))
          } catch {
            // Not a report.
          }
          res.statusCode = 204
          res.end()
        })
      })
    },
  }
}

/**
 * Runs the game of `gameDir` as a server with nobody at it. `say` gets each line for the
 * person. Resolves with `{ code, url, close }` once the game is open to players (`code` is what
 * they join with, the same at every run), and rejects when it cannot start: no
 * browser, a mistake in the game, the meeting point out of reach. From then on it runs until
 * `close()`, starting the game again whenever it stops.
 * @param {{ gameDir: string, localMeet?: boolean, profile?: string, say?: (line: string) => void }} options
 *   `localMeet`: players meet on this computer (see meet.mjs), by playing the game at the `url`
 *   it resolves with. `profile`: the browser's folder, for the tests.
 */
export async function host({ gameDir, localMeet = false, profile, say = () => {} }) {
  const exe = browsers().find((file) => existsSync(file))
  if (!exe) throw new Error('lucarne host runs the game in Chrome, Edge or Chromium, without a window, and found none of them on this computer. Install one, then run it again.')
  profile ??= path.join(os.homedir(), '.lucarne', 'host', path.basename(path.resolve(gameDir)))
  await fs.mkdir(profile, { recursive: true })
  const key = await keyOf(profile)

  let opened
  let failed
  const open = new Promise((resolve, reject) => {
    opened = resolve
    failed = reject
  })
  /** The first code, once the game opened its room: from then on the server stays up. */
  let first = null
  let code = null
  let closed = false
  /** The browser running the game now, when it started, and when its page last said anything. */
  let child = null
  let startedAt = 0
  let heardAt = 0
  let wait = AGAIN_MS
  let again = null
  /** What the browser last said, for when it fails: nobody sees it otherwise. */
  let last = ''

  /** The game stopped (`why`): before its first room that ends the command, after it the game starts again. */
  const stop = (why) => {
    if (closed) return
    if (first === null) return failed(new Error(why))
    if (again) return
    if (Date.now() - startedAt > WELL_MS) wait = AGAIN_MS
    say(`  The game stopped: ${why}`)
    say(`  Starting it again${wait > AGAIN_MS ? ` in ${Math.round(wait / 1000)} seconds` : ''}.`)
    const gone = child
    child = null
    gone?.kill()
    code = null
    again = setTimeout(() => {
      again = null
      run()
    }, wait)
    wait = Math.min(wait * 2, LONGEST_AGAIN_MS)
  }

  const told = (report) => {
    heardAt = Date.now()
    if (typeof report.error === 'string') stop(report.error)
    else if (typeof report.failed === 'string') say(`  The room could not be opened (${report.failed}): trying again.`)
    else if (typeof report.code === 'string' && report.code !== code) {
      code = report.code
      say(first === null ? `  Players join with the code ${code}` : `  Open again, under the code ${code}`)
      first ??= code
      opened(code)
    } else if (Number.isInteger(report.players)) say(`  ${report.players} playing`)
    else if (typeof report.said === 'string') say(`  ${report.said}`)
  }

  const server = await start({ gameDir, port: 0, localMeet, hosting: hostingRoutes(told, key), cacheDir: path.join(profile, 'vite') })
  const { port } = server.httpServer.address()

  function run() {
    if (closed) return
    startedAt = heardAt = Date.now()
    // No window, and never slowed down for having none; the profile is this game's own.
    const mine = (child = spawn(exe, [
      '--headless=new',
      `--user-data-dir=${path.join(profile, 'browser')}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      // On one computer (a player's own machine next to it, or the tests'), the two find each other directly.
      '--allow-loopback-in-peer-connection',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
      `http://localhost:${port}/?play&host`,
    ], { stdio: ['ignore', 'ignore', 'pipe'] }))
    mine.stderr.on('data', (chunk) => (last = (last + chunk).slice(-2000)))
    mine.on('error', (err) => child === mine && stop(`The browser could not be started (${exe}): ${err.message}`))
    mine.on('exit', () => child === mine && stop(first === null ? `The browser stopped before the game started (${exe}).` : 'The browser running the game ended.'))
  }
  run()

  // A page that says nothing any more is stuck (the browser hangs, the computer slept): started again.
  const watch = setInterval(() => {
    if (first !== null && child && Date.now() - heardAt > STUCK_MS) stop('The game no longer answers.')
  }, 5000)
  const close = async () => {
    if (closed) return
    closed = true
    clearInterval(watch)
    clearTimeout(again)
    child?.kill()
    await server.close()
  }
  // However this command ends, the browser ends with it.
  process.once('exit', () => child?.kill())
  // A game is built and started in seconds: past this, something is stuck, and waiting says nothing.
  const late = setTimeout(() => failed(new Error(`The game did not start within two minutes.${last ? `\nThe browser said:\n${last}` : ''}`)), START_MS)
  try {
    await open
  } catch (err) {
    clearTimeout(late)
    await close()
    throw err
  }
  clearTimeout(late)
  return { code: first, url: `http://localhost:${port}`, close }
}
