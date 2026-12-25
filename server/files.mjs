// Reading and writing files, as every part of the server does it. A file is written whole: a hidden
// temporary file next to it, then put in its place in one step, so that whoever reads it (the
// editor, git, Vite's watcher, a person) sees the old file or the new one, never half of one.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])
/** Long enough for a scan of a large build (an app is megabytes), short enough to fail visibly. */
const RETRY_MS = 3000

/**
 * Renames `tmp` to `file`, replacing it.
 *
 * On Windows a rename over a file fails (EPERM, EACCES or EBUSY) while another program holds that
 * file open for a moment: an antivirus or the search indexer scanning what was just written, an
 * editor reading it. That passes within milliseconds, so the rename is tried again, waiting a
 * little longer each time, for up to RETRY_MS before the error is the caller's (as graceful-fs
 * does). Elsewhere a rename over an open file always works, and those errors are real ones.
 */
export async function replaceFile(tmp, file) {
  const start = Date.now()
  for (let delay = 10; ; delay = Math.min(delay * 2, 200)) {
    try {
      return await fs.rename(tmp, file)
    } catch (error) {
      if (process.platform !== 'win32' || !BUSY.has(error.code) || Date.now() - start >= RETRY_MS) throw error
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}

/** Writes `file` whole, and its folder when there is none. `mode`: who may read and run it. */
export async function writeWhole(file, data, mode) {
  const folder = path.dirname(file)
  const tmp = path.join(folder, `.${path.basename(file)}.${randomUUID()}.tmp`)
  const write = async () => {
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(tmp, data, { mode })
  }
  try {
    // Its folder can go as it is written, a group's with its last file (fs-plugin.mjs): made again.
    await write().catch((err) => {
      if (err.code !== 'ENOENT') throw err
      return write()
    })
    await replaceFile(tmp, file)
  } finally {
    await fs.rm(tmp, { force: true })
  }
}

/** A file's bytes, or null when there is none. */
export async function readOrNull(file) {
  try {
    return await fs.readFile(file)
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

/** Every file under a folder, at any depth, relative to it with "/", sorted; hidden ones left out, none when there is no folder. */
export async function filesUnder(folder) {
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(folder, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .filter((p) => !p.split('/').some((part) => part.startsWith('.')))
    .sort()
}
