// Renders more takes of the game's sounds off the game's thread (see sounds.ts): a long ring
// takes tens of milliseconds to make, which would stall the game if it were made between
// two frames. A loop (`job`) is made here too, the first time it is heard.

import { renderLoop, renderSound, type Sound } from './sfx'
import type { Instrument } from './sound'

self.onmessage = (e: MessageEvent<{ name: string; sound: Sound; samples: Map<string, Instrument>; count: number } | { job: number; sound: Sound; samples: Map<string, Instrument> }>) => {
  const { sound, samples } = e.data
  if ('job' in e.data) {
    const loop = renderLoop(sound, (n) => samples.get(n))
    postMessage({ job: e.data.job, loop }, { transfer: loop ? [loop.data.buffer] : [] })
    return
  }
  const { name, count } = e.data
  for (let i = 0; i < count; i++) {
    const data = renderSound(sound, (n) => samples.get(n))
    if (data) postMessage({ name, data }, { transfer: [data.buffer] })
  }
}
