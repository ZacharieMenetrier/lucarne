// Builds a game's code (actors/*.ts and code/) from files in memory, as `lucarne dev`
// builds it: game.js, as text. For the benchmarks (see biggame.ts).

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { gameBuilder } from '../server/build.mjs'

/** @param {Map<string, string | Uint8Array>} files */
export async function buildGameCode(files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lucarne-bench-'))
  try {
    for (const [p, content] of files) {
      if (!p.startsWith('actors/') && !p.startsWith('code/')) continue
      await fs.mkdir(path.join(dir, path.dirname(p)), { recursive: true })
      await fs.writeFile(path.join(dir, p), content)
    }
    const built = await gameBuilder(dir, { info() {}, error() {} }).build()
    if (!built.ok) throw new Error(built.error)
    return await fs.readFile(path.join(dir, 'game.js'), 'utf8')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}
