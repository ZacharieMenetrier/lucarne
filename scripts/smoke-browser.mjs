// Build and step a game from an external folder, then host and join it through local WebRTC.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { start } from '../server/start.mjs'

const gameDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lucarne-browser-'))
let server
let hostBrowser
let guestBrowser
let host
let guest

// Separate processes keep both pages active. Loopback peers can connect without other networks.
const launch = {
  args: ['--allow-loopback-in-peer-connection', '--disable-features=WebRtcHideLocalIpsWithMdns'],
}

try {
  await fs.cp(new URL('../tests/example-game/', import.meta.url), gameDir, { recursive: true })
  server = await start({ gameDir, port: 0, localMeet: true, cacheDir: path.join(gameDir, '.vite'), pluginsDir: path.join(gameDir, '.plugins') })
  const { port } = server.httpServer.address()
  const url = `http://localhost:${port}/?play&seed=42`

  hostBrowser = await chromium.launch(launch)
  host = await hostBrowser.newPage()
  await host.goto(url)
  await host.waitForFunction(() => window.lucarne?.services().menus)
  const check = await host.evaluate(async () => {
    const before = await window.lucarne.step(1)
    const after = await window.lucarne.step(3)
    return { seed: window.lucarne.seed(), ticks: after.ticks - before.ticks, errors: window.lucarne.typeErrors() }
  })
  assert.deepEqual(check, { seed: 42, ticks: 3, errors: [] })
  console.log('The checkout built the game, type-checked it, and stepped seed 42 in Chromium.')

  // Change the game after the first Play. Each browser's save selects what this service does.
  await fs.writeFile(path.join(gameDir, 'services/online.ts'), `import { Service, net, saves } from 'lucarne'

export default class Online extends Service {
  create() { this.start(this.connect()) }

  *connect() {
    const room = saves.read('smoke-room')
    if (room === 'host') yield* net.host()
    else if (typeof room === 'string') yield* net.join(room)
  }
}
`)

  await host.evaluate(async () => {
    await window.lucarne.saves.set('smoke-room', 'host')
    await window.lucarne.play({ seed: 42 })
  })
  const code = await (await host.waitForFunction(() => window.lucarne.online().code)).jsonValue()

  guestBrowser = await chromium.launch(launch)
  guest = await guestBrowser.newPage()
  await guest.goto(url)
  await guest.waitForFunction(() => window.lucarne?.services().online)
  await guest.evaluate(async (room) => {
    await window.lucarne.saves.set('smoke-room', room)
    await window.lucarne.play({ seed: 42 })
  }, code)
  await Promise.all([
    host.waitForFunction(() => window.lucarne.online().guests === 1 && window.lucarne.players().length === 2),
    guest.waitForFunction(() => window.lucarne.online().role === 'guest'),
  ])
  console.log('A second Chromium process joined the host through the local meeting point.')
} catch (error) {
  for (const [label, page] of [['Host', host], ['Guest', guest]]) {
    if (!page) continue
    const message = await page.locator('.play-message').textContent({ timeout: 1000 }).catch(() => '')
    if (message) console.error(`${label}: ${message}`)
  }
  throw error
} finally {
  await Promise.allSettled([hostBrowser?.close(), guestBrowser?.close()])
  await server?.close()
  await fs.rm(gameDir, { recursive: true, force: true })
}
