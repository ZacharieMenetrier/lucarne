// The Code page's language server (see editor/src/code/codepage.ts): TypeScript 7's own, `tsc --lsp
// --stdio`, run in the game folder, so that what the page underlines and what blocks Play are
// the same compiler's answers.
//
// It is relayed over Vite's websocket, next to the change feed (`lucarne:change`): the page
// sends `lucarne:lsp` events and gets them back, each holding one JSON-RPC message. A server
// starts when a page connects (`{ type: 'open' }`), stops when it says so or goes away, and
// starts again if it dies while the page is still there (the page initializes it again).

import { spawn } from 'node:child_process'
import { tscPath } from './gametypes.mjs'

const EVENT = 'lucarne:lsp'
const MAX_RESTARTS = 2
const STABLE_MS = 10_000

/**
 * Relays the language server for each Code page connected to Vite's websocket `server.ws`.
 * @param {import('vite').ViteDevServer} server
 * @param {string} gameDir
 */
export function lspBridge(server, gameDir, logger = server.config.logger) {
  /** Each client's process and the number of consecutive quick restarts. */
  const servers = new Map()

  const stop = (client) => {
    const s = servers.get(client)
    if (!s) return
    servers.delete(client)
    s.proc?.kill()
  }

  const start = (client) => {
    const previous = servers.get(client)
    const s = { proc: null, restarts: previous?.proc ? 0 : previous?.restarts ?? 0 }
    servers.set(client, s)
    previous?.proc?.kill()
    const started = performance.now()

    const failed = (reason, kill = false) => {
      if (servers.get(client) !== s) return
      const restarts = performance.now() - started >= STABLE_MS ? 0 : s.restarts
      const retry = restarts < MAX_RESTARTS
      if (retry) servers.set(client, { proc: null, restarts: restarts + 1 })
      else servers.delete(client)
      if (kill) s.proc?.kill()
      logger.warn(`[lucarne] language server ${reason}${retry ? '' : '. Restart limit reached.'}`)
      client.send(EVENT, { type: retry ? 'restart' : 'unavailable' })
    }

    let proc
    try {
      proc = spawn(tscPath(), ['--lsp', '--stdio'], { cwd: gameDir, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      failed(`could not start: ${error.message}`)
      return
    }
    s.proc = proc
    proc.on('error', (error) => failed(`process error: ${error.message}`, true))
    proc.on('exit', (code, signal) => failed(`exited (${signal ?? `code ${code}`})`))
    // The child can close its end of a pipe before Node reports the exit.
    for (const [name, stream] of [['stdin', proc.stdin], ['stdout', proc.stdout], ['stderr', proc.stderr]]) {
      stream?.on('error', (error) => failed(`${name} failed: ${error.message}`, true))
    }
    const read = framer((message) => {
      if (servers.get(client) === s) client.send(EVENT, { type: 'message', message })
    })
    proc.stdout?.on('data', read)
    proc.stderr?.on('data', (d) => logger.info(`[lucarne] language server: ${String(d).trim()}`))
  }

  server.ws.on(EVENT, (data, client) => {
    if (data?.type === 'open') start(client)
    else if (data?.type === 'close') stop(client)
    else if (data?.type === 'message' && typeof data.message === 'string') {
      const stdin = servers.get(client)?.proc?.stdin
      if (!stdin?.writable) return
      const body = Buffer.from(data.message, 'utf8')
      const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`)
      stdin.write(Buffer.concat([header, body]))
    }
  })
  server.ws.on('vite:client:disconnect', (_data, client) => stop(client))
  server.httpServer?.on('close', () => {
    for (const client of servers.keys()) stop(client)
  })
}

/**
 * Splits a stream of LSP messages (`Content-Length: n` headers, then n bytes of JSON) into the
 * messages, each given to `out` as text.
 */
export function framer(out) {
  let buffer = Buffer.alloc(0)
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      const end = buffer.indexOf('\r\n\r\n')
      if (end < 0) return
      const header = buffer.subarray(0, end).toString('ascii')
      const m = /Content-Length:\s*(\d+)/i.exec(header)
      if (!m) {
        // Not a header: dropped up to where one could start again.
        buffer = buffer.subarray(end + 4)
        continue
      }
      const length = Number(m[1])
      if (buffer.length < end + 4 + length) return
      out(buffer.subarray(end + 4, end + 4 + length).toString('utf8'))
      buffer = buffer.subarray(end + 4 + length)
    }
  }
}
