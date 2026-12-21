// A game's web build: build/<folder>.zip in the game folder, a page that plays the game and
// nothing else, for itch.io (an HTML game: upload the zip, played in the browser) or any
// static host; its Android app, build/<folder>.apk, and its Windows app, build/<folder>.exe,
// which hold the same files (see android.mjs, windows.mjs). The Build page makes one platform at a time (POST /__lucarne/export), each replacing
// the one before. The zip:
//
//   index.html        the player (editor/player.html and editor/src/play/player.ts), with the
//   assets/…          engine and the engine's instruments, bundled by Vite
//   game/files.json   the game's name, and its files by folder
//   game/…            the game's files as they are in the game folder: game.json,
//                     palette.json, game.js, sprites/, tiles/, fonts/, maps/, instruments/,
//                     songs/, sounds/ (board.json is the editor's alone)
//
// The game's files are copied as they are, not converted: the player reads them the way the
// editor does (gamedata.ts), so a build plays what Play plays. The game's code is built and
// type-checked first, and a build is refused while it does not build or has type errors, as
// Play is. Each file is written whole and then renamed, once all are
// made, so build/ never holds half a build.

import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { androidApp, keyPath } from './android.mjs'
import { BOARD_FILE, EDITOR_FILES, EDITOR_FOLDERS, GAME_CODE_FILE, isEditorFile } from './layout.mjs'
import { windowsApp } from './windows.mjs'
import { zipOf } from './zip.mjs'

/** Where builds go in the game folder: a fixed place, never set by a game. */
export const BUILD_DIR = 'build'

/** What a game is built into, by ending: its web build, its Android app and its Windows app. */
export const BUILD_KINDS = ['zip', 'apk', 'exe']

const editorRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../editor')

/** A build's path in the game folder: named after the folder, as an upload is known by it. */
export function buildPath(gameDir, kind) {
  return `${BUILD_DIR}/${path.basename(gameDir)}.${kind}`
}

/**
 * The last builds, by ending: { zip, apk, exe }, each its path, its size and when it was made, or
 * null if there is none; the app's also says where its key is (in `keys`, see android.mjs).
 */
export async function lastBuild(gameDir, keys) {
  const [zip, apk, exe] = await Promise.all(BUILD_KINDS.map(async (kind) => {
    const rel = buildPath(gameDir, kind)
    const stat = await fs.stat(path.join(gameDir, rel)).catch(() => null)
    return stat && { path: rel, size: stat.size, time: stat.mtimeMs }
  }))
  return { zip, apk: apk && { ...apk, key: keyPath(gameDir, keys) }, exe }
}

/**
 * Shows the selected build in the system's file manager, selected where it can be. False when
 * there is none.
 */
export async function revealBuild(gameDir, kind) {
  const built = (await lastBuild(gameDir))[kind]
  if (!built) return false
  const abs = path.join(gameDir, built.path)
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', ['-R', abs]]
    : process.platform === 'win32' ? ['explorer', [`/select,${abs}`]]
    : ['xdg-open', [path.dirname(abs)]]
  // explorer exits with 1 even when it opened the folder: its exit code says nothing.
  await new Promise((resolve, reject) => execFile(cmd, args, (err) => (err && process.platform !== 'win32' ? reject(err) : resolve())))
  return true
}

/**
 * Builds the game (game.js first, with `builder`, see build.mjs) into each of `kinds`: its zip,
 * its Android app, signed with its key in `keys` (the person's own folder, but in tests), its
 * Windows app. The ones not asked for stay as they were.
 * → { ok: true, zip, apk, exe } (see `lastBuild`) | { ok: false, error, typeErrors? }
 */
export async function exportGame(gameDir, builder, kinds, keys) {
  const code = await builder.build()
  if (code.missing) return { ok: false, error: 'The game has no code yet: write an actor in actors/ first.' }
  if (!code.ok) return { ok: false, error: `The game's code does not build:\n\n${code.error}` }
  if (code.typeErrors?.length) return { ok: false, error: 'Fix the type errors first:', typeErrors: code.typeErrors }

  const entries = [...(await playerFiles(gameDir)), ...(await gameFiles(gameDir))]
  const made = []
  const make = { zip: () => zipOf(entries), apk: () => androidApp(gameDir, entries, keys), exe: () => windowsApp(gameDir, entries) }
  for (const kind of kinds) made.push([buildPath(gameDir, kind), await make[kind]()])
  const dir = path.join(gameDir, BUILD_DIR)
  await fs.mkdir(dir, { recursive: true })
  // build/ holds builds, not the game: it keeps itself out of git, with no line in the game's own
  // .gitignore to remember.
  await fs.writeFile(path.join(dir, '.gitignore'), '*\n')
  for (const [rel, data] of made) {
    const out = path.join(gameDir, rel)
    const tmp = path.join(dir, `.${path.basename(out)}.${process.pid}.tmp`)
    await fs.writeFile(tmp, data)
    await fs.rename(tmp, out)
  }
  return { ok: true, ...(await lastBuild(gameDir, keys)) }
}

/**
 * The player, bundled by Vite with the engine as it is now: index.html and assets/. Bundled
 * at each build rather than once, as the engine changes while it is worked on.
 */
async function playerFiles(gameDir) {
  const { build } = await import('vite')
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lucarne-build-'))
  try {
    await build({
      configFile: false,
      root: editorRoot,
      base: './',
      // The editor's icons and service worker are the editor's, not the game's.
      publicDir: false,
      logLevel: 'silent',
      build: {
        outDir,
        emptyOutDir: true,
        reportCompressedSize: false,
        rolldownOptions: { input: path.join(editorRoot, 'player.html') },
      },
    })
    const files = []
    for (const rel of await walk(outDir)) {
      let data = await fs.readFile(path.join(outDir, rel))
      if (rel === 'player.html') {
        data = Buffer.from(data.toString('utf8').replace('<title>Lucarne</title>', `<title>${escapeHtml(path.basename(gameDir))}</title>`))
        files.push(['index.html', data])
      } else files.push([rel, data])
    }
    return files
  } finally {
    await fs.rm(outDir, { recursive: true, force: true })
  }
}

/** The game's files, under game/, and game/files.json, which lists them. */
async function gameFiles(gameDir) {
  const listed = {}
  const files = []
  const add = async (dir, name) => {
    const rel = dir ? `${dir}/${name}` : name
    files.push([`game/${rel}`, await fs.readFile(path.join(gameDir, rel))])
    ;(listed[dir] ??= []).push(name)
  }
  for (const name of [...EDITOR_FILES.filter((f) => f !== BOARD_FILE), GAME_CODE_FILE]) {
    if (await isFile(path.join(gameDir, name))) await add('', name)
  }
  for (const dir of Object.keys(EDITOR_FOLDERS)) {
    const names = (await fs.readdir(path.join(gameDir, dir), { withFileTypes: true }).catch(() => []))
      .filter((e) => e.isFile() && isEditorFile(`${dir}/${e.name}`))
      .map((e) => e.name)
      .sort()
    for (const name of names) await add(dir, name)
  }
  const manifest = { name: path.basename(gameDir), files: listed }
  files.push(['game/files.json', Buffer.from(JSON.stringify(manifest))])
  return files
}

async function isFile(abs) {
  return (await fs.stat(abs).catch(() => null))?.isFile() ?? false
}

/** Every file under `root`, relative to it with "/", sorted. */
async function walk(root, dir = '') {
  const out = []
  for (const e of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await walk(root, rel)))
    else if (e.isFile()) out.push(rel)
  }
  return out.sort()
}

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
}
