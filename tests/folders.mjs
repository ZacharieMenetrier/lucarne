// Folders on disk, for the tests that need real files (a build, the file server, an app made of a
// game). Import it and make as many as a test needs: every one is removed after the test.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach } from 'vitest'

const made = []
const removeAll = () => made.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
afterEach(removeAll)
// Once more at the end: a build a test left running writes its folder again.
afterAll(removeAll)

/** Writes these files (by path in `dir`) and the folders they are in. */
export function writeFiles(dir, files) {
  for (const [file, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), data)
  }
}

/** A new folder with these files, removed after the test: its path. */
export function newFolder(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-test-'))
  made.push(dir)
  writeFiles(dir, files)
  return dir
}
