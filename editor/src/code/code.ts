// The Code page's logic, no DOM (see codepage.ts): what a new file holds, which class a file
// names, which files the page lists, and where an error of game.js happened in the game's
// own files (its source map, which the server keeps in memory: GET /__lucarne/build/map).

import { ACTORS_DIR, CODE_DIR, RENDER_FILE, SERVICES_DIR, SHADERS_DIR } from '../../../server/layout.mjs'
import { className } from '../../../server/names.mjs'

/**
 * The tab of how the game draws: its own pipeline (render.ts) and its shaders (shaders/). The
 * page lists them when the game has them, and never makes one: a game starts its pipeline by
 * copying lucarne/render.ts, and a shader is a file it writes (lucarne/docs/rendering.md).
 */
export const DRAWING = 'drawing'

/** The groups of files the page lists, in its order: a folder each, then the drawing tab. */
export const CODE_GROUPS = [
  { id: SERVICES_DIR, label: 'Services' },
  { id: ACTORS_DIR, label: 'Actors' },
  { id: CODE_DIR, label: 'Code' },
  { id: DRAWING, label: 'Drawing' },
] as const

/** Is it one of the game's shaders (shaders/<name>.glsl)? */
export function isShaderFile(path: string): boolean {
  return path.startsWith(`${SHADERS_DIR}/`) && path.endsWith('.glsl') && path.split('/').length === 2
}

/** The group a file of the page is listed in. */
export function groupOf(path: string): string | null {
  if (path === RENDER_FILE || isShaderFile(path)) return DRAWING
  return CODE_GROUPS.find((g) => path.startsWith(`${g.id}/`))?.id ?? null
}

/** A file's name in the list: its path in its folder without .ts; render.ts and a shader's file as they are. */
export function fileLabel(path: string): string {
  if (groupOf(path) === DRAWING) return path
  return path.slice(path.indexOf('/') + 1, -3)
}

/**
 * What a new file holds: only what makes it valid. An actor or a service is its class, named
 * after the file; a file of code/ is empty.
 */
export function newFileText(path: string): string {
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
