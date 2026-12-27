// Builds the Mac player (mac/) into server/mac-player.zip, which every game's Mac app is made
// from (server/mac.mjs). The file is committed, so that nobody who makes a game, or works on the
// rest of the engine, needs a Mac or Xcode: only a change to mac/ does.
//
//   npm run mac
//
// Needs a Mac with Xcode or its Command Line Tools (`xcode-select --install`). One program for
// both of a Mac's processors, Apple Silicon and Intel. The whole app is signed here by codesign,
// around an empty game: the build of a game only writes over what changes.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLAYER_ID, PLAYER_ZIP, icnsOf } from '../server/mac.mjs'
import { filesUnder } from '../server/files.mjs'
import { decodePng } from '../server/png.mjs'
import { zipOf } from '../server/zip.mjs'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'mac')
const info = fs.readFileSync(path.join(source, 'Info.plist'))
/** The first macOS it runs on: said once, in Info.plist. */
const [, system] = /<key>LSMinimumSystemVersion<\/key>\s*<string>([\d.]+)</.exec(info)

const run = (program, ...args) => execFileSync(program, args, { stdio: 'inherit' })
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-mac-'))
try {
  const programs = ['arm64', 'x86_64'].map((processor) => {
    const out = path.join(work, processor)
    run('xcrun', 'swiftc', '-Osize', '-swift-version', '5', '-target', `${processor}-apple-macos${system}`, path.join(source, 'player.swift'), '-o', out)
    run('xcrun', 'strip', out)
    return out
  })
  const app = path.join(work, 'Player.app')
  for (const dir of ['MacOS', 'Resources']) fs.mkdirSync(path.join(app, 'Contents', dir), { recursive: true })
  run('xcrun', 'lipo', '-create', ...programs, '-output', path.join(app, 'Contents/MacOS/player'))
  fs.writeFileSync(path.join(app, 'Contents/Info.plist'), info)
  // The place of the game, never empty: an empty file's hash is no other file's to look for.
  fs.writeFileSync(path.join(app, 'Contents/Resources/game'), 'No game: this is the player alone.\n')
  fs.writeFileSync(path.join(app, 'Contents/Resources/icon.icns'), icnsOf(decodePng(fs.readFileSync(path.join(root, 'app', 'icon.png')))))
  run('codesign', '--force', '--sign', '-', '--identifier', PLAYER_ID, app)
  run('codesign', '--verify', '--strict', app)

  // Always the same date: the same source gives the same file, and no change to commit.
  const entries = (await filesUnder(app)).sort().map((file) => [file, fs.readFileSync(path.join(app, file)), file === 'Contents/MacOS/player'])
  fs.writeFileSync(PLAYER_ZIP, zipOf(entries, { date: new Date(2026, 0, 1) }))
  for (const [file, data] of entries) console.log(`${String(data.length).padStart(8)}  ${file}`)
  console.log(`wrote ${path.relative(root, PLAYER_ZIP)} (${Math.round(fs.statSync(PLAYER_ZIP).size / 1024)} KB)`)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
