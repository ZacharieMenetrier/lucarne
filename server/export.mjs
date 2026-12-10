// A game's web build: build/<folder>.zip in the game folder, a page that plays the game and
// nothing else, for itch.io (an HTML game: upload the zip, played in the browser) or any
// static host. Made on the Mac by the Build page (POST /__lucarne/export), each build
// replacing the one before.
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
// Play is. The zip is written whole and then renamed, so build/ never holds half a build.

import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import { BOARD_FILE, EDITOR_FILES, EDITOR_FOLDERS, GAME_CODE_FILE, isEditorFile } from './layout.mjs'

/** Where builds go in the game folder: a fixed place, never set by a game. */
export const BUILD_DIR = 'build'

const editorRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../editor')

/** The build's path in the game folder: named after the folder, as an upload is known by it. */
export function buildPath(gameDir) {
  return `${BUILD_DIR}/${path.basename(gameDir)}.zip`
}

/** The last build: its path, its size and when it was made, or null if there is none. */
export async function lastBuild(gameDir) {
  const rel = buildPath(gameDir)
  const stat = await fs.stat(path.join(gameDir, rel)).catch(() => null)
  return stat ? { path: rel, size: stat.size, time: stat.mtimeMs } : null
}

/**
 * Shows the last build in the system's file manager, selected where it can be: what goes on
 * itch.io. False when there is none.
 */
export async function revealBuild(gameDir) {
  const abs = path.join(gameDir, buildPath(gameDir))
  if (!(await isFile(abs))) return false
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', ['-R', abs]]
    : process.platform === 'win32' ? ['explorer', [`/select,${abs}`]]
    : ['xdg-open', [path.dirname(abs)]]
  // explorer exits with 1 even when it opened the folder: its exit code says nothing.
  await new Promise((resolve, reject) => execFile(cmd, args, (err) => (err && process.platform !== 'win32' ? reject(err) : resolve())))
  return true
}

/**
 * Builds the game (game.js first, with `builder`, see build.mjs) and writes its zip.
 * → { ok: true, path, size, time } | { ok: false, error, typeErrors? }
 */
export async function exportGame(gameDir, builder) {
  const code = await builder.build()
  if (code.missing) return { ok: false, error: 'The game has no code yet: write an actor in actors/ first.' }
  if (!code.ok) return { ok: false, error: `The game's code does not build:\n\n${code.error}` }
  if (code.typeErrors?.length) return { ok: false, error: 'Fix the type errors first:', typeErrors: code.typeErrors }

  const entries = [...(await playerFiles(gameDir)), ...(await gameFiles(gameDir))]
  const zip = zipOf(entries)
  const rel = buildPath(gameDir)
  const out = path.join(gameDir, rel)
  await fs.mkdir(path.dirname(out), { recursive: true })
  // build/ holds builds, not the game: it keeps itself out of git, with no line in the game's own
  // .gitignore to remember.
  await fs.writeFile(path.join(path.dirname(out), '.gitignore'), '*\n')
  const tmp = path.join(path.dirname(out), `.${path.basename(out)}.${process.pid}.tmp`)
  await fs.writeFile(tmp, zip)
  await fs.rename(tmp, out)
  return { ok: true, ...(await lastBuild(gameDir)) }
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

// ---------------------------------------------------------------------------
// Zip

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data) {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** The DOS time and date of a zip entry: the build's own time, the same for every file. */
function dosTime(date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

/**
 * A zip of `entries` ([path, bytes], paths with "/"): each file deflated, or stored when that
 * is no smaller (PNGs, already compressed).
 */
export function zipOf(entries, date = new Date()) {
  const { time, date: day } = dosTime(date)
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name, 'utf8')
    const deflated = zlib.deflateRawSync(data, { level: 9 })
    const stored = deflated.length >= data.length
    const body = stored ? data : deflated
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed: 2.0
    local.writeUInt16LE(0x0800, 6) // names in UTF-8
    local.writeUInt16LE(stored ? 0 : 8, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(day, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBytes, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4) // made by: 2.0
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(stored ? 0 : 8, 10)
    central.writeUInt16LE(time, 12)
    central.writeUInt16LE(day, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBytes)
    offset += local.length + nameBytes.length + body.length
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}
