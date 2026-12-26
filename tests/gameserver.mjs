// The editor's file server (server/fs-plugin.mjs) of a game folder, over real HTTP, on a port of
// its own: requests, bodies and headers travel as a browser's do. Stopped after the test.

import http from 'node:http'
import { afterEach } from 'vitest'
import { lucarneFs } from '../server/fs-plugin.mjs'
import { newFolder } from './folders.mjs'

const running = []
// Registered after the one of folders.mjs, so run before it: the server stops, then its folder goes.
afterEach(() => Promise.all(running.splice(0).map((close) => close())))

/**
 * Serves a game folder with these files. `dir`: the folder. `url`: where its routes are.
 * `request`: asks a route, with any headers, even those a browser sets itself. `sent`: what it sent
 * over Vite's websocket. `errors`: what it wrote in the terminal as errors.
 */
export async function serveGame(files = {}) {
  const dir = newFolder(files)
  const sent = []
  const errors = []
  let routes
  let unwatch = () => {}
  lucarneFs(dir).configureServer({
    config: { logger: { info() {}, error: (message) => errors.push(message) } },
    httpServer: { on: (_, f) => (unwatch = f) },
    middlewares: { use: (_, f) => (routes = f) },
    ws: { send: (event, data) => sent.push({ event, ...data }), on() {} },
  })
  const server = http.createServer((req, res) => {
    req.url = req.url.replace(/^\/__lucarne/, '')
    routes(req, res)
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  running.push(() => {
    unwatch()
    server.closeAllConnections()
    return new Promise((done) => server.close(done))
  })

  const { port } = server.address()
  const request = (method, path, headers = {}, body = '') =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method, path: `/__lucarne${path}`, headers: { 'content-length': Buffer.byteLength(body), ...headers } }, async (res) => {
        const bytes = Buffer.concat(await Array.fromAsync(res))
        resolve({ status: res.statusCode, headers: res.headers, bytes, body: String(bytes) })
      })
      req.on('error', reject)
      req.end(body)
    })
  return { dir, url: `http://127.0.0.1:${port}/__lucarne`, request, sent, errors }
}
