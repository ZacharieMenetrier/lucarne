// Shows a file or a folder in the computer's own file browser.

import { execFile } from 'node:child_process'
import path from 'node:path'

/** Shows the file, selected in its folder. */
export function revealFile(abs) {
  return run(...(process.platform === 'darwin' ? ['open', ['-R', abs]]
    : process.platform === 'win32' ? ['explorer', [`/select,${abs}`]]
    : ['xdg-open', [path.dirname(abs)]]))
}

/** Opens the folder. */
export function openFolder(abs) {
  return run(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [abs])
}

function run(cmd, args) {
  // explorer exits with 1 even when it opened the folder: its exit code says nothing.
  return new Promise((resolve, reject) => execFile(cmd, args, (err) => (err && process.platform !== 'win32' ? reject(err) : resolve())))
}
