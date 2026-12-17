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

/**
 * Relays the language server for each Code page connected to Vite's websocket `server.ws`.
 * @param {import('vite').ViteDevServer} server
 * @param {string} gameDir
 */
export function lspBridge(server, gameDir, logger = server.config.logger) {
  /** The language server of each page's websocket client. */
  const servers = new Map()

  const stop = (client) => {
    const s = servers.get(client)
    if (!s) return
    servers.delete(client)
    s.stopping = true
    s.proc.kill()
  }

  const start = (client) => {
    stop(client)
    const proc = spawn(tscPath(), ['--lsp', '--stdio'], { cwd: gameDir, stdio: ['pipe', 'pipe', 'pipe'] })
    const s = { proc, stopping: false }
    servers.set(client, s)
    const read = framer((message) => client.send(EVENT, { type: 'message', message }))
    proc.stdout.on('data', read)
    proc.stderr.on('data', (d) => logger.info(`[lucarne] language server: ${String(d).trim()}`))
    // A message sent as it dies has nowhere to go: `exit` below starts it again, and the editor
    // must not go down with it.
    proc.stdin.on('error', () => {})
    proc.on('exit', () => {
      if (s.stopping || servers.get(client) !== s) return
      // It died with the page still there: the page starts it again (and initializes it).
      servers.delete(client)
      client.send(EVENT, { type: 'restart' })
    })
  }

  server.ws.on(EVENT, (data, client) => {
    if (data?.type === 'open') start(client)
    else if (data?.type === 'close') stop(client)
    else if (data?.type === 'message' && typeof data.message === 'string') {
      const s = servers.get(client)
      if (!s) return
      const body = Buffer.from(data.message, 'utf8')
      s.proc.stdin.write(`Content-Length: ${body.length}\r\n\r\n`)
      s.proc.stdin.write(body)
    }
  })
  server.ws.on('vite:client:disconnect', (_data, client) => stop(client))
  server.httpServer?.on('close', () => {
    for (const client of [...servers.keys()]) stop(client)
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
