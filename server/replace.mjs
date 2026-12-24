// Puts a finished temporary file in the place of another in one step, so that whoever reads it
// (the editor, git, Vite's watcher, a person) sees the old file or the new one, never half of one.
//
// On Windows a rename over a file fails (EPERM, EACCES or EBUSY) while another program holds that
// file open for a moment: an antivirus or the search indexer scanning what was just written, an
// editor reading it. That passes within milliseconds, so the rename is tried again, waiting a
// little longer each time, for up to RETRY_MS before the error is the caller's (as graceful-fs
// does). Elsewhere a rename over an open file always works, and those errors are real ones.
import fs from 'node:fs/promises'

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])
/** Long enough for a scan of a large build (an app is megabytes), short enough to fail visibly. */
const RETRY_MS = 3000

/** Renames `tmp` to `file`, replacing it. */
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
