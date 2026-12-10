// Renders the game's songs off the game's thread (see music.ts): a song takes a few hundred
// milliseconds to render, which would stop the game if it were made between two frames.

import { renderSong, type Instrument, type Song } from './sound'

self.onmessage = (e: MessageEvent<{ job: number; song: Song; instruments: Record<string, Instrument>; rate: number }>) => {
  const { job, song, instruments, rate } = e.data
  const data = renderSong(song, (name) => instruments[name], rate)
  postMessage({ job, data }, { transfer: [data.buffer] })
}
