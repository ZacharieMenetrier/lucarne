// The engine's instruments and samples, for the tests that make sounds.

import { decodeWav, instrument, parseInstrumentFile, type Instrument } from '../runtime/sound/sound'

const files = import.meta.glob('../runtime/sound/{instruments,samples}/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const recordings = import.meta.glob('../runtime/sound/{instruments,samples}/*.wav', { query: '?inline', import: 'default', eager: true }) as Record<string, string>

const read = (dir: string) => Object.entries(recordings).filter(([path]) => path.includes(`/${dir}/`)).map(([path, url]) => {
  const data = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0))
  // A drum has no file beside its recording.
  const { note, volume, loop } = parseInstrumentFile(files[path.replace('.wav', '.json')] ?? '{}')
  return [path.replace(/^.*\//, '').slice(0, -4), instrument(decodeWav(data).data, note, volume, loop)] as const
})

/** Those made for sounds (runtime/sound/samples/). */
export const SAMPLES = new Map<string, Instrument>(read('samples'))
const ALL = new Map<string, Instrument>([...read('instruments'), ...SAMPLES])
export const sample = (name: string) => ALL.get(name)
