// The editor's models at the size of a large game (scripts/fake-game.mjs): what a gesture on
// the World page costs, without the page drawing it. `npm run bench`.

import { describe } from 'vitest'
import { measure } from './measure'
import '../browser'
// @ts-expect-error: a plain script, without types
import { fakeGame } from '../../scripts/fake-game.mjs'
import { parseMap } from '../../editor/src/map'
import { World } from '../../editor/src/world/world'

const files = fakeGame() as Map<string, string | Uint8Array>
const mapFiles = [...files].filter(([path]) => path.startsWith('maps/')) as [string, string][]

function bigWorld() {
  const w = new World()
  w.tileSize = 16
  for (const [path, text] of mapFiles) {
    const name = path.slice(5, -5)
    w.maps.set(name, parseMap(name, text))
  }
  w.actorBounds = () => ({ x: -8, y: -15, w: 16, h: 16 })
  w.actorFrame = () => ({ x: -8, y: -15, w: 16, h: 16 })
  w.setMode('objects')
  w.setTool('select')
  return w
}

describe('#6 the World page with 150 maps and 15,000 actors', () => {
  measure('reading the maps', () => {
    for (const [path, text] of mapFiles) parseMap(path, text)
  }, { runs: 3 })

  let w = bigWorld()
  let i = 0
  measure('a pointer move', () => {
    w.move({ x: 100 + (i++ % 50), y: 100 })
  })
  measure('select all', () => {
    w.selectAll()
  })
  measure('an arrow nudge of everything', () => {
    w.selectAll()
    w.nudge(8, 0)
  }, { runs: 5 })
  measure('an eraser stroke of 64 pixels', () => {
    w.setTool('eraser')
    w.down({ x: 300, y: 300 })
    w.move({ x: 364, y: 300 })
    w.up({ x: 364, y: 300 })
    w.undo()
  }, { runs: 5 })
})
