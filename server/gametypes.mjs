// The two files `lucarne dev` writes into a game folder, so that its code type-checks against
// the engine it runs on: tsconfig.json and lucarne.d.ts. They are written again each time the
// server starts (always matching the engine) and before each type check, never edited, and
// committed with the game, so an AI or an editor in a fresh clone type-checks without running
// anything.
//
// lucarne.d.ts is the engine's, with two things of the game's own: its tags and its layers
// (game.json, named in the image card's Boxes and Layers), so that `box('hrut')` or
// `layer: 'roof'` is a type error naming the ones there are.
//
// Then, after each build, `tsc` checks the game (TypeScript 7, the engine's own dependency): a
// game with a type error never plays (see build.mjs).

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SETTINGS_FILE, TSCONFIG_FILE, TYPES_FILE } from './layout.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
/** The game-facing API's types, made from runtime/index.ts (see scripts/dts.mjs). */
export const ENGINE_TYPES = path.resolve(here, '../runtime/lucarne.d.ts')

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
    paths: { lucarne: ['./lucarne.d.ts'] },
  },
  include: ['actors', 'services', 'code', 'lucarne.d.ts'],
}

/** The lines of the engine's lucarne.d.ts that the game's tags and layers replace. */
const TAG_TYPE = 'type Tag = string;'
const LAYER_TYPE = 'type Layer = string;'

/** The names of the game's tags, from game.json (as runtime/tags.ts reads it: "solid" when none). */
export async function gameTags(gameDir) {
  let raw = {}
  try {
    raw = JSON.parse(await fsp.readFile(path.join(gameDir, SETTINGS_FILE), 'utf8')) ?? {}
  } catch {
    // No game.json, or a broken one: the engine's defaults.
  }
  const word = /^[A-Za-z_][A-Za-z0-9_-]*$/
  const names = Array.isArray(raw.tags) ? raw.tags.slice(0, 32).filter((n) => typeof n === 'string' && word.test(n)) : []
  return names.length ? [...new Set(names)] : ['solid']
}

/** The names of the game's layers, from game.json (as runtime/layers.ts reads it: "main" when none). */
export async function gameLayers(gameDir) {
  let raw = {}
  try {
    raw = JSON.parse(await fsp.readFile(path.join(gameDir, SETTINGS_FILE), 'utf8')) ?? {}
  } catch {
    // No game.json, or a broken one: the engine's defaults.
  }
  const word = /^[A-Za-z_][A-Za-z0-9_-]*$/
  const names = Array.isArray(raw.layers) ? raw.layers.filter((n) => typeof n === 'string' && word.test(n)).slice(0, 16) : []
  return names.length ? [...new Set(names)] : ['main']
}

/** lucarne.d.ts for a game: the engine's, its `Tag` and `Layer` the game's names. */
export async function gameTypes(gameDir) {
  const engine = await fsp.readFile(ENGINE_TYPES, 'utf8')
  for (const line of [TAG_TYPE, LAYER_TYPE]) if (!engine.includes(line)) throw new Error(`runtime/lucarne.d.ts has no "${line}": run npm run dts.`)
  const union = (names) => names.map((t) => JSON.stringify(t).replace(/"/g, "'")).join(' | ')
  const [tags, layers] = await Promise.all([gameTags(gameDir), gameLayers(gameDir)])
  return engine.replace(TAG_TYPE, `type Tag = ${union(tags)};`).replace(LAYER_TYPE, `type Layer = ${union(layers)};`)
}

/** Writes tsconfig.json and lucarne.d.ts into the game folder, when they differ from what they should be. */
export async function writeGameTypes(gameDir) {
  const files = [
    [TSCONFIG_FILE, `${JSON.stringify(TSCONFIG, null, 2)}\n`],
    [TYPES_FILE, await gameTypes(gameDir)],
  ]
  for (const [name, text] of files) {
    const file = path.join(gameDir, name)
    const before = await fsp.readFile(file, 'utf8').catch(() => null)
    if (before === text) continue
    const tmp = path.join(gameDir, `.${name}.${process.pid}.tmp`)
    await fsp.writeFile(tmp, text)
    await fsp.rename(tmp, file)
  }
}

/** The tsc of the engine's TypeScript: its JavaScript launcher, run with node. */
export function tscPath() {
  const require = createRequire(import.meta.url)
  return path.join(path.dirname(require.resolve('typescript/package.json')), 'bin', 'tsc')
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
    execFile(process.execPath, [tscPath(), '-p', '.', '--pretty', 'false'], { cwd: gameDir, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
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
