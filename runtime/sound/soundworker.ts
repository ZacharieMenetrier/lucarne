// Renders more takes of the game's sounds off the game's thread (see sounds.ts): a long ring
// takes tens of milliseconds to make, which would stall the game if it were made between
// two frames. A loop (`job`) is made here too, the first time it is heard.

import { renderLoop, renderSound, type Sound } from './sfx'

self.onmessage = (e: MessageEvent<{ name: string; sound: Sound; count: number } | { job: number; sound: Sound }>) => {
  if ('job' in e.data) {
    const loop = renderLoop(e.data.sound)
    postMessage({ job: e.data.job, loop }, { transfer: loop ? [loop.data.buffer] : [] })
    return
  }
  const { name, sound, count } = e.data
  for (let i = 0; i < count; i++) {
    const data = renderSound(sound)
    if (data) postMessage({ name, data }, { transfer: [data.buffer] })
  }
}
