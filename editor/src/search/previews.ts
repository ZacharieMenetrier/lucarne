// The small picture of each thing the search (⌘P) finds, all in a box of one size, so that every
// row is as high as the others: an image as it is drawn, a map in miniature, a song's notes, an
// instrument's wave, the first lines of a file.

import type { Bitmap } from '../bitmap'
import { h } from '../dialog'
import type { GameMap } from '../map'
import { instrumentColor } from '../music/songgrid'
import { toImageData } from '../png'
import type { Sprite } from '../sprite'
import { drawMap } from '../store/mapart'
import type { LayerSettings } from '../../../runtime/layers'
import { noteEnd, songSteps, type Song } from '../../../runtime/sound/sound'
import { tellingLines } from './search'

/** The box, in CSS pixels: wide, as maps, songs and lines of code are (style.css has it too). */
const WIDTH = 64
const HEIGHT = 40
/** Kept around an image, in CSS pixels. */
const EDGE = 2

interface Box {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  /** Its size and its edge in the screen's own pixels, and how many make a CSS pixel. */
  w: number
  h: number
  edge: number
  dpr: number
}

function box(): Box {
  const dpr = window.devicePixelRatio || 1
  const canvas = h('canvas', { width: Math.round(WIDTH * dpr), height: Math.round(HEIGHT * dpr) })
  return { canvas, ctx: canvas.getContext('2d')!, w: canvas.width, h: canvas.height, edge: Math.round(EDGE * dpr), dpr }
}

type Picture = HTMLCanvasElement | OffscreenCanvas

function canvasOf(bmp: Bitmap): HTMLCanvasElement {
  const c = h('canvas', { width: bmp.width, height: bmp.height })
  c.getContext('2d')!.putImageData(toImageData(bmp), 0, 0)
  return c
}

/** A picture whole, in the middle: larger by whole pixels only, so that they stay square, or smaller. */
export function fitted(picture: Picture): HTMLCanvasElement {
  const { canvas, ctx, w, h: height, edge } = box()
  const room = Math.min((w - 2 * edge) / picture.width, (height - 2 * edge) / picture.height)
  const scale = room >= 1 ? Math.floor(room) : room
  const pw = Math.max(1, Math.round(picture.width * scale))
  const ph = Math.max(1, Math.round(picture.height * scale))
  ctx.imageSmoothingEnabled = scale < 1
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(picture, Math.round((w - pw) / 2), Math.round((height - ph) / 2), pw, ph)
  return canvas
}

/** An image with see-through pixels: over the checkerboard, as in the lists (`thumb` in style.css). */
export function artPreview(picture: Picture): HTMLCanvasElement {
  const canvas = fitted(picture)
  canvas.className = 'thumb'
  return canvas
}

export const spritePreview = (sprite: Sprite) => artPreview(canvasOf(sprite.frames[0]))

/** Is there something to see in it? A shader that fills with a color it is given draws nothing alone. */
export function isBlank(canvas: HTMLCanvasElement): boolean {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 3; i < data.length; i += 4) if (data[i] > 32) return false
  return true
}

/** A tileset across the whole box, from its top: whole, a tall one would be a thin line. */
export function tilesetPreview(tileset: Sprite): HTMLCanvasElement {
  const sheet = canvasOf(tileset.frames[0])
  const { canvas, ctx, w, h: height } = box()
  const scale = w / sheet.width
  const drawn = sheet.height * scale
  ctx.imageSmoothingEnabled = scale < 1
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(sheet, 0, Math.max(0, Math.round((height - drawn) / 2)), w, drawn)
  canvas.className = 'thumb'
  return canvas
}

/** The largest side a map is drawn at before it is made as small as the box, in pixels. */
const MAP_SIDE = 1024
/**
 * A map shows its top left when whole it would be a blur (more cells than this either way), or a
 * thin line (so many times wider than high, or higher than wide).
 */
const MAP_CELLS = 160
const MAP_WIDER = 2.5
const MAP_HIGHER = 1.5

export function mapPreview(map: GameMap, art: ReadonlyMap<string, Sprite>, tileSize: number, layers: LayerSettings): HTMLCanvasElement {
  const shown = topLeft(map, Math.min(MAP_CELLS, Math.ceil(map.height * MAP_WIDER)), Math.min(MAP_CELLS, Math.ceil(map.width * MAP_HIGHER)))
  // Tiles of a whole number of pixels, so that no line shows between them.
  const tile = Math.max(1, Math.min(tileSize, Math.floor(MAP_SIDE / Math.max(shown.width, shown.height))))
  const large = h('canvas', { width: shown.width * tile, height: shown.height * tile })
  const ctx = large.getContext('2d')!
  // Its shape shows where it has no tiles, faintly.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
  ctx.fillRect(0, 0, large.width, large.height)
  ctx.imageSmoothingEnabled = false
  ctx.scale(tile / tileSize, tile / tileSize)
  drawMap(ctx, shown, art, tileSize, layers)
  return fitted(large)
}

/** A map's cells from its top left, at most so many: the map itself when it holds no more. */
function topLeft(map: GameMap, columns: number, rows: number): GameMap {
  const width = Math.min(map.width, columns)
  const height = Math.min(map.height, rows)
  if (width === map.width && height === map.height) return map
  const planes = map.planes.map((plane) => {
    const out = new Uint32Array(width * height)
    for (let row = 0; row < height; row++) out.set(plane.subarray(row * map.width, row * map.width + width), row * width)
    return out
  })
  return { ...map, width, height, planes }
}

/** The fewest rows a song's notes are spread over: a few notes are not a few large blocks. */
const SONG_ROWS = 24

/** A song's notes, each instrument in its color as on the Music page, the drums under them. */
export function songPreview(song: Song): HTMLCanvasElement {
  const { canvas, ctx, w, h: height, edge, dpr } = box()
  const steps = Math.max(16, songSteps(song))
  const pitches = song.instruments.flatMap((p) => p.notes.flatMap((n) => n.pitch ?? []))
  const drums = song.instruments.filter((p) => p.notes.some((n) => n.pitch === null))
  const top = pitches.reduce((a, b) => Math.max(a, b), 0)
  const range = pitches.length ? top - pitches.reduce((a, b) => Math.min(a, b), Infinity) + 1 : 0
  const rows = Math.max(SONG_ROWS, range + drums.length)
  const above = (rows - range - drums.length) / 2
  const row = (height - 2 * edge) / rows
  const step = (w - 2 * edge) / steps
  song.instruments.forEach((part, i) => {
    ctx.fillStyle = instrumentColor(i)
    for (const n of part.notes) {
      const y = above + (n.pitch === null ? range + drums.indexOf(part) : top - n.pitch)
      ctx.fillRect(edge + n.step * step, edge + y * row, Math.max(dpr / 2, (noteEnd(n) - n.step) * step - dpr / 2), Math.max(dpr, row))
    }
  })
  return canvas
}

/** An instrument's recording, as a wave. */
export function wavePreview(data: Float32Array): HTMLCanvasElement {
  const { canvas, ctx, w, h: height, edge, dpr } = box()
  const bar = Math.max(1, Math.round(dpr))
  const bars = Math.floor((w - 2 * edge) / (2 * bar))
  const peaks = Array.from({ length: bars }, (_, i) => {
    let peak = 0
    for (let s = Math.floor((i * data.length) / bars); s < ((i + 1) * data.length) / bars; s++) peak = Math.max(peak, Math.abs(data[s]))
    return peak
  })
  const loudest = Math.max(...peaks) || 1
  ctx.fillStyle = instrumentColor(0)
  peaks.forEach((peak, i) => {
    const size = Math.max(bar, (peak / loudest) * (height - 2 * edge))
    ctx.fillRect(edge + i * 2 * bar, (height - size) / 2, bar, size)
  })
  return canvas
}

/** The lines shown of a file, and their height in CSS pixels. */
const LINES = 6
const LINE = 6

/** The first lines of a file, its comments fainter than its code. */
export function textPreview(text: string): HTMLCanvasElement {
  const { canvas, ctx, dpr } = box()
  ctx.font = `${5 * dpr}px ui-monospace, 'SF Mono', Menlo, monospace`
  ctx.textBaseline = 'middle'
  tellingLines(text, LINES).forEach((line, i) => {
    ctx.fillStyle = /^\s*(\/\/|\/?\*)/.test(line) ? '#8f8f8f' : '#d8d8de'
    ctx.fillText(line.slice(0, 40), 4 * dpr, (EDGE + (i + 0.5) * LINE) * dpr)
  })
  return canvas
}
