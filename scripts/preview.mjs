// Local previews for engine work. Each command owns its server and any fixture it creates.
import { rmSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { preview } from 'vite'
import { start } from '../server/start.mjs'

const root = path.resolve(import.meta.dirname, '..')
const [name, arg, ...extra] = process.argv.slice(2)
let server

try {
  if (name === 'test-editor' && !extra.length && (!arg || arg === '--local-meet')) {
    const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'lucarne-test-editor-'))
    // Vite can exit the process after handling SIGTERM itself.
    process.once('exit', () => rmSync(fixture, { recursive: true, force: true, maxRetries: 3 }))
    await fs.cp(path.join(root, 'tests/example-game'), fixture, { recursive: true })
    server = await start({ gameDir: fixture, port: 5174, localMeet: arg === '--local-meet', cacheDir: path.join(fixture, '.vite'), pluginsDir: path.join(fixture, '.plugins') })
    console.log(`Lucarne test game: ${fixture}`)
  } else if ((name === 'web-build' && !extra.length) || (name === 'site' && !arg)) {
    const site = name === 'site'
    const outDir = site ? path.join(root, 'dist') : path.resolve(arg ?? path.join(os.tmpdir(), 'lucarne-test-build'))
    await fs.access(path.join(outDir, 'index.html')).catch(() => {
      throw new Error(site ? 'Run npm run build before previewing the site.' : `Extract the web build into ${outDir}, or pass the extracted folder as an argument.`)
    })
    server = await preview({
      configFile: false,
      root,
      build: { outDir },
      preview: { host: 'localhost', port: site ? 5176 : 5175, strictPort: true },
    })
  } else {
    throw new Error('Usage: npm run preview:test-editor [-- --local-meet], npm run preview:web-build [-- folder], or npm run preview:site')
  }
  server.printUrls()
  await new Promise((resolve) => {
    const stop = () => {
      process.removeListener('SIGINT', stop)
      process.removeListener('SIGTERM', stop)
      resolve()
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  await server?.close()
}
