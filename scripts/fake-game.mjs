#!/usr/bin/env node
// A game made up at the size the engine must hold: many maps, actors, sprites, sounds.
// What the benchmarks (tests/bench/) measure on, and what to open in the editor to feel it:
//
//   node scripts/fake-game.mjs "$TMPDIR/lucarne-big-game"             # 150 maps, 15,000 actors
//   node scripts/fake-game.mjs "$TMPDIR/lucarne-big-game" --maps 1000 --actors 20000 --sprites 3000
//   npm run dev -- "$TMPDIR/lucarne-big-game" --port 5174
//
// `fakeGame(options)` gives the files in memory, by path, for the benchmarks.

import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

/** Every option has the size of a large game: the numbers the engine is measured at. */
export const DEFAULTS = { maps: 150, actors: 15000, sprites: 60, sounds: 30, songs: 10, tileSize: 16 }

/** One map's size in tiles: 150 of them hold 768,000 cells. */
export const MAP_COLUMNS = 80
export const MAP_ROWS = 64

const PALETTE = ['#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57']

/** The same numbers every time: two runs make the same game. */
function random(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/** A PNG of RGBA pixels (a Uint32Array, 0xAABBGGRR as a canvas reads them). */
export function png(width, height, pixels) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    for (let x = 0; x < width; x++) {
      const p = pixels[y * width + x]
      const o = y * (width * 4 + 1) + 1 + x * 4
      raw[o] = p & 255
      raw[o + 1] = (p >>> 8) & 255
      raw[o + 2] = (p >>> 16) & 255
      raw[o + 3] = (p >>> 24) & 255
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(zlib.crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per channel
  header[9] = 6 // RGBA
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
}

function rgba(hex) {
  const n = parseInt(hex.slice(1), 16)
  return (0xff << 24) | ((n & 255) << 16) | (((n >> 8) & 255) << 8) | (n >> 16)
}

/** A blob of color in a frame, a little different on each frame: something to look at. */
function blob(w, h, frames, color, rnd) {
  const px = new Uint32Array(w * frames * h)
  for (let f = 0; f < frames; f++) {
    for (let y = 2; y < h; y++) {
      for (let x = 2; x < w - 2; x++) {
        const dx = (x - w / 2) / (w / 2)
        const dy = (y - h / 2 - f * 0.5) / (h / 2)
        if (dx * dx + dy * dy < 0.8 + rnd() * 0.1) px[y * w * frames + f * w + x] = rgba(color)
      }
    }
  }
  return px
}

const ACTORS = {
  hero: `import { Actor, camera, input, number, screen, sprite, wait, type Script } from 'lucarne'
import Coin from './coin'

export default class Hero extends Actor.with({ box: sprite('hero').box('solid'), speed: number(1.5) }) {
  create() {
    camera.follow(this)
    this.start(this.control())
  }

  *control(): Script {
    for (;;) {
      yield wait()
      this.move(input.x * this.speed, input.y * this.speed)
      for (const coin of this.touching(Coin)) coin.remove()
    }
  }

  draw() { screen.sprite(sprite('hero')) }
  preview() { this.draw() }
}
`,
  villager: `import { Actor, number, screen, sprite, text, time, wait, type Script } from 'lucarne'

export default class Villager extends Actor.with({ box: sprite('villager').box('solid'), speed: number(0.5), says: text() }) {
  #turn = 0

  create() { this.start(this.wander()) }

  *wander(): Script {
    for (;;) {
      yield wait()
      if (!this.move(Math.cos(this.#turn) * this.speed, Math.sin(this.#turn) * this.speed) || time.ticks % 120 === 0) this.#turn += 1.3
    }
  }

  draw() { screen.sprite(sprite('villager')) }
  preview() { this.draw() }
}
`,
  tree: `import { Actor, screen, sprite } from 'lucarne'

export default class Tree extends Actor.with({ box: sprite('tree').box('solid') }) {
  draw() { screen.sprite(sprite('tree')) }
  preview() { this.draw() }
}
`,
  // No script: whoever moves does the checking (the hero).
  coin: `import { Actor, number, screen, sprite } from 'lucarne'

export default class Coin extends Actor.with({ value: number(1) }) {
  draw() { screen.sprite(sprite('coin')) }
  preview() { this.draw() }
}
`,
}

const SERVICES = {
  game: `import { Service, screen } from 'lucarne'

export default class Game extends Service {
  draw() { screen.clear('#1a1c2c') }
}
`,
}

/** A placed actor's id, made up from the game's random numbers: 8 characters of base 36. */
function actorId(rnd) {
  let id = ''
  for (let i = 0; i < 8; i++) id += Math.floor(rnd() * 36).toString(36)
  return id
}

/** A sound drawn with a few pixels. */
function soundFile(rnd) {
  const pitch = Array.from({ length: 8 }, () => Math.floor(rnd() * 24))
  return `{ "instruments": { "retro": ${JSON.stringify(pitch)} } }\n`
}

function songFile(rnd) {
  const notes = Array.from({ length: 64 }, (_, i) => `[${i * 2}, "${'CDEFGAB'[Math.floor(rnd() * 7)]}4", 2]`)
  return `{\n  "instruments": {\n    "harp": [${notes.join(', ')}]\n  }\n}\n`
}

/**
 * The game's files, by path: text or bytes.
 * @param {Partial<typeof DEFAULTS>} options
 * @returns {Map<string, string | Uint8Array>}
 */
export function fakeGame(options = {}) {
  const o = { ...DEFAULTS, ...options }
  const rnd = random(1)
  const t = o.tileSize
  const files = new Map()
  files.set('game.json', `{ "columns": 20, "rows": 11, "tileSize": ${t} }\n`)
  files.set('palette.json', `${JSON.stringify(PALETTE)}\n`)

  // The actors' sprites, with their boxes, then plain ones to fill the board.
  const boxed = { hero: 3, villager: 9, tree: 6 }
  for (const [name, color] of [['hero', '#ffcd75'], ['villager', '#b13e53'], ['tree', '#38b764'], ['coin', '#ffcd75']]) {
    files.set(`sprites/${name}.png`, png(16 * 4, 16, blob(16, 16, 4, color, rnd)))
    const box = boxed[name] !== undefined ? `, "boxes": [{ "tag": 0, "x": 4, "y": 12, "width": 8, "height": 4 }]` : ''
    const frame = `{ "duration": 120${box} }`
    files.set(`sprites/${name}.json`, `{ "version": 1, "frameWidth": 16, "frameHeight": 16, "frames": [${[frame, frame, frame, frame].join(', ')}], "origin": { "x": 8, "y": 15 } }\n`)
  }
  for (let i = 0; i < o.sprites - 4; i++) {
    const w = 8 + Math.floor(rnd() * 4) * 8
    const h = 8 + Math.floor(rnd() * 4) * 8
    files.set(`sprites/thing-${i}.png`, png(w, h, blob(w, h, 1, PALETTE[i % 16], rnd)))
  }

  // One tileset of 8 × 4 tiles: the last row solid.
  const ts = new Uint32Array(8 * t * 4 * t)
  for (let y = 0; y < 4 * t; y++) for (let x = 0; x < 8 * t; x++) ts[y * 8 * t + x] = rgba(PALETTE[(Math.floor(x / t) + Math.floor(y / t) * 8) % 16])
  files.set('tiles/ground.png', png(8 * t, 4 * t, ts))
  const solid = Array.from({ length: 8 }, (_, c) => `    { "column": ${c}, "row": 3, "tag": 0, "x": 0, "y": 0, "width": ${t}, "height": ${t} }`)
  files.set('tiles/ground.json', `{\n  "version": 1,\n  "boxes": [\n${solid.join(',\n')}\n  ]\n}\n`)

  // The maps side by side, rows of 15: each one ground with walls around and a few inside,
  // and its share of the actors (the hero in the first map).
  const kinds = ['villager', 'villager', 'tree', 'coin']
  const perMap = Math.ceil(o.actors / o.maps)
  let placed = 0
  for (let m = 0; m < o.maps; m++) {
    const mx = (m % 15) * MAP_COLUMNS
    const my = Math.floor(m / 15) * MAP_ROWS
    const rows = []
    for (let y = 0; y < MAP_ROWS; y++) {
      const row = []
      for (let x = 0; x < MAP_COLUMNS; x++) {
        const wall = x === 0 || y === 0 || x === MAP_COLUMNS - 1 || y === MAP_ROWS - 1 || rnd() < 0.03
        row.push(wall ? `[0, ${Math.floor(rnd() * 8)}, 3]` : `[0, ${Math.floor(rnd() * 8)}, ${Math.floor(rnd() * 3)}]`)
      }
      rows.push(`    ${row.join(', ')}`)
    }
    const actors = []
    const count = Math.min(perMap, o.actors - placed)
    for (let i = 0; i < count; i++) {
      const kind = m === 0 && i === 0 ? 'hero' : kinds[Math.floor(rnd() * kinds.length)]
      const x = t * 2 + Math.floor(rnd() * (MAP_COLUMNS - 4) * t)
      const y = t * 2 + Math.floor(rnd() * (MAP_ROWS - 4) * t)
      actors.push(`    { "actor": "${kind}", "id": "${actorId(rnd)}", "x": ${x}, "y": ${y} }`)
    }
    placed += count
    const name = `map-${String(m).padStart(4, '0')}`
    files.set(
      `maps/${name}.json`,
      `{\n  "version": 1,\n  "x": ${mx}, "y": ${my}, "width": ${MAP_COLUMNS}, "height": ${MAP_ROWS},\n  "tilesets": ["ground"],\n  "cells": [\n${rows.join(',\n')}\n  ]${actors.length ? `,\n  "actors": [\n${actors.join(',\n')}\n  ]` : ''}\n}\n`,
    )
  }

  for (const [name, code] of Object.entries(ACTORS)) files.set(`actors/${name}.ts`, code)
  for (const [name, code] of Object.entries(SERVICES)) files.set(`services/${name}.ts`, code)
  for (let i = 0; i < o.sounds; i++) files.set(`sounds/sound-${i}.json`, soundFile(rnd))
  for (let i = 0; i < o.songs; i++) files.set(`songs/song-${i}.json`, songFile(rnd))
  return files
}

/** Writes the game into `dir` (emptied first: it is made up, nothing in it is kept). */
export async function writeFakeGame(dir, options = {}) {
  await fs.rm(dir, { recursive: true, force: true })
  for (const [rel, content] of fakeGame(options)) {
    const file = path.join(dir, rel)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, content)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const dir = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
  if (!dir) {
    console.error('Usage: node scripts/fake-game.mjs <folder> [--maps 150] [--actors 15000] [--sprites 60] [--sounds 30] [--songs 10]')
    process.exit(1)
  }
  const options = {}
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) options[args[i].slice(2)] = Number(args[++i])
  }
  await writeFakeGame(path.resolve(dir), options)
  console.log(`A fake game in ${dir}: ${JSON.stringify({ ...DEFAULTS, ...options })}`)
}
