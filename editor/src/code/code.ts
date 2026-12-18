// The Code page's logic, no DOM (see codepage.ts): what a new file holds, which class a file
// names, which files the page lists, and where an error of game.js happened in the game's
// own files (its source map, which the server keeps in memory: GET /__lucarne/build/map).

import { BASE_SHADERS } from '../../../runtime/gpu/glsl'
import { ACTORS_DIR, CODE_DIR, ENGINE_RENDER_FILE, ENGINE_SHADERS_DIR, RENDER_FILE, SERVICES_DIR, SHADERS_DIR } from '../../../server/layout.mjs'
import { className, nameError } from '../../../server/names.mjs'
import { PRELUDE } from '../../../server/shaders.mjs'

/**
 * The tab of how the game draws: the pipeline (render.ts), the base shaders and the game's own
 * shaders (shaders/). Its + makes a shader.
 */
export const DRAWING = 'drawing'

/** The groups of files the page lists, in its order: a folder each, then the drawing tab. */
export const CODE_GROUPS = [
  { id: SERVICES_DIR, label: 'Services' },
  { id: ACTORS_DIR, label: 'Actors' },
  { id: CODE_DIR, label: 'Code' },
  { id: DRAWING, label: 'Render' },
] as const

/** Is it one of the game's shaders (shaders/<name>.glsl)? */
export function isShaderFile(path: string): boolean {
  return path.startsWith(`${SHADERS_DIR}/`) && path.endsWith('.glsl') && path.split('/').length === 2
}

/**
 * A part of the engine's drawing that a game may take over: the engine's file, to read, until
 * the game has its own at `path`, a copy.
 */
export interface EngineDrawing {
  path: string
  engine: string
  /** What it is, for a person: "pipeline", "fill shader". */
  what: string
}

/** The pipeline, then the base shaders. */
export const ENGINE_DRAWING: EngineDrawing[] = [
  { path: RENDER_FILE, engine: ENGINE_RENDER_FILE, what: 'pipeline' },
  ...Object.keys(BASE_SHADERS).map((name) => ({ path: `${SHADERS_DIR}/${name}.glsl`, engine: `${ENGINE_SHADERS_DIR}/${name}.glsl`, what: `${name} shader` })),
]

/** What a file of the game takes over from the engine, when it does. */
export function takenOver(path: string): EngineDrawing | undefined {
  return ENGINE_DRAWING.find((d) => d.path === path)
}

/** What a file is the engine's own of, when it is one of those. */
export function engineFile(path: string): EngineDrawing | undefined {
  return ENGINE_DRAWING.find((d) => d.engine === path)
}

/** A row of the Render tab: the file it opens, and whose it is (null: a shader of the game's own). */
export interface DrawingRow {
  path: string
  owner: 'base' | 'custom' | null
}

/**
 * The Render tab's lists, from the game's files. The pipeline and the base shaders are always
 * there, the engine's file or the game's: a game always draws through them.
 */
export function drawingLists(files: string[]): { title: string; rows: DrawingRow[] }[] {
  const has = new Set(files)
  const [pipeline, ...base] = ENGINE_DRAWING.map((d): DrawingRow => (has.has(d.path) ? { path: d.path, owner: 'custom' } : { path: d.engine, owner: 'base' }))
  const own = files.filter((p) => isShaderFile(p) && !takenOver(p)).sort()
  return [
    { title: 'Pipeline', rows: [pipeline] },
    { title: 'Base shaders', rows: base },
    { title: 'Shaders', rows: own.map((path) => ({ path, owner: null })) },
  ]
}

/** The group a file of the page is listed in. */
export function groupOf(path: string): string | null {
  if (path === RENDER_FILE || isShaderFile(path) || engineFile(path)) return DRAWING
  return CODE_GROUPS.find((g) => path.startsWith(`${g.id}/`))?.id ?? null
}

/** A file's name in the list: its path in its folder without .ts; a shader's name; render.ts as it is. */
export function fileLabel(path: string): string {
  if (path.endsWith('.glsl')) return path.slice(path.lastIndexOf('/') + 1, -5)
  if (groupOf(path) === DRAWING) return RENDER_FILE
  return path.slice(path.indexOf('/') + 1, -3)
}

/** What is wrong with the name typed for a new shader, or null. `taken`: the game has that one. */
export function shaderNameError(name: string, taken: (name: string) => boolean): string | null {
  if (name === PRELUDE) return `“${PRELUDE}” is the engine's prelude: name this shader otherwise.`
  if (name in BASE_SHADERS) return `“${name}” is a base shader, already in the list: open it to modify it.`
  return nameError(name, 'shader', 'flash', taken)
}

/**
 * What a new file holds: only what makes it valid. An actor or a service is its class, named
 * after the file; a file of code/ is empty; a shader draws the art as it is.
 */
export function newFileText(path: string): string {
  if (isShaderFile(path)) return 'vec4 draw(vec2 at) {\n  return picture(at);\n}\n'
  const m = /^(actors|services)\/([^/]+)\.ts$/.exec(path)
  if (!m) return ''
  const base = m[1] === ACTORS_DIR ? 'Actor' : 'Service'
  return `import { ${base} } from 'lucarne'\n\nexport default class ${className(m[2])} extends ${base} {}\n`
}

/** Is it a file the page lists (a .ts of services/, actors/ or code/, render.ts, a shader)? */
export function isCodeFile(path: string): boolean {
  return (/^(actors|services|code)\/.+\.ts$/.test(path) && !path.endsWith('.d.ts')) || path === RENDER_FILE || isShaderFile(path)
}

/** The actor a file is (actors/<name>.ts), or null. */
export function actorOfFile(path: string): string | null {
  return /^actors\/([^/]+)\.ts$/.exec(path)?.[1] ?? null
}

// --- Source maps ------------------------------------------------------------------

/** A source map, as rolldown writes it (version 3). */
export interface SourceMap {
  sources: string[]
  mappings: string
}

/** A position in a game file, lines and columns from 1. */
export interface CodePlace {
  file: string
  line: number
  col: number
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/**
 * The segments of a source map, by generated line (from 0): each [column, source, line,
 * column], from 0, sorted by column.
 */
export function decodeMappings(mappings: string): number[][][] {
  const lines: number[][][] = []
  let source = 0
  let srcLine = 0
  let srcCol = 0
  for (const text of mappings.split(';')) {
    const segments: number[][] = []
    let col = 0
    for (const seg of text.split(',')) {
      if (!seg) continue
      const values: number[] = []
      let value = 0
      let shift = 0
      for (const ch of seg) {
        const digit = B64.indexOf(ch)
        value += (digit & 31) << shift
        if (digit & 32) shift += 5
        else {
          values.push(value & 1 ? -(value >>> 1) : value >>> 1)
          value = 0
          shift = 0
        }
      }
      col += values[0]
      if (values.length >= 4) {
        source += values[1]
        srcLine += values[2]
        srcCol += values[3]
        segments.push([col, source, srcLine, srcCol])
      }
    }
    lines.push(segments)
  }
  return lines
}

/** Where a place of game.js (line and column from 1) comes from in the game's files, or null. */
export function originalPlace(map: SourceMap, decoded: number[][][], line: number, col: number): CodePlace | null {
  const segments = decoded[line - 1]
  if (!segments?.length) return null
  // The last segment that starts at or before the column.
  let best: number[] | null = null
  for (const s of segments) {
    if (s[0] > col - 1) break
    best = s
  }
  best ??= segments[0]
  const file = map.sources[best[1]]
  return file ? { file, line: best[2] + 1, col: best[3] + 1 } : null
}

/**
 * The places of an error's stack that are game.js's (the editor imports it from a blob: URL),
 * in the game's own files: where it was thrown first. The browser never maps a stack itself.
 */
export function mapStack(stack: string, map: SourceMap): CodePlace[] {
  const decoded = decodeMappings(map.mappings)
  const out: CodePlace[] = []
  for (const m of stack.matchAll(/(?:blob:[^\s)]+|data:[^\s)]+|game\.js[^\s)]*):(\d+):(\d+)/g)) {
    const p = originalPlace(map, decoded, Number(m[1]), Number(m[2]))
    if (p && !out.some((q) => q.file === p.file && q.line === p.line && q.col === p.col)) out.push(p)
  }
  return out
}

/** The game folder or one of its files, as a file URI for the language server. */
export function fileUri(root: string, path = ''): string {
  const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(root)
  const folder = windows ? root.replace(/\\/g, '/') : root
  const parts = (path ? `${folder.replace(/\/$/, '')}/${path}` : folder).split('/')
  if (windows) {
    if (folder.startsWith('//')) {
      const [, , host, ...names] = parts
      return `file://${host}/${names.map(encodeURIComponent).join('/')}`
    }
    const [drive, ...names] = parts
    return `file:///${drive}/${names.map(encodeURIComponent).join('/')}`
  }
  return `file://${parts.map(encodeURIComponent).join('/')}`
}

/** The path inside the game of a file URI returned by the language server. */
export function pathInRoot(root: string, uri: string): string | null {
  try {
    const file = new URL(uri)
    const folder = new URL(fileUri(root))
    if (file.protocol !== 'file:' || file.host !== folder.host || file.search || file.hash) return null
    // TypeScript can lowercase the drive letter and send its colon as %3A.
    const drive = /^[A-Za-z]:[\\/]/.test(root)
    const parts = (url: URL) => {
      const names = url.pathname.split('/').map(decodeURIComponent)
      if (drive) names[1] = names[1]?.toLowerCase() ?? ''
      return names
    }
    const parent = parts(folder)
    if (parent.at(-1) === '') parent.pop()
    const child = parts(file)
    if (!parent.every((name, i) => child[i] === name)) return null
    const path = child.slice(parent.length)
    return path.length && path.every((name) => name && !name.includes('/') && name !== '.' && name !== '..') ? path.join('/') : null
  } catch {
    return null
  }
}
