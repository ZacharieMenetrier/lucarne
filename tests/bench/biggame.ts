// The fake game of scripts/fake-game.mjs (150 maps, 15,000 actors), loaded into the engine
// as the editor plays it, with its own actors' code built into game.js: what the
// benchmarks run frame by frame, and what to profile headlessly (`node --cpu-prof` on a
// bundle of a script that calls `loadBigGame`).

import '../browser'
// @ts-expect-error: a plain script, without types
import { fakeGame } from '../../scripts/fake-game.mjs'
// @ts-expect-error: a plain script, without types
import { buildGameCode } from './gamecode.mjs'
import { parseMap } from '../../editor/src/map'
import * as engine from '../../runtime/index'
import { drawGame, playGame, updateGame, type GameModule } from '../../runtime/engine'
import type { SpriteData } from '../../runtime/sprites'
import { attachScreen } from '../../runtime/frame'
import { recordingPainter } from '../painter'
import { sampleInput } from '../../runtime/input'

const sheet = {} as CanvasImageSource

/** Loads the big game and starts it (its services and actors placed, the camera on the hero). */
export async function loadBigGame(options: Record<string, number> = {}): Promise<void> {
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
      boxes: meta.frames.map((f: { boxes?: SpriteData['boxes'] }) => f.boxes ?? []),
      sheet,
    })
  }
  const maps = [...files.keys()].filter((p) => p.startsWith('maps/')).map((p) => parseMap(p.slice(5, -5), text(p)))
  ;(globalThis as { __lucarne?: unknown }).__lucarne = engine
  const data = {
    settings: JSON.parse(text('game.json')),
    sprites,
    tilesets: [{ name: 'ground', sheet, boxes: JSON.parse(text('tiles/ground.json')).boxes }],
    maps,
  }
  await playGame(data, async () => (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`)) as GameModule, 1)
  // The CPU side of the WebGL2 painter: every quad's vertices written, nothing kept.
  attachScreen(recordingPainter(320 * 6, 176 * 6, { keep: false }), 6)
}

/** One update, as the runner makes it. */
export function update() {
  sampleInput()
  updateGame()
}

/** One frame, as the runner draws it. */
export function draw() {
  drawGame(1)
}
