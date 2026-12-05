// The two files `lucarne dev` writes into a game folder, so that its code type-checks against
// the engine it runs on: tsconfig.json and lucarne.d.ts. They are written again each time the
// server starts (always matching the engine), never edited, and committed with the game, so an
// AI or an editor in a fresh clone type-checks without running anything.
//
// Then, after each build, `tsc` checks the game (TypeScript 7, the engine's own dependency): a
// game with a type error never plays (see build.mjs).

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TSCONFIG_FILE, TYPES_FILE } from './layout.mjs'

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

/** Writes tsconfig.json and lucarne.d.ts into the game folder, when they differ from the engine's. */
export async function writeGameTypes(gameDir) {
  const files = [
    [TSCONFIG_FILE, `${JSON.stringify(TSCONFIG, null, 2)}\n`],
    [TYPES_FILE, await fsp.readFile(ENGINE_TYPES, 'utf8')],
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
