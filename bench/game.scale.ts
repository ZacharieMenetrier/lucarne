// The fake game (scripts/fake-game.mjs: 150 maps, 15,000 actors, half of them walking into
// each other) played frame by frame, as the runner plays it: what one update and one frame
// cost. `npm run bench`.

import { describe } from 'vitest'
import { measure } from './measure'
import { draw, loadBigGame, update } from './biggame'
import type { GameConfig } from '../runtime/game'

describe('#1 the big game, frame by frame', () => {
  let config: GameConfig
  const prepare = async () => {
    config = await loadBigGame()
    // Past the first frames, which draw every actor, and the code's first runs.
    for (let i = 0; i < 60; i++) {
      await update()
      draw(config)
    }
  }
  measure('one update', update, { prepare, runs: 300, budget: 16.7 })
  measure('one frame', () => draw(config), { runs: 300, budget: 16.7 })
})
