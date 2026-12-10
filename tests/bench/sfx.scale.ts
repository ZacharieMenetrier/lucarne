// Making a sound, for each texture, on the drawings that take longest: every column drawn, at
// the slowest speed, ringing as long as it can, with the biggest echo. Changing a sound's
// texture makes it again and plays it, so trying textures one after another stays snappy only
// if each is made fast. Metal was the slowest: no texture may take longer than it does, nor
// may its loop (the editor's Loop makes it again at every change).

import { describe } from 'vitest'
import { measure } from './measure'
import { COLUMNS, ROWS, TEXTURES, emptySound, renderLoop, renderSound, type Sound, type Texture } from '../../runtime/sound/sfx'

/** A line jumping about, then all at the bottom, then all at the top; each with glide and without. */
function slowest(texture: Texture): Sound[] {
  const sounds: Sound[] = []
  for (const glide of [false, true]) {
    for (const row of [(c: number) => (c * 7) % ROWS, () => 0, () => ROWS - 1]) {
      const s = emptySound()
      Object.assign(s, { texture, speed: 'slow', ring: 'very-ringing', echo: 'huge', glide })
      for (let c = 0; c < COLUMNS; c++) s.pitch[c] = row(c)
      sounds.push(s)
    }
  }
  return sounds
}

const make = (texture: Texture) => {
  for (const s of slowest(texture)) renderSound(s)
}

const loop = (texture: Texture) => {
  for (const s of slowest(texture)) renderLoop(s)
}

/** Metal's time, the budget: the median of a few. */
function timeOf(texture: Texture) {
  make(texture)
  const times: number[] = []
  for (let i = 0; i < 5; i++) {
    const start = performance.now()
    make(texture)
    times.push(performance.now() - start)
  }
  return times.sort((a, b) => a - b)[2]
}

describe('making the six slowest drawings of a texture', () => {
  const budget = timeOf('metal')
  for (const texture of TEXTURES) measure(texture, () => make(texture), { prepare: () => make(texture), runs: 5, budget })
})

describe('making the six slowest drawings of a texture as loops', () => {
  const budget = timeOf('metal')
  for (const texture of TEXTURES) measure(texture, () => loop(texture), { prepare: () => loop(texture), runs: 5, budget })
})
