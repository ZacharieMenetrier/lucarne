// Builds the Windows player (windows/) into server/windows-player.exe, which every game's Windows
// app is made from (server/windows.mjs). The file is committed, so that nobody who makes a game,
// or works on the rest of the engine, needs Rust: only a change to windows/ does.
//
//   npm run windows
//
// Needs Rust (rustup, with the target x86_64-pc-windows-msvc) and, on Windows, the Visual Studio
// Build Tools (C++), which Rust's installer asks for. The player's icon is Lucarne's
// (app/icon.png), each size an uncompressed picture, so that a game's can be drawn in its place.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from '../server/png.mjs'
import { PLAYER_EXE, iconBitmap } from '../server/windows.mjs'

/** The sizes Windows draws a program's icon at: lists, the title bar, the desktop, large views. */
const SIZES = [16, 24, 32, 48, 64, 256]
const TARGET = 'x86_64-pc-windows-msvc'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'windows')

/** A picture made smaller: each pixel the average of those it covers, weighted by how opaque. */
function smaller({ width, height, data }, side) {
  const out = Buffer.alloc(side * side * 4)
  const step = width / side
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const sum = [0, 0, 0, 0]
      let count = 0
      for (let sy = Math.floor(y * step); sy < Math.floor((y + 1) * step); sy++) {
        for (let sx = Math.floor(x * step); sx < Math.floor((x + 1) * step); sx++) {
          const at = (sy * width + sx) * 4
          const alpha = data[at + 3]
          for (let c = 0; c < 3; c++) sum[c] += data[at + c] * alpha
          sum[3] += alpha
          count++
        }
      }
      const at = (y * side + x) * 4
      for (let c = 0; c < 3; c++) out[at + c] = sum[3] ? Math.round(sum[c] / sum[3]) : 0
      out[at + 3] = Math.round(sum[3] / count)
    }
  }
  return { width: side, height: side, data: out }
}

/** An ICO of uncompressed pictures, one per size. */
function ico(pictures) {
  const bitmaps = pictures.map(iconBitmap)
  const head = Buffer.alloc(6 + 16 * pictures.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(pictures.length, 4)
  let offset = head.length
  pictures.forEach(({ width }, i) => {
    const e = 6 + 16 * i
    head.writeUInt8(width >= 256 ? 0 : width, e)
    head.writeUInt8(width >= 256 ? 0 : width, e + 1)
    head.writeUInt16LE(1, e + 4)
    head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(bitmaps[i].length, e + 8)
    head.writeUInt32LE(offset, e + 12)
    offset += bitmaps[i].length
  })
  return Buffer.concat([head, ...bitmaps])
}

const logo = decodePng(fs.readFileSync(path.join(root, 'app', 'icon.png')))
fs.mkdirSync(path.join(source, 'target'), { recursive: true })
fs.writeFileSync(path.join(source, 'target', 'player.ico'), ico(SIZES.map((side) => smaller(logo, side))))

execFileSync('cargo', ['build', '--release', '--locked', '--target', TARGET], { cwd: source, stdio: 'inherit' })
fs.copyFileSync(path.join(source, 'target', TARGET, 'release', 'lucarne-player.exe'), PLAYER_EXE)
console.log(`wrote ${path.relative(root, PLAYER_EXE)} (${Math.round(fs.statSync(PLAYER_EXE).size / 1024)} KB)`)
