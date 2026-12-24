// The Code page's logic, no DOM (see codepage.ts): what a new file holds, which class a file
// names, which files the page lists, and where an error of game.js happened in the game's
// own files (its source map, which the server keeps in memory: GET /__lucarne/build/map).

import { BASE_SHADERS } from '../../../runtime/gpu/glsl'
import { ACTORS_DIR, CODE_DIR, CODE_ROOTS, ENGINE_RENDER_FILE, ENGINE_SHADERS_DIR, RENDER_FILE, SERVICES_DIR, SHADERS_DIR, TEXT_EXTENSION, classFile, isInCode, shaderIn } from '../../../server/layout.mjs'
import { className, NAME_RE, NAME_RULE } from '../../../server/names.mjs'
import { PRELUDE } from '../../../server/shaders.mjs'

/** Is it one of the game's shaders (shaders/<name>.glsl, in any folders inside)? */
export function isShaderFile(path: string): boolean {
  return shaderIn(path) !== null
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

/** What a file of the game takes over from the engine, when it does: a shader by its name, whatever its folder. */
export function takenOver(path: string): EngineDrawing | undefined {
  const shader = shaderIn(path)
  return ENGINE_DRAWING.find((d) => (shader === null ? d.path === path : shaderIn(d.path) === shader))
}

/** The game's file that takes over that part of the engine's drawing, when it has one. */
export function copyOf(d: EngineDrawing, paths: Iterable<string>): string | undefined {
  return [...paths].find((p) => takenOver(p) === d)
}

/** What a file is the engine's own of, when it is one of those. */
export function engineFile(path: string): EngineDrawing | undefined {
  return ENGINE_DRAWING.find((d) => d.engine === path)
}

/** A file of the tree: the file it opens, and whether it is the engine's (`base`), the game having none in its place. */
export interface CodeFile {
  name: string
  path: string
  base: boolean
}

/** A folder of the tree: its path in the game, its folders first, then its files, by name. */
export interface CodeFolder {
  name: string
  dir: string
  folders: CodeFolder[]
  files: CodeFile[]
}

/** Where a file is in the tree: the engine's drawing shows where the game's copy would be. */
export function placeOf(path: string): string {
  return engineFile(path)?.path ?? path
}

/** A file as the bar over it says it: `actors / enemies / ` then `slime.ts`. */
export function titleOf(path: string): { folders: string; name: string } {
  const parts = placeOf(path).split('/')
  const name = parts.pop()!
  return { folders: parts.map((p) => `${p} / `).join(''), name }
}

/**
 * The page's files as the game folder has them, render.ts under the folders. The pipeline and
 * the base shaders are always there, the engine's file or the game's copy, in the same place: a
 * game always draws through them. `folders` are those inside the game's own, listed empty too.
 */
export function codeTree(paths: Iterable<string>, folders: Iterable<string> = []): CodeFolder {
  /** Where each is, and whether it is the engine's. */
  const files = new Map([...paths].filter(isCodeFile).map((path) => [path, false]))
  for (const d of ENGINE_DRAWING) if (!copyOf(d, files.keys())) files.set(d.path, true)
  const root: CodeFolder = { name: '', dir: '', folders: [], files: [] }
  const folder = (dir: string): CodeFolder => {
    if (!dir) return root
    const cut = dir.lastIndexOf('/')
    const parent = folder(dir.slice(0, Math.max(0, cut)))
    let found = parent.folders.find((f) => f.dir === dir)
    if (!found) parent.folders.push(found = { name: dir.slice(cut + 1), dir, folders: [], files: [] })
    return found
  }
  // Always there, so that a new game shows where its code goes.
  for (const dir of CODE_ROOTS) folder(dir)
  // Sorted by path, each folder's files and folders come in order.
  for (const dir of [...folders, ...[...files.keys()].map(parentOf).filter(isInCode)].sort()) folder(dir)
  for (const place of [...files.keys()].sort()) {
    const cut = place.lastIndexOf('/')
    const base = files.get(place)!
    folder(parentOf(place)).files.push({
      name: place.slice(cut + 1),
      path: base ? takenOver(place)!.engine : place,
      base,
    })
  }
  return root
}

/** Every file of the tree, folder after folder. */
export function filesOf(folder: CodeFolder): CodeFile[] {
  return [...folder.folders.flatMap(filesOf), ...folder.files]
}

/** The folder a file or a folder is in, "" at the top of the game. */
export function parentOf(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

/** The folders a file is in, outermost first: open, they show its row. */
export function foldersOf(path: string): string[] {
  const parts = placeOf(path).split('/').slice(0, -1)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

/** The endings a file may have in each of the folders at the top; the first when none is typed. */
const ENDINGS: Readonly<Record<string, readonly string[]>> = {
  [ACTORS_DIR]: ['.ts'],
  [SERVICES_DIR]: ['.ts'],
  [CODE_DIR]: ['.ts', TEXT_EXTENSION],
  [SHADERS_DIR]: ['.glsl'],
}

/** The path of what is typed in the folder `dir`, for a file (with its ending, or not: then `current`'s when renamed) or a folder. */
export function typedPath(dir: string, typed: string, isFolder: boolean, current = ''): string {
  const path = `${dir}/${typed.trim()}`
  const endings = ENDINGS[dir.split('/')[0]]
  return isFolder || endings.some((e) => path.endsWith(e)) || /\.[^/]*$/.test(path) ? path : path + (endings.find((e) => current.endsWith(e)) ?? endings[0])
}

/**
 * What is wrong with a path for a new file or folder, or for `current` (renamed, moved), or
 * null. `has` is what there is: the files of the page, and the folders.
 */
export function pathError(path: string, isFolder: boolean, has: { files: Iterable<string>; folders: Iterable<string> }, current?: string): string | null {
  const parts = path.split('/')
  const [top] = parts
  const file = parts.at(-1)!
  const ending = isFolder ? '' : ENDINGS[top].find((e) => file.endsWith(e))
  if (ending === undefined) return `A file of ${top}/ ends in ${ENDINGS[top].join(' or ')}.`
  const name = file.slice(0, file.length - ending.length)
  if (![...parts.slice(1, -1), name].every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return 'Letters, digits, “-” and “_” only, and “/” for a folder.'
  if (current && path.startsWith(`${current}/`)) return 'A folder cannot go inside itself.'
  // Without its case, which a Mac's disk and Windows' do not tell apart.
  if ([...has.files, ...has.folders].some((p) => p !== current && p.toLowerCase() === path.toLowerCase())) return `${file} is already there.`
  if (isFolder || top === CODE_DIR) return null

  // Known by its name alone, whatever its folder: an actor on the maps, a shader in the code.
  const others = [...has.files].filter((p) => p !== current)
  if (top === SHADERS_DIR) {
    if (current && shaderIn(current) === name) return null
    if (name === PRELUDE) return `“${PRELUDE}” is the engine's prelude: choose another name.`
    if (name in BASE_SHADERS) return `“${name}” is a base shader: open it to modify it.`
    if (!NAME_RE.test(name)) return `A shader's name is ${NAME_RULE}.`
    const twin = others.find((p) => shaderIn(p) === name)
    return twin ? `${twin} has this name already.` : null
  }
  const { kind } = classFile(path)!
  if (!NAME_RE.test(name) || !/^[a-z]/.test(name)) return `${kind === 'actor' ? 'An actor' : 'A service'}'s name is ${NAME_RULE}, and starts with a letter.`
  const twin = others.find((p) => {
    const other = classFile(p)
    return other?.kind === kind && className(other.name) === className(name)
  })
  return twin ? `${twin} has the class ${className(name)} already.` : null
}

/** Of these files and folders, those in none of the others: what moving or deleting them all acts on. */
export function outermost(paths: Iterable<string>): string[] {
  const all = [...paths]
  return all.filter((p) => !all.some((q) => p.startsWith(`${q}/`)))
}

/**
 * What a new file holds: only what makes it valid. An actor or a service is its class, named
 * after the file; a file of code/ is empty; a shader draws the art as it is.
 */
export function newFileText(path: string): string {
  if (isShaderFile(path)) return 'vec4 draw(vec2 at) {\n  return picture(at);\n}\n'
  const file = classFile(path)
  if (!file) return ''
  const base = file.kind === 'actor' ? 'Actor' : 'Service'
  return `import { ${base} } from 'lucarne'\n\nexport default class ${className(file.name)} extends ${base} {}\n`
}

/**
 * The path a file or a folder gets when it is dropped in the folder `into`, or null when it
 * cannot go there or is there already. It stays in its folder at the top of the game, which says what it is.
 */
export function droppedIn(path: string, into: string): string | null {
  if (!isInCode(path) || path.split('/')[0] !== into.split('/')[0] || `${into}/`.startsWith(`${path}/`)) return null
  return parentOf(path) === into ? null : `${into}/${path.slice(path.lastIndexOf('/') + 1)}`
}

/** Where each of these files goes when the file or the folder `from` becomes `to`: those that move only. */
export function movedFiles(paths: Iterable<string>, from: string, to: string): Map<string, string> {
  return new Map([...paths].filter((p) => p === from || p.startsWith(`${from}/`)).map((p) => [p, to + p.slice(from.length)]))
}

/** Is it a text of the game's (code/**.txt), which its code imports as a string? */
export function isTextFile(path: string): boolean {
  return path.startsWith(`${CODE_DIR}/`) && path.endsWith(TEXT_EXTENSION)
}

/** A path of the game from one of its files, as an import writes it: ./story.txt, ../texts/story.txt. */
function relativePath(file: string, target: string): string {
  const from = file.split('/').slice(0, -1)
  const to = target.split('/')
  while (from.length && from[0] === to[0]) {
    from.shift()
    to.shift()
  }
  return `${from.length ? '../'.repeat(from.length) : './'}${to.join('/')}`
}

/**
 * A code file's text once the files of `moved` (from → to) are elsewhere, the file itself maybe
 * among them: its imports still reach what they did, written as they were (with .ts or without).
 * `paths` are the game's files before the move; an import that reached none stays as it is.
 */
export function moveImports(code: string, file: string, paths: ReadonlySet<string>, moved: ReadonlyMap<string, string>): string {
  const now = (path: string) => moved.get(path) ?? path
  return code.replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.\.?(?:\/[^'"\n]*)?)\2/g, (whole, before: string, quote: string, spec: string) => {
    const at: string[] = file.split('/').slice(0, -1)
    for (const part of spec.split('/')) {
      if (part === '..') at.pop()
      else if (part && part !== '.') at.push(part)
    }
    const ending = ['', '.ts', '/index.ts'].find((e) => paths.has(at.join('/') + e))
    if (ending === undefined) return whole
    const target = at.join('/') + ending
    if (now(target) === target && now(file) === file) return whole
    const to = now(target)
    // Renamed, an index.ts is no longer reached by its folder.
    const path = relativePath(now(file), to.endsWith(ending) ? to.slice(0, to.length - ending.length) : to.replace(/\.ts$/, ''))
    return `${before}${quote}${path}${quote}`
  })
}

/** Is it a file the page lists (a .ts of services/, actors/ or code/, a text of code/, render.ts, a shader)? */
export function isCodeFile(path: string): boolean {
  return (/^(actors|services|code)\/.+\.ts$/.test(path) && !path.endsWith('.d.ts')) || path === RENDER_FILE || isShaderFile(path) || isTextFile(path)
}

/** The actor a file is (actors/<name>.ts, in any folder inside), or null. */
export function actorOfFile(path: string): string | null {
  const file = classFile(path)
  return file?.kind === 'actor' ? file.name : null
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
