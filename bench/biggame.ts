// The fake game of scripts/fake-game.mjs (150 maps, 15,000 actors), loaded into the engine
// as the editor plays it, with its own actors' code built into game.js: what the
// benchmarks run frame by frame, and what to profile headlessly (`node --cpu-prof` on a
// bundle of a script that calls `loadBigGame`).

import { fakeCanvas } from '../tests/browser'
// @ts-expect-error: a plain script, without types
import { fakeGame } from '../scripts/fake-game.mjs'
// @ts-expect-error: a plain script, without types
import { buildGameCode } from './gamecode.mjs'
import { parseMap } from '../editor/src/map'
import * as engine from '../runtime/index'
import { loadGame } from '../runtime/engine'
import type { GameConfig } from '../runtime/game'
import type { SpriteData } from '../runtime/sprites'
import { attachScreen } from '../runtime/screen'
import { sampleInput } from '../runtime/input'
import { wakeScripts } from '../runtime/scripts'
import { tickTime } from '../runtime/time'
import { drawWorld, placeActors, updateWorld } from '../runtime/world'

const sheet = {} as CanvasImageSource

/** Loads the big game and starts it (its actors placed, the camera on the hero). */
export async function loadBigGame(options: Record<string, number> = {}): Promise<GameConfig> {
  const files = fakeGame(options) as Map<string, string | Uint8Array>
  const text = (p: string) => files.get(p) as string

  const code: string = await buildGameCode(files)

  const sprites: SpriteData[] = []
  for (const [p, content] of files) {
    if (!p.startsWith('sprites/') || !p.endsWith('.json')) continue
    const meta = JSON.parse(content as string)
    sprites.push({
      name: p.slice(8, -5),
      frameWidth: meta.frameWidth,
      frameHeight: meta.frameHeight,
      durations: meta.frames.map((f: { duration: number }) => f.duration),
      origin: meta.origin ?? null,
      box: meta.box ?? null,
      sheet,
    })
  }
  const maps = [...files.keys()].filter((p) => p.startsWith('maps/')).map((p) => parseMap(p.slice(5, -5), text(p)))
  loadGame({
    settings: JSON.parse(text('game.json')),
    sprites,
    tilesets: [{ name: 'ground', sheet, solid: JSON.parse(text('tiles/ground.json')).solid }],
    maps,
  })
  ;(globalThis as { __lucarne?: unknown }).__lucarne = engine
  const mod = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`)
  placeActors()
  attachScreen(fakeCanvas(320 * 6, 176 * 6).canvas, 6)
  return mod.default as GameConfig
}

/** One update, as the runner makes it. */
export async function update() {
  sampleInput()
  await wakeScripts()
  tickTime(updateWorld())
}

/** One frame, as the runner draws it. */
export function draw(config: GameConfig) {
  drawWorld(1, () => config.draw?.(), () => config.ui?.())
}
