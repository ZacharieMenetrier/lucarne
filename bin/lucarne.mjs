#!/usr/bin/env node
// lucarne dev [folder] [--port 5173] [--local-meet]
//
// Opens the editor on the game folder (the current folder by default), on this computer
// only. --port is for a second editor next to the one on 5173 (testing the editor itself).
// --local-meet serves a meeting point on this computer, and online play meets there instead
// of the one online: for working on the meeting point itself (server/meet.mjs), or offline.

import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { lucarneFs } from '../server/fs-plugin.mjs'
import { lucarneMeet } from '../server/meet.mjs'
import { writeGameGuide, writeGameTypes } from '../server/gametypes.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const editorRoot = path.resolve(here, '../editor')

const args = process.argv.slice(2)
const command = args[0] && !args[0].startsWith('-') ? args.shift() : 'dev'

const USAGE = 'Usage: lucarne dev [game-folder] [--port 5173] [--local-meet]'
if (command !== 'dev' || args.includes('--help') || args.includes('-h')) {
  console.log(USAGE)
  process.exit(command === 'dev' || command === 'help' ? 0 : 1)
}

let dir = '.'
let port = 5173
let localMeet = false
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--port') {
    port = Number(args[++i])
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      console.error(`--port takes a port number, e.g. --port 5174.\n${USAGE}`)
      process.exit(1)
    }
  } else if (a === '--local-meet') localMeet = true
  else if (a.startsWith('-')) {
    console.error(`Unknown option: ${a}\n${USAGE}`)
    process.exit(1)
  } else dir = a
}

const gameDir = path.resolve(dir)
const engineRoot = path.resolve(here, '..')
if (gameDir === engineRoot || gameDir.startsWith(engineRoot + path.sep)) {
  console.error('The game folder must be outside the Lucarne repo, e.g. `npm run dev -- ../my-game`.')
  process.exit(1)
}
await fs.mkdir(gameDir, { recursive: true })
// tsconfig.json, lucarne/ and the guide's index, written again at each start: they always match
// this engine (see server/gametypes.mjs).
await writeGameTypes(gameDir)
await writeGameGuide(gameDir)

const server = await createServer({
  configFile: false,
  root: editorRoot,
  // A local meeting point first: its routes are under /__lucarne too.
  plugins: [...(localMeet ? [lucarneMeet()] : []), lucarneFs(gameDir)],
  // The installed web app is tied to this exact origin, so never drift to another port.
  // Only this computer reaches it: the server reads and writes the game folder; an editor
  // elsewhere has its own storage, synced through GitHub.
  server: { port, host: 'localhost', strictPort: true },
})
try {
  await server.listen()
} catch (err) {
  if (err.code !== 'EADDRINUSE' && !/already in use/.test(err.message)) throw err
  console.error(`Port ${port} is already in use (another \`lucarne dev\`?). Stop it or pass --port.`)
  process.exit(1)
}
console.log(`\n  Lucarne — game folder: ${gameDir}`)
if (localMeet) console.log('  Online play meets on this computer (--local-meet).')
server.printUrls()
