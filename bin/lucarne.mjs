#!/usr/bin/env node
// lucarne dev [folder] [--port 5173] [--local-meet] [--local-store <folder or address>]
// lucarne store [folder]
// lucarne host [folder] [--local-meet]
//
// Opens the editor on the game folder (the current folder by default), on this computer
// only (server/start.mjs). --port is for a second editor next to the one on 5173 (testing the
// editor itself). --local-meet serves a meeting point on this computer, and online play meets
// there instead of the one online: for working on the meeting point itself (server/meet.mjs),
// or offline. --local-store shows the store in a folder of this computer, for trying an item
// before it is sent, or one built by `lucarne store` and served at an address, for trying it
// before it is online (server/store.mjs).
//
// `lucarne host` runs the game of a folder as a server with nobody at it, and prints the code
// players join with (server/host.mjs): a game open day and night, where every player joins.
//
// `lucarne store` checks every item of a store's folder and writes it as plain files into its
// dist/, what is put online (decisions/store.md). A mistake in any item stops it.

import path from 'node:path'
import { start } from '../server/start.mjs'
import { BUILD_DIR, buildStore } from '../server/store.mjs'
import { host } from '../server/host.mjs'

const args = process.argv.slice(2)
const command = args[0] && !args[0].startsWith('-') ? args.shift() : 'dev'

const USAGE = 'Usage: lucarne dev [game-folder] [--port 5173] [--local-meet] [--local-store <folder or address>]\n       lucarne store [store-folder]\n       lucarne host [game-folder] [--local-meet]'
if (!['dev', 'store', 'host'].includes(command) || args.includes('--help') || args.includes('-h')) {
  console.log(USAGE)
  process.exit(command === 'dev' || command === 'store' || command === 'host' || command === 'help' ? 0 : 1)
}

if (command === 'store') {
  if (args.length > 1 || args[0]?.startsWith('-')) {
    console.error(USAGE)
    process.exit(1)
  }
  const root = path.resolve(args[0] ?? '.')
  try {
    const items = await buildStore(root)
    console.log(`  Store: ${items.length} items, written into ${path.join(root, BUILD_DIR)}.`)
  } catch (err) {
    console.error(`The store was not written:\n${err.message}`)
    process.exit(1)
  }
  process.exit(0)
}

if (command === 'host') {
  const folders = args.filter((a) => !a.startsWith('-'))
  if (folders.length > 1 || args.some((a) => a.startsWith('-') && a !== '--local-meet')) {
    console.error(USAGE)
    process.exit(1)
  }
  const gameDir = path.resolve(folders[0] ?? '.')
  console.log(`\n  Lucarne — a server for the game in ${gameDir}`)
  try {
    const server = await host({
      gameDir,
      localMeet: args.includes('--local-meet'),
      say: (line) => console.log(line),
    })
    if (args.includes('--local-meet')) console.log(`  Players meet on this computer (--local-meet): they play at ${server.url}/?play`)
    console.log('  It runs until you stop it (Ctrl+C).')
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void server.close().then(() => process.exit(0)))
  } catch (err) {
    console.error(`\nThe server could not start:\n${err.message}`)
    process.exit(1)
  }
} else {
  let dir = '.'
  let port = 5173
  let localMeet = false
  let localStore
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--port') {
      port = Number(args[++i])
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        console.error(`--port takes a port number, e.g. --port 5174.\n${USAGE}`)
        process.exit(1)
      }
    } else if (a === '--local-meet') localMeet = true
    else if (a === '--local-store') {
      localStore = args[++i]
      if (!localStore || localStore.startsWith('-')) {
        console.error(`--local-store takes the store's folder or address, e.g. --local-store ../my-store.\n${USAGE}`)
        process.exit(1)
      }
    }
    else if (a.startsWith('-')) {
      console.error(`Unknown option: ${a}\n${USAGE}`)
      process.exit(1)
    } else dir = a
  }

  const gameDir = path.resolve(dir)
  let server
  try {
    server = await start({ gameDir, port, localMeet, localStore })
  } catch (err) {
    console.error(port === 5173 ? err.message.replace('Stop it first.', 'Stop it or pass --port.') : err.message)
    process.exit(1)
  }
  console.log(`\n  Lucarne — game folder: ${gameDir}`)
  if (localMeet) console.log('  Online play meets on this computer (--local-meet).')
  if (localStore) console.log(`  Store: ${/^https?:\/\//.test(localStore) ? localStore : path.resolve(localStore)} (--local-store).`)
  server.printUrls()
}
