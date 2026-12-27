// A game's icon in its apps (android.mjs, windows.mjs, mac.mjs, linux.mjs): the first frame of its sprite named
// `icon` (a fixed name, drawn in the editor), or none, when the app keeps Lucarne's.

import path from 'node:path'
import { readOrNull } from './files.mjs'
import { listFiles } from './gamefiles.mjs'
import { ICON_SPRITE, SPRITES_DIR } from './layout.mjs'
import { decodePng } from './png.mjs'

/**
 * The first frame of the game's sprite `icon`: { width, height, data } (RGBA, straight), or
 * null when the game has none.
 */
export async function iconFrame(gameDir) {
  // In a group of the board or not (layout.mjs).
  const file = (await listFiles(gameDir, SPRITES_DIR)).find((n) => path.posix.basename(n) === `${ICON_SPRITE}.png`) ?? `${ICON_SPRITE}.png`
  const base = path.join(gameDir, SPRITES_DIR, file.slice(0, -4))
  const png = await readOrNull(`${base}.png`)
  if (!png) return null
  let sheet, meta
  try {
    sheet = decodePng(png)
    meta = JSON.parse((await readOrNull(`${base}.json`))?.toString('utf8') ?? '{}')
  } catch (err) {
    throw new Error(`The app's icon, the sprite "${ICON_SPRITE}", could not be read: ${err.message}`)
  }
  const width = Math.min(meta.frameWidth ?? sheet.width, sheet.width)
  const height = Math.min(meta.frameHeight ?? sheet.height, sheet.height)
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) sheet.data.copy(data, y * width * 4, y * sheet.width * 4, (y * sheet.width + width) * 4)
  return { width, height, data }
}

/**
 * The frame in the middle of a square picture `side` pixels wide, see-through around it: drawn
 * larger by a whole number so that its pixels stay sharp, or, when it does not fit, smaller,
 * one of its pixels for each.
 */
export function iconPicture(frame, side) {
  const big = Math.max(frame.width, frame.height)
  const scale = big <= side ? Math.floor(side / big) : side / big
  const width = Math.max(1, Math.round(frame.width * scale))
  const height = Math.max(1, Math.round(frame.height * scale))
  const left = Math.floor((side - width) / 2)
  const top = Math.floor((side - height) / 2)
  const data = Buffer.alloc(side * side * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (Math.min(frame.height - 1, Math.floor(y / scale)) * frame.width + Math.min(frame.width - 1, Math.floor(x / scale))) * 4
      frame.data.copy(data, ((top + y) * side + left + x) * 4, from, from + 4)
    }
  }
  return { width: side, height: side, data }
}

/** A picture made smaller: each pixel the average of those it covers, weighted by how opaque. */
export function smaller({ width, height, data }, side) {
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
