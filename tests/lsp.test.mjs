import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tscPath } from '../server/gametypes.mjs'
import { framer, lspBridge } from '../server/lsp.mjs'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
vi.mock('../server/gametypes.mjs', () => ({ tscPath: vi.fn() }))

const EVENT = 'lucarne:lsp'

function bridge() {
  const ws = new EventEmitter()
  const httpServer = new EventEmitter()
  const logger = { info: vi.fn(), warn: vi.fn() }
  const client = { send: vi.fn() }
  lspBridge({ ws, httpServer, config: { logger } }, process.cwd())
  const send = (type, message) => ws.emit(EVENT, { type, message }, client)
  return { ws, httpServer, client, logger, send }
}

function child() {
  return Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), { writable: true, write: vi.fn() }),
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  })
}

beforeEach(() => {
  spawn.mockReset().mockImplementation(child)
  tscPath.mockReset().mockReturnValue('tsc')
})

describe('the TypeScript language server bridge', () => {
  it('recovers once from EPIPE before exit, dropping messages for the dead child', () => {
    const { client, send, logger } = bridge()
    send('open')
    const proc = spawn.mock.results[0].value
    const body = '{"text":"å"}'
    send('message', body)
    expect(proc.stdin.write).toHaveBeenCalledWith(Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`))

    proc.stdin.emit('error', new Error('write EPIPE'))
    send('message', body)
    proc.stdout.emit('data', Buffer.from('Content-Length: 2\r\n\r\n{}'))
    proc.emit('exit', 2, null)
    expect(proc.stdin.write).toHaveBeenCalledTimes(1)
    expect(proc.kill).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('stdin failed: write EPIPE'))
    expect(client.send.mock.calls).toEqual([[EVENT, { type: 'restart' }]])

    send('open')
    const next = spawn.mock.results[1].value
    next.stdout.emit('data', Buffer.from('Content-Length: 2\r\n\r\n{}'))
    expect(client.send).toHaveBeenLastCalledWith(EVENT, { type: 'message', message: '{}' })
  })

  it('limits retries when the compiler cannot start or immediately exits', () => {
    const { client, send, logger } = bridge()
    send('open')
    const proc = spawn.mock.results[0].value
    proc.emit('error', new Error('spawn tsc ENOENT'))
    tscPath.mockImplementationOnce(() => { throw new Error('compiler package is missing') })
    send('open')
    send('open')
    spawn.mock.results[1].value.emit('exit', 2, null)

    expect(client.send.mock.calls.map(([, data]) => data.type)).toEqual(['restart', 'restart', 'unavailable'])
    expect(logger.warn.mock.calls.map(([message]) => message)).toEqual([
      expect.stringContaining('spawn tsc ENOENT'),
      expect.stringContaining('could not start: compiler package is missing'),
      expect.stringContaining('exited (code 2). Restart limit reached.'),
    ])
  })

  it('ignores late failures after replacement, page disconnect, and server shutdown', () => {
    const { ws, httpServer, client, send } = bridge()
    send('open')
    send('open')
    const [old, active] = spawn.mock.results.map(({ value }) => value)
    old.emit('exit', 0, 'SIGTERM')
    old.stdin.emit('error', new Error('write EPIPE'))

    ws.emit('vite:client:disconnect', undefined, client)
    active.emit('error', new Error('kill failed'))
    send('open')
    const closing = spawn.mock.results[2].value
    httpServer.emit('close')
    closing.emit('exit', 0, 'SIGTERM')

    for (const proc of [old, active, closing]) expect(proc.kill).toHaveBeenCalledTimes(1)
    expect(client.send).not.toHaveBeenCalled()
  })
})

describe('the messages of the language server', () => {
  const message = (text) => Buffer.from(`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`)

  it('are given whole and once, wherever the stream was cut', () => {
    const texts = ['{"a":"é"}', '{}', '{"b":"\\r\\n\\r\\n"}']
    const stream = Buffer.concat(texts.map(message))
    for (let size = 1; size <= stream.length; size++) {
      const got = []
      const read = framer((text) => got.push(text))
      for (let at = 0; at < stream.length; at += size) read(stream.subarray(at, at + size))
      expect(got, `cut every ${size} bytes`).toEqual(texts)
    }
  })

  it('go on after a header that says no length', () => {
    const got = []
    framer((text) => got.push(text))(Buffer.concat([Buffer.from('Content-Type: x\r\n\r\n'), message('{}')]))
    expect(got).toEqual(['{}'])
  })
})
