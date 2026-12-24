// Making a sound, on the drawings that take longest: every column drawn with three samples at
// once, ringing as long as they can, with the biggest echo. Changing a sound plays it, so it is
// made again at every change: that has to feel immediate, as does its loop (the editor's Loop
// makes it again too). A drawing as long as it can be is made only when it is played.

import { describe } from 'vitest'
import { measure } from './measure'
import { sample } from '../samples'
import { MAX_COLUMNS, ROWS, emptySound, renderLoop, renderSound, type Sound } from '../../runtime/sound/sfx'

/** Three samples jumping about, `columns` long; a gap between pixels makes each a note of its own. */
function drawing(names: string[], columns: number, gap: boolean): Sound {
  const instruments = names.map((instrument, i) => ({ instrument, pitch: Array.from({ length: columns }, (_, c) => (gap && c % 2 ? null : (c * 7 + i * 5) % ROWS)) }))
  return { ...emptySound(), echo: 'huge', instruments }
}

const HELD = drawing(['stream', 'noise', 'fire'], 24, false)
const RINGING = drawing(['glass', 'metal', 'boom'], 24, true)
const LONGEST = drawing(['glass', 'metal', 'boom'], MAX_COLUMNS, true)

describe('making a sound', () => {
  measure('24 columns of samples that last', () => void renderSound(HELD, sample), { runs: 5, budget: 100 })
  measure('24 columns of samples that ring', () => void renderSound(RINGING, sample), { runs: 5, budget: 100 })
  measure('the longest drawing', () => void renderSound(LONGEST, sample), { runs: 5, budget: 1000 })
})

describe('making a loop', () => {
  measure('24 columns of samples that last', () => void renderLoop(HELD, sample), { runs: 5, budget: 200 })
  measure('24 columns of samples that ring', () => void renderLoop(RINGING, sample), { runs: 5, budget: 200 })
})
