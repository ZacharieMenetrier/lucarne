// What `lucarne dev` writes into a game folder, so that the game is checked against, and
// documented by, the engine it runs on:
//
//   tsconfig.json             how the code is type-checked
//   lucarne/lucarne.d.ts      the types of what a game imports, each documented
//   lucarne/text.d.ts         what importing a text file of code/ gives: its text
//   lucarne/docs/             the guide (the engine's docs/)
//   lucarne/shaders/          the engine's shaders (runtime/shaders/): its prelude, and the
//                             sprite, fill and text shaders, to read
//   lucarne/render.ts         the engine's pipeline (runtime/render.ts), to read, and to copy
//                             to render.ts for the game to own it
//   lucarne/AGENTS.md          the engine's instructions and guide index
//
// They are written again each time the server starts (always matching the engine), the types
// also before each type check; never edited, and committed with the game, so an AI or an
// editor in a fresh clone type-checks, and reads the guide, without running anything. Copying
// the guide into the game rather than pointing to it: an AI reads the guide of the very engine
// the game runs on, and the engine installed by npx lives in a cache no game should point to.
// The first guide also seeds AGENTS.md and its CLAUDE.md import at the root. The game owns them.
//
// The engine's source is not copied, only linked: the rules name the engine's repository at the
// tag of the running version, for when the guide does not answer (an exact order, a suspected
// bug). Nothing to keep in sync and nothing in the game's history; the guide stays the way in,
// and a question only the source answers is a page the guide is missing. A local copy
// (lucarne/source/) waits until AIs are seen needing it (decisions/platforms.md).
//
// lucarne.d.ts is the engine's, with six things of the game's own: its tags and its layers
// (game.json, named in the image card's Boxes and Layers), its tilesets (tiles/), its texts and
// languages (texts.json, see texts.mjs), its
// shaders with their values (shaders/, see shaders.mjs) and the values its render.ts declares
// for `screen.set` (read by TypeScript from render.ts itself), so that `box('hrut')`, `layer: 'roof'`
// or `setTile(x, y, { tileset: 'frm', … })` is a type error naming the ones there are.
//
// Then, after each build, `tsc` checks the game (TypeScript 7, the engine's own dependency): a
// game with a type error never plays (see build.mjs).

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { listFiles } from './gamefiles.mjs'
import { ENGINE_AGENTS_FILE, ENGINE_RENDER_FILE, RENDER_FILE, ENGINE_SHADERS_DIR, GAME_AGENTS_FILE, GAME_CLAUDE_FILE, GUIDE_DIR, SETTINGS_FILE, SHADERS_DIR, TEXTS_FILE, TEXT_EXTENSION, TEXT_TYPES_FILE, TILES_DIR, TSCONFIG_FILE, TYPES_FILE, shaderIn } from './layout.mjs'
import { replaceFile } from './replace.mjs'
import { NO_TEXTS, parseTexts, textErrors, textsTypes } from './texts.mjs'
import { PRELUDE, parseShader, replacingErrors, shadersType } from './shaders.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
/** The game-facing API's types, made from runtime/index.ts (see scripts/dts.mjs). */
export const ENGINE_TYPES = path.resolve(here, '../runtime/lucarne.d.ts')
/** The guide, for whoever makes a game: copied into every game folder. */
export const ENGINE_GUIDE = path.resolve(here, '../docs')
/** The engine's shaders: its prelude and its base shaders, copied into every game folder. */
export const ENGINE_SHADERS = path.resolve(here, '../runtime/shaders')
/** The engine's pipeline, copied into every game folder to read, and to copy to own. */
export const ENGINE_RENDER = path.resolve(here, '../runtime/render.ts')
const ENGINE_PACKAGE = JSON.parse(fs.readFileSync(path.resolve(here, '../package.json'), 'utf8'))
/**
 * The engine's source at the running version: the release's tag (`v0.1.0`). From a checkout of
 * the engine between releases, that is the last release, behind the code running.
 */
export const ENGINE_SOURCE = `${ENGINE_PACKAGE.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')}/tree/v${ENGINE_PACKAGE.version}`

/**
 * The game's compiler settings. No DOM (`lib` ES2023 alone): setTimeout, fetch, document and
 * window do not exist for game code. `useDefineForClassFields` makes TypeScript refuse a field
 * named like an engine accessor (`x = 3` on an actor). `lucarne` is the engine's types.
 */
export const TSCONFIG = {
  compilerOptions: {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'Bundler',
    lib: ['ES2023'],
    types: [],
    strict: true,
    noEmit: true,
    isolatedModules: true,
    useDefineForClassFields: true,
    skipLibCheck: false,
    paths: { lucarne: ['./lucarne/lucarne.d.ts'] },
  },
  include: ['actors', 'services', 'code', 'render.ts', 'lucarne/lucarne.d.ts', TEXT_TYPES_FILE],
}

/**
 * A text file of code/ is imported as its text (`import story from './story.txt'`): rolldown
 * gives a .txt as a string, and code/ is rebuilt on any change. So a game's writing lives in a
 * plain document, nothing escaped, and the game parses it as it likes. Its own file, as a
 * wildcard module can only be declared outside a module, which lucarne.d.ts is.
 */
const TEXT_TYPES = `// What importing a text file of code/ gives: its text, as written. Written by \`lucarne dev\`:
// do not edit, it is written again each time it starts.
declare module '*${TEXT_EXTENSION}' {
  const text: string
  export default text
}
`

/** The lines of the engine's lucarne.d.ts that the game's tags, layers and tilesets replace. */
const TAG_TYPE = 'type Tag = string;'
const LAYER_TYPE = 'type Layer = string;'
const TILESET_TYPE = 'type Tileset = string;'
const SHADERS_TYPE = 'type Shaders = Record<string, Record<string, unknown>>;'
const LANGUAGE_TYPE = 'type Language = string;'
const TEXTS_TYPE = 'type Texts = Record<string, Record<string, string | number>>;'
const RENDER_VALUES_TYPE = 'type RenderValues = Record<string, number | string | boolean>;'

/**
 * The game's values for render.ts (`screen.set`, `frame.values`), read by TypeScript itself from
 * render.ts's `values` export; without its own render.ts, a type whose one name says why there
 * are none, which a type error shows.
 */
function renderValuesType(ownsRender) {
  const none = (why) => `{ ${JSON.stringify(why)}: never }`
  // Behind a condition, as the other case is: tsc then names the type itself in its error,
  // not RenderValues, and the reason shows.
  if (!ownsRender) return `type RenderValues = 0 extends 1 ? never : ${none('Only a game with its own render.ts has values: copy lucarne/render.ts to render.ts, and declare them there, export const values = { night: number(0) }')};`
  return `type RenderValues = typeof import('../${RENDER_FILE.replace(/\.ts$/, '')}') extends { values: infer V } ? { -readonly [K in keyof V]: V[K] extends Decl<infer T> ? T : never } : ${none('render.ts declares no values: export const values = { night: number(0) }')};`
}

/**
 * The names of a list of game.json (its tags, its layers) as runtime/tags.ts and layers.ts read
 * it: words, each once, `max` slots at most, `fallback` when none.
 */
function namesOf(raw, key, max, fallback) {
  const word = /^[A-Za-z_][A-Za-z0-9_-]*$/
  const names = Array.isArray(raw[key]) ? raw[key].slice(0, max).filter((n) => typeof n === 'string' && word.test(n)) : []
  return names.length ? [...new Set(names)] : [fallback]
}

/** The game's tilesets, sorted: tiles/<name>.png, in a group or not. */
async function tilesetsOf(gameDir) {
  const names = (await listFiles(gameDir, TILES_DIR)).map((n) => path.posix.basename(n))
  return names.filter((n) => n.endsWith('.png')).map((n) => n.slice(0, -4)).filter((n) => !n.includes("'")).sort()
}

/** The engine's own .glsl files, [name, text], sorted by name. */
async function engineShaders() {
  const names = (await fsp.readdir(ENGINE_SHADERS)).filter((n) => n.endsWith('.glsl')).sort()
  return Promise.all(names.map(async (n) => [n.slice(0, -5), await fsp.readFile(path.join(ENGINE_SHADERS, n), 'utf8')]))
}

/** The game's, in any folders of shaders/, [name, text, file], those in none first. */
async function ownShaders(gameDir) {
  const files = (await listFiles(gameDir, SHADERS_DIR)).filter((n) => n.endsWith('.glsl')).map((n) => `${SHADERS_DIR}/${n}`)
  return Promise.all(files.map(async (file) => [shaderIn(file), await fsp.readFile(path.join(gameDir, file), 'utf8'), file]))
}

/**
 * Every shader a game draws with, [name, parsed] sorted by name: the game's own (shaders/),
 * and the engine's base shaders it does not replace with a file of the same name
 * (decisions/drawing.md).
 */
export async function gameShaders(gameDir) {
  // Of two of one name, the first: `shaderErrors` says so.
  const own = (await ownShaders(gameDir)).filter(([name], i, all) => all.findIndex(([n]) => n === name) === i)
  const base = (await engineShaders()).filter(([name]) => name !== PRELUDE && !own.some(([o]) => o === name))
  return [...base, ...own].map(([name, text]) => [name, parseShader(name, text)]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

/**
 * The mistakes in the game's shaders that reading them finds (shaders.mjs), as tsc's errors
 * are: `{ file, line, col, message }`. They block Play as type errors do; what only a GLSL
 * compiler finds, the editor finds before Play.
 */
export async function shaderErrors(gameDir) {
  const errors = []
  const base = new Map(await engineShaders())
  const seen = new Map()
  for (const [name, text, file] of await ownShaders(gameDir)) {
    if (seen.has(name)) errors.push({ file, line: 1, col: 1, message: `${file} and ${seen.get(name)} have the same name, and the game could draw through either: rename one of the files.` })
    else seen.set(name, file)
    const own = parseShader(name, text)
    const replaced = name !== PRELUDE && base.has(name) ? replacingErrors(name, own, parseShader(name, base.get(name))) : []
    for (const e of [...own.errors, ...replaced]) errors.push({ file, ...e })
  }
  return errors
}

/** The mistakes in the game's texts.json, as tsc's errors are: they block Play too. */
export async function textFileErrors(gameDir) {
  const text = await fsp.readFile(path.join(gameDir, TEXTS_FILE), 'utf8').catch(() => null)
  return text === null ? [] : textErrors(text).map((e) => ({ file: TEXTS_FILE, ...e }))
}

/** The game's texts; none when texts.json is missing or broken (`textFileErrors` says so). */
async function textsOf(gameDir) {
  try {
    return parseTexts(await fsp.readFile(path.join(gameDir, TEXTS_FILE), 'utf8'))
  } catch {
    return NO_TEXTS
  }
}

/** lucarne.d.ts for a game: the engine's, its `Tag`, `Layer`, `Tileset`, `Language`, `Texts`, `Shaders` and `RenderValues` the game's. */
export async function gameTypes(gameDir) {
  const engine = await fsp.readFile(ENGINE_TYPES, 'utf8')
  for (const line of [TAG_TYPE, LAYER_TYPE, TILESET_TYPE, LANGUAGE_TYPE, TEXTS_TYPE, SHADERS_TYPE, RENDER_VALUES_TYPE]) if (!engine.includes(line)) throw new Error(`runtime/lucarne.d.ts has no "${line}": run npm run dts.`)
  let raw = {}
  try {
    raw = JSON.parse(await fsp.readFile(path.join(gameDir, SETTINGS_FILE), 'utf8')) ?? {}
  } catch {
    // No game.json, or a broken one: the engine's defaults.
  }
  const union = (names) => names.map((t) => `'${t}'`).join(' | ')
  const texts = textsTypes(await textsOf(gameDir))
  return engine
    // As functions: a text may hold "$&", which a replacement reads as its own.
    .replace(LANGUAGE_TYPE, () => texts.language)
    .replace(TEXTS_TYPE, () => texts.texts)
    .replace(TAG_TYPE, `type Tag = ${union(namesOf(raw, 'tags', 32, 'solid'))};`)
    .replace(LAYER_TYPE, `type Layer = ${union(namesOf(raw, 'layers', 16, 'main'))};`)
    // A game with no tileset has no tile to set.
    .replace(TILESET_TYPE, `type Tileset = ${union(await tilesetsOf(gameDir)) || 'never'};`)
    .replace(SHADERS_TYPE, shadersType(await gameShaders(gameDir)))
    .replace(RENDER_VALUES_TYPE, renderValuesType(fs.existsSync(path.join(gameDir, RENDER_FILE))))
}

/**
 * Writes tsconfig.json, lucarne/lucarne.d.ts, lucarne/text.d.ts and lucarne/shaders/ into the game folder, when
 * they differ from what they should be.
 */
export async function writeGameTypes(gameDir) {
  const shaders = await engineShaders()
  await writeFiles(gameDir, [
    [TSCONFIG_FILE, `${JSON.stringify(TSCONFIG, null, 2)}\n`],
    [TYPES_FILE, await gameTypes(gameDir)],
    [TEXT_TYPES_FILE, TEXT_TYPES],
    ...shaders.map(([name, text]) => [`${ENGINE_SHADERS_DIR}/${name}.glsl`, text]),
    // Word for word: it imports its types from 'lucarne' as a game's copy does.
    [ENGINE_RENDER_FILE, await fsp.readFile(ENGINE_RENDER, 'utf8')],
  ])
  // A shader the engine no longer has leaves the game's copy too.
  for (const n of await fsp.readdir(path.join(gameDir, ENGINE_SHADERS_DIR))) {
    if (!shaders.some(([name]) => `${name}.glsl` === n)) await fsp.rm(path.join(gameDir, ENGINE_SHADERS_DIR, n), { recursive: true })
  }
}

/** Writes the engine's local guide and seeds the game's notes the first time. */
export async function writeGameGuide(gameDir) {
  const names = (await fsp.readdir(ENGINE_GUIDE)).filter((n) => n.endsWith('.md')).sort()
  const files = await Promise.all(names.map(async (n) => [`${GUIDE_DIR}/${n}`, await fsp.readFile(path.join(ENGINE_GUIDE, n), 'utf8')]))
  const index = files.find(([name]) => name.endsWith('/README.md'))
  if (!index) throw new Error('docs/README.md is missing from the engine.')
  if (!fs.existsSync(path.join(gameDir, ENGINE_AGENTS_FILE))) {
    await seedGameFile(gameDir, GAME_AGENTS_FILE, `# Working on this game

Read [Lucarne's engine instructions](${ENGINE_AGENTS_FILE}) before changing the game.
They lead to the guide and the exact API this game runs on. Add game-specific instructions here.
`)
    await seedGameFile(gameDir, GAME_CLAUDE_FILE, `@${GAME_AGENTS_FILE}\n`)
  }
  const docsPrefix = path.posix.relative(path.posix.dirname(ENGINE_AGENTS_FILE), GUIDE_DIR)
  const linked = index[1].replace(/\]\(([a-z-]+\.md)(#[^)]*)?\)/g, `](${docsPrefix}/$1$2)`)
  const rules = `<!-- Generated by Lucarne from the engine guide. -->
This game uses Lucarne ${ENGINE_PACKAGE.version}. Lucarne owns \`lucarne/\` and refreshes it at
startup. The game's own instructions live in \`${GAME_AGENTS_FILE}\` at the game root.

Use the [typed game API](${path.posix.basename(TYPES_FILE)}) and the [testing guide](${docsPrefix}/testing.md).
If the guide and types leave a question open, consult the [engine release source](${ENGINE_SOURCE})
or the local engine checkout if the game runs from one. If the documented API lacks a capability,
raise it as an engine change.

${linked}`
  await writeFiles(gameDir, [...files, [ENGINE_AGENTS_FILE, rules]])
  // A page the engine no longer has leaves the game's copy too.
  for (const n of await fsp.readdir(path.join(gameDir, GUIDE_DIR))) {
    if (!names.includes(n)) await fsp.rm(path.join(gameDir, GUIDE_DIR, n), { recursive: true, force: true })
  }
}

/** A game owns its root notes as soon as they exist, even if another start just created them. */
async function seedGameFile(gameDir, name, text) {
  try {
    await fsp.writeFile(path.join(gameDir, name), text, { flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
}

/** Writes each [path, text] into the game folder when it differs, whole (a temporary file renamed). */
async function writeFiles(gameDir, files) {
  for (const [name, text] of files) {
    const file = path.join(gameDir, name)
    const before = await fsp.readFile(file, 'utf8').catch(() => null)
    if (before === text) continue
    await fsp.mkdir(path.dirname(file), { recursive: true })
    const tmp = path.join(path.dirname(file), `.${path.basename(name)}.${randomUUID()}.tmp`)
    try {
      await fsp.writeFile(tmp, text)
      await replaceFile(tmp, file)
    } finally {
      await fsp.rm(tmp, { force: true })
    }
  }
}

/**
 * The tsc of the engine's TypeScript, run as it is: TypeScript 7 is a native program, in the
 * package of this platform (`@typescript/typescript-darwin-arm64`…), which the `tsc` command
 * of the `typescript` package only finds and starts. Starting it directly spares a Node process, and works inside
 * the app, where `process.execPath` is Electron, not Node.
 */
export function tscPath() {
  const fromTypescript = createRequire(createRequire(import.meta.url).resolve('typescript/package.json'))
  const pkg = fromTypescript.resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`)
  return path.join(path.dirname(pkg), 'lib', process.platform === 'win32' ? 'tsc.exe' : 'tsc')
}

/**
 * Type-checks the game folder with tsc. Resolves with its errors, `{ file, line, col, message }`
 * (none: []), the file relative to the game folder.
 */
export function typeCheck(gameDir) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(path.join(gameDir, TSCONFIG_FILE))) {
      reject(new Error(`${TSCONFIG_FILE} is missing from the game folder: \`lucarne dev\` writes it.`))
      return
    }
    execFile(tscPath(), ['-p', '.', '--pretty', 'false'], { cwd: gameDir, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const errors = parseTscOutput(String(stdout))
      // tsc exits with 1 or 2 when it found errors: those are the answer. Anything else failed.
      if (err && !errors.length) {
        reject(new Error(`tsc could not check the game: ${String(stderr || stdout || err.message).trim()}`))
        return
      }
      resolve(errors)
    })
  })
}

/** tsc's output (`file(line,col): error TS1234: message`, more lines indented under it) as errors. */
export function parseTscOutput(text) {
  const errors = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line)
    if (m) errors.push({ file: m[1].split(path.sep).join('/'), line: Number(m[2]), col: Number(m[3]), message: `${m[5]} (${m[4]})` })
    else if (/^\s+\S/.test(line) && errors.length) errors[errors.length - 1].message += `\n${line.trimEnd()}`
    else if (/^error (TS\d+): (.*)$/.test(line)) {
      const g = /^error (TS\d+): (.*)$/.exec(line)
      errors.push({ file: TSCONFIG_FILE, line: 1, col: 1, message: `${g[2]} (${g[1]})` })
    }
  }
  return errors
}
