// Makes runtime/lucarne.d.ts: the types of what a game imports from 'lucarne' (runtime/index.ts),
// in one file, and nothing else. `lucarne dev` copies it into every game folder (see
// server/gametypes.mjs), where tsc checks the game against it.
//
//   node scripts/dts.mjs           writes runtime/lucarne.d.ts
//   node scripts/dts.mjs --check   fails when it is not up to date (a test runs it)
//
// tsc writes the declarations of the runtime (members marked @internal left out), then
// rolldown-plugin-dts bundles them from index.d.ts. The game's types have no DOM: a public
// signature that names one (CanvasImageSource…) is refused, since a game type-checks without it.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
import { dts } from 'rolldown-plugin-dts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(root, 'runtime', 'lucarne.d.ts')
const HEADER = `// The types of Lucarne's runtime, as a game imports it ('lucarne'). Written by \`lucarne dev\`:
// do not edit, it is written again each time it starts (made by scripts/dts.mjs in the engine).
`
/** DOM types a game's types must never name: the game's tsconfig has no DOM. */
const DOM = /\b(CanvasImageSource|HTMLCanvasElement|HTMLElement|OffscreenCanvas\w*|CanvasRenderingContext2D|ImageBitmap|ImageData|Window|Document|KeyboardEvent|Gamepad|AudioContext|AudioBuffer)\b/

/** The bundled declarations, as text. */
export async function makeTypes() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-dts-'))
  try {
    fs.writeFileSync(path.join(tmp, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        lib: ['ES2023', 'DOM', 'DOM.Iterable'],
        types: [],
        strict: true,
        declaration: true,
        emitDeclarationOnly: true,
        stripInternal: true,
        skipLibCheck: true,
        isolatedModules: true,
        rootDir: path.join(root, 'runtime'),
        outDir: path.join(tmp, 'out'),
        // runtime/render.ts imports its types as a game's copy does.
        paths: { lucarne: [path.join(root, 'runtime', 'index.ts')] },
      },
      files: [path.join(root, 'runtime', 'index.ts')],
    }))
    const require = createRequire(import.meta.url)
    const tsc = path.join(path.dirname(require.resolve('typescript/package.json')), 'bin', 'tsc')
    execFileSync(process.execPath, [tsc, '-p', path.join(tmp, 'tsconfig.json'), '--pretty', 'false'], { stdio: 'pipe' })
    const bundle = await rolldown({
      input: path.join(tmp, 'out', 'index.d.ts'),
      plugins: [dts({ dtsOnly: true, tsconfig: false, cwd: tmp, generator: 'oxc' })],
      logLevel: 'silent',
    })
    const { output } = await bundle.generate({ format: 'esm' })
    await bundle.close()
    const chunk = output.find((o) => o.type === 'chunk' && o.fileName.endsWith('.d.ts')) ?? output[0]
    const text = HEADER + chunk.code.replace(/\n*$/, '\n')
    const dom = DOM.exec(text)
    if (dom) throw new Error(`lucarne.d.ts names ${dom[1]}: a game has no DOM. Mark that member @internal, or give it a type of its own.`)
    return text
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = await makeTypes()
  if (process.argv.includes('--check')) {
    const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''
    if (now !== text) {
      console.error('runtime/lucarne.d.ts is not up to date: run `node scripts/dts.mjs`.')
      process.exit(1)
    }
  } else {
    fs.writeFileSync(OUT, text)
    console.log(`runtime/lucarne.d.ts written (${text.split('\n').length} lines)`)
  }
}
