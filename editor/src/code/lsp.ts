// What the Code page says to TypeScript's language server and hears from it (server/lsp.mjs): the
// messages, over Vite's websocket, the errors it finds, and the edits it answers with.

import { linter, type Diagnostic } from '@codemirror/lint'
import { LSPPlugin, type Transport } from '@codemirror/lsp-client'

const LSP_EVENT = 'lucarne:lsp'

/** The language server, over Vite's websocket (see server/lsp.mjs). */
export class SocketTransport implements Transport {
  private readonly handlers = new Set<(value: string) => void>()
  onRestart: () => void = () => {}
  onUnavailable: () => void = () => {}

  constructor() {
    import.meta.hot?.on(LSP_EVENT, (data: { type: string; message?: string }) => {
      if (data.type === 'message') {
        // TypeScript registers what it watches whatever the client says it supports, and the
        // client refuses every request from a server: agreed to here, as nothing comes of it.
        const m = JSON.parse(data.message!) as { id?: unknown; method?: string }
        if (m.id !== undefined && m.method === 'client/registerCapability') return this.send(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: null }))
        for (const h of this.handlers) h(data.message!)
      } else if (data.type === 'restart') this.onRestart()
      else if (data.type === 'unavailable') this.onUnavailable()
    })
  }

  open() {
    import.meta.hot?.send(LSP_EVENT, { type: 'open' })
  }

  send(message: string) {
    if (!import.meta.hot) throw new Error('No connection to the server.')
    import.meta.hot.send(LSP_EVENT, { type: 'message', message })
  }

  subscribe(handler: (value: string) => void) {
    this.handlers.add(handler)
  }

  unsubscribe(handler: (value: string) => void) {
    this.handlers.delete(handler)
  }
}

interface Pos {
  line: number
  character: number
}
interface TextEdit {
  range: { start: Pos; end: Pos }
  newText: string
}
export interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>
  documentChanges?: ({ textDocument: { uri: string }; edits: TextEdit[] } | { kind: string })[]
}

/** The LSP position (line, UTF-16 character, from 0) of an offset. */
export function positionAt(text: string, offset: number): Pos {
  const before = text.slice(0, offset).split('\n')
  return { line: before.length - 1, character: before[before.length - 1].length }
}

/** Applies LSP text edits to a text (from the last to the first, so offsets stay right). */
export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const lines = text.split('\n')
  const offset = (p: Pos) => {
    let o = 0
    for (let i = 0; i < p.line && i < lines.length; i++) o += lines[i].length + 1
    return o + p.character
  }
  const sorted = [...edits].map((e) => ({ from: offset(e.range.start), to: offset(e.range.end), text: e.newText })).sort((a, b) => b.from - a.from || b.to - a.to)
  let out = text
  for (const e of sorted) out = out.slice(0, e.from) + e.text + out.slice(e.to)
  return out
}

/** The edits of a WorkspaceEdit, by the URI of the file they are for. */
export function editsByUri(edit: WorkspaceEdit | null): Map<string, TextEdit[]> {
  const byUri = new Map<string, TextEdit[]>()
  const add = (uri: string, edits: TextEdit[]) => byUri.set(uri, [...(byUri.get(uri) ?? []), ...edits])
  for (const [uri, edits] of Object.entries(edit?.changes ?? {})) add(uri, edits)
  for (const d of edit?.documentChanges ?? []) if ('textDocument' in d) add(d.textDocument.uri, d.edits)
  return byUri
}

/** Diagnostics pulled from the language server (TypeScript 7 answers `textDocument/diagnostic`). */
export const pullDiagnostics = linter(async (view) => {
  const plugin = LSPPlugin.get(view)
  if (!plugin || view.state.readOnly) return []
  plugin.client.sync()
  try {
    const result = await plugin.client.request<unknown, { items?: { range: { start: Pos; end: Pos }; severity?: number; message: string }[] }>('textDocument/diagnostic', { textDocument: { uri: plugin.uri } })
    const doc = view.state.doc
    return (result?.items ?? []).map((d): Diagnostic => {
      const from = Math.min(doc.length, plugin.fromPosition(d.range.start, doc))
      return { from, to: Math.max(from, Math.min(doc.length, plugin.fromPosition(d.range.end, doc))), severity: d.severity === 1 || !d.severity ? 'error' : d.severity === 2 ? 'warning' : 'info', message: d.message }
    })
  } catch {
    return []
  }
}, { delay: 300 })
