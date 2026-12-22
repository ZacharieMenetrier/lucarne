// What a plugin's page asks of the game, answered here: `lucarne.list`, `read` and `write`, which
// the page calls and server/plugins.mjs turns into messages. It reaches what the editor's pages make
// (sprites, maps, songs, texts…) and nothing else: never the game's code, which runs with the
// editor's own rights when the game plays, nor the rest of the folder.

import { EDITOR_FOLDERS, isEditorFile } from '../../../server/layout.mjs'
import { NAME_RE, NAME_RULE } from '../../../server/names.mjs'
import type { Storage } from '../storage'

const FOLDERS = Object.keys(EDITOR_FOLDERS)

/** The answer to one call, thrown when it cannot be done: the plugin's own call throws it. */
export async function answer(storage: Storage, call: unknown, args: readonly unknown[]): Promise<unknown> {
  const [at, data] = args
  if (call === 'list') {
    if (typeof at !== 'string' || !FOLDERS.includes(at)) throw new Error(`lucarne.list(${shown(at)}): a folder is one of ${FOLDERS.join(', ')}.`)
    return (await storage.list(at)).filter((name) => isEditorFile(`${at}/${name}`))
  }
  if (call === 'read') return storage.read(fileOf('read', at))
  if (call === 'write') {
    const path = fileOf('write', at)
    const name = /\/([^.]*)/.exec(path)?.[1]
    if (name !== undefined && !NAME_RE.test(name)) throw new Error(`lucarne.write(${shown(at)}): a name is ${NAME_RULE}.`)
    return storage.write(path, bytesOf(path, data))
  }
  throw new Error(`lucarne.${String(call)} does not exist.`)
}

function fileOf(call: string, at: unknown): string {
  if (typeof at === 'string' && isEditorFile(at) && !at.split('/').some((part) => part.startsWith('.'))) return at
  throw new Error(`lucarne.${call}(${shown(at)}): a plugin reaches game.json, palette.json, texts.json, board.json, and the files of ${FOLDERS.join(', ')}.`)
}

function bytesOf(path: string, data: unknown): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data)
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  throw new Error(`lucarne.write('${path}'): what is written is text, bytes or a Blob.`)
}

const shown = (value: unknown) => (typeof value === 'string' ? `'${value}'` : String(value))
