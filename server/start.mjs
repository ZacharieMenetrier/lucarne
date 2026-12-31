// Starts the editor on a game folder: what `lucarne dev` (bin/lucarne.mjs) and the app
// (app/main.mjs) both do, so that they are one engine.
//
// It writes the engine's files into the game folder (gametypes.mjs), then serves the editor
// with Vite and the game folder through fs-plugin.mjs, on this computer only. The port never
// drifts to another one: saves, and an installed web app, are tied to the exact origin.

import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { lucarneFs } from './fs-plugin.mjs'
import { writeGameGuide, writeGameTypes } from './gametypes.mjs'
import { lucarneMeet } from './meet.mjs'
import { PLUGINS_DIR, lucarnePlugins } from './plugins.mjs'
import { lucarneStore } from './store.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const engineRoot = path.resolve(here, '..')
const editorRoot = path.join(engineRoot, 'editor')

/**
 * Serves the editor on `gameDir` (made if missing) at `http://localhost:<port>`, and resolves
 * with Vite's server (`close()` stops it). Fails with a message for a person when the folder
 * is inside the engine or the port is taken.
 * @param {{ gameDir: string, port: number, localMeet?: boolean, localStore?: string, cacheDir?: string, pluginsDir?: string, hosting?: object }} options
 *   `localMeet`: a meeting point on this computer (see meet.mjs). `localStore`: the folder of a
 *   store on this computer, or the address of one built (see store.mjs). `cacheDir`: where Vite keeps what it prepares,
 *   when the engine's own folder is not writable (the app's). `pluginsDir`: the person's own, except in tests (see plugins.mjs).
 *   `hosting`: the routes of a server with nobody at it (see host.mjs).
 */
export async function start({ gameDir, port, localMeet = false, localStore, cacheDir, pluginsDir = PLUGINS_DIR, hosting }) {
  gameDir = path.resolve(gameDir)
  if (gameDir === engineRoot || gameDir.startsWith(engineRoot + path.sep)) {
    throw new Error('The game folder must be outside the Lucarne repo, e.g. `npm run dev -- ../my-game`.')
  }
  await fs.mkdir(gameDir, { recursive: true })
  // The generated types and guide match this engine. The first guide also seeds the game's notes.
  await writeGameTypes(gameDir)
  await writeGameGuide(gameDir)

  const server = await createServer({
    configFile: false,
    root: editorRoot,
    ...(cacheDir ? { cacheDir } : {}),
    // The files' routes last: they answer everything under /__lucarne that the others did not.
    plugins: [...(hosting ? [hosting] : []), ...(localMeet ? [lucarneMeet()] : []), ...(localStore ? [lucarneStore(localStore)] : []), lucarnePlugins(pluginsDir, path.basename(gameDir)), lucarneFs(gameDir)],
    // Only this computer reaches it: the server reads and writes the game folder; an editor
    // elsewhere has its own storage, synced through GitHub.
    server: { port, host: 'localhost', strictPort: true },
  })
  try {
    await server.listen()
  } catch (err) {
    await server.close()
    if (err.code !== 'EADDRINUSE' && !/already in use/.test(err.message)) throw err
    throw new Error(`Port ${port} is already in use (another Lucarne editor?). Stop it first.`)
  }
  return server
}
