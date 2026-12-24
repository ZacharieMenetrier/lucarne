// The instruments the songs and the sounds play: the engine's (runtime/sound/instruments/, and
// runtime/sound/samples/, made for sounds: water, fire, a creak), available in every game by name,
// and the game's own (instruments/), a game's one replacing the engine's of the same name. The
// Sounds page calls them samples. And how one is added to the game: a file, or the microphone.
//
// Every instrument has a volume (runtime/sound/sound.ts, MIN_VOLUME): the engine's in its .json, a
// game's in its own .json, where a .json alone sets the volume of the engine's instrument of
// that name in this game.

import { h, openDialog, textField, toast } from '../dialog'
import type { Project } from '../project'
import { nameError, nameFromFile } from '../../../server/names.mjs'
import type { Voice } from './accompany'
import { HIGHEST, LOWEST, RATE, decodeWav, instrument, isLoudAtItsEnd, noteName, parseInstrumentFile, prepareRecording, tuneRecording, type Instrument, type InstrumentFile } from '../../../runtime/sound/sound'

const BUILT_IN_WAVS = import.meta.glob('../../../runtime/sound/{instruments,samples}/*.wav', { query: '?url', import: 'default', eager: true }) as Record<string, string>
const BUILT_IN_FILES = import.meta.glob('../../../runtime/sound/{instruments,samples}/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const baseName = (path: string) => path.replace(/^.*\//, '').replace(/\.[^.]+$/, '')

/** The engine's instruments, by name: where their recording is, their note, volume and loop, and
 *  whether it was made for sounds. */
const BUILT_IN = new Map(
  Object.entries(BUILT_IN_WAVS).map(([path, url]) => {
    const json = BUILT_IN_FILES[path.replace(/\.wav$/, '.json')]
    const { note, volume = 0, loop }: InstrumentFile = json ? parseInstrumentFile(json) : { note: null }
    return [baseName(path), { url, note, volume, loop, sample: path.includes('/samples/') }] as const
  }),
)

/** Is it one of the engine's? A game's own of that name replaces it, everywhere. */
export function isBuiltIn(name: string) {
  return BUILT_IN.has(name)
}

interface Recording {
  data: Float32Array
  note: number | null
  /** Unset: the engine's (for a built-in one), or 0. */
  volume?: number
  /** See InstrumentFile. */
  loop?: number
}

function sameRecording(a: Recording, b: Recording) {
  return a.note === b.note && a.volume === b.volume && a.loop === b.loop && a.data.length === b.data.length && a.data.every((v, i) => v === b.data[i])
}

export interface InstrumentEntry {
  name: string
  drum: boolean
  /** Made for sounds rather than songs. */
  sample: boolean
  /** The game's own (instruments/), rather than the engine's. */
  own: boolean
}

export class Instruments {
  private readonly loaded = new Map<string, Instrument>()
  /** What each was readied from: the same instrument as long as nothing changed, so that what
   *  was made with it is kept from one Play to the next. */
  private readonly from = new Map<string, { recording: Recording; volume: number }>()
  /** The engine's recordings, then the game's, which replace them. */
  private readonly builtIn = new Map<string, Recording>()
  private readonly ownRecordings = new Map<string, Recording>()
  /** The game's volumes for the engine's instruments (a .json without a recording). */
  private readonly volumes = new Map<string, number>()
  private own = new Set<string>()
  private readonly listeners: (() => void)[] = []

  constructor(private readonly project: Project) {}

  /** Something was loaded or added: the page draws again. */
  onChange(run: () => void) {
    this.listeners.push(run)
  }

  private changed() {
    for (const run of this.listeners) run()
  }

  private loading: Promise<void> | null = null

  /** Loads every instrument, once: the engine's, then the game's over them. */
  load(): Promise<void> {
    return (this.loading ??= this.read())
  }

  /** Were they asked for (a page that uses them was shown)? */
  get wanted() {
    return this.loading !== null
  }

  private async read() {
    await Promise.all(
      [...BUILT_IN].map(async ([name, b]) => {
        try {
          const res = await fetch(b.url)
          const wav = decodeWav(new Uint8Array(await res.arrayBuffer()))
          this.builtIn.set(name, { data: wav.data, note: b.note, loop: b.loop })
        } catch {
          // A missing built-in: the songs using it are silent there.
        }
      }),
    )
    await this.loadOwn()
  }

  /** Reads the game's instruments again (imported, synced). */
  async loadOwn() {
    const [names, files] = await Promise.all([
      this.project.listInstruments().catch(() => []),
      this.project.listInstrumentFiles().catch(() => []),
    ])
    const before = new Map(this.ownRecordings)
    this.own = new Set(names)
    this.ownRecordings.clear()
    this.volumes.clear()
    for (const name of names) {
      try {
        const now = await this.project.loadInstrument(name)
        const was = before.get(name)
        this.ownRecordings.set(name, was && sameRecording(was, now) ? was : now)
      } catch (err) {
        toast((err as Error).message)
      }
    }
    for (const name of files) {
      if (this.own.has(name) || !BUILT_IN.has(name)) continue
      const volume = (await this.project.loadInstrumentFile(name).catch(() => null))?.volume
      if (volume !== undefined) this.volumes.set(name, volume)
    }
    const all = new Set([...this.builtIn.keys(), ...this.ownRecordings.keys()])
    for (const name of this.loaded.keys()) if (!all.has(name)) this.loaded.delete(name)
    for (const name of all) this.ready(name)
    this.changed()
  }

  /** Readies an instrument to play at its volume. */
  private ready(name: string) {
    const recording = this.ownRecordings.get(name) ?? this.builtIn.get(name)
    if (!recording) return
    const volume = this.volume(name), was = this.from.get(name)
    if (this.loaded.has(name) && was?.recording === recording && was.volume === volume) return
    this.from.set(name, { recording, volume })
    this.loaded.set(name, instrument(recording.data, recording.note, volume, recording.loop))
  }

  /**
   * What the game's own instruments are made of, in a fixed order: to tell two copies of a game
   * apart (the engine's instruments are the engine's, the same everywhere).
   */
  ownParts(): BlobPart[] {
    const parts: BlobPart[] = []
    for (const name of [...this.ownRecordings.keys()].sort()) {
      const r = this.ownRecordings.get(name)!
      parts.push(JSON.stringify([name, r.note, r.volume ?? null, ...(r.loop === undefined ? [] : [r.loop])]), new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength) as BlobPart)
    }
    parts.push(JSON.stringify([...this.volumes].sort()))
    return parts
  }

  /** Its volume in this game, in dB. */
  volume(name: string): number {
    // The game's own recording, even of a built-in name, is another sound: 0 unless set.
    const own = this.ownRecordings.get(name)
    if (own) return own.volume ?? 0
    return this.volumes.get(name) ?? BUILT_IN.get(name)?.volume ?? 0
  }

  get(name: string): Instrument | undefined {
    return this.loaded.get(name)
  }

  /** Whether it is a drum: it has no note. An unknown one is not. */
  isDrum(name: string) {
    return this.loaded.get(name)?.note === null
  }

  has(name: string) {
    return this.loaded.has(name)
  }

  /**
   * How it plays an accompaniment (accompany.ts). Held: its recording is still loud at its end,
   * cut before the player stopped (a bow, a breath), where a strike or a pluck was kept until
   * it died out (prepareRecording). Low: recorded under C4, a bass.
   */
  voice(name: string): Voice {
    const inst = this.loaded.get(name)
    if (!inst) return { held: true, low: false }
    return { held: inst.held, low: (inst.note ?? 60) < 60 }
  }

  isBuiltIn(name: string) {
    return BUILT_IN.has(name)
  }

  /** Every instrument, the game's first, then by name. */
  list(): InstrumentEntry[] {
    return [...this.loaded.keys()]
      .map((name) => ({ name, drum: this.isDrum(name), sample: !this.own.has(name) && (BUILT_IN.get(name)?.sample ?? false), own: this.own.has(name) }))
      .sort((a, b) => Number(b.own) - Number(a.own) || a.name.localeCompare(b.name))
  }

  /** Asks for a recording, prepares it, and saves it as an instrument of the game. Returns its name. */
  async import(audio: () => AudioContext, preview: (inst: Instrument) => void): Promise<string | null> {
    const file = await soundFile(audio)
    if (!file) return null
    const prepared = prepareRecording(file.data, file.rate)
    if (prepared.length < RATE / 50) return silent(file.name)
    const { data, note } = tuneRecording(prepared)

    const noteSelect = h('select', {}, h('option', { value: '' }, 'None: a drum, it plays as recorded'))
    for (let n = HIGHEST; n >= LOWEST; n--) noteSelect.append(h('option', { value: String(n), selected: n === note }, noteName(n)))
    if (note === null) noteSelect.value = ''
    const chosen = (): InstrumentFile => ({ note: noteSelect.value === '' ? null : Number(noteSelect.value) })
    const seconds = (data.length / RATE).toFixed(1)
    return this.add('Import an instrument', 'Import', nameFromFile(file.name, 'instrument'), data, chosen, preview,
      h('p', { className: 'muted' }, `${file.name}: ${seconds} s kept, from the start of the note${note === null ? '' : `, tuned to ${noteName(note)}`}. It plays at 16 kHz, 16-bit.`),
      h('label', {}, 'Note it was recorded at', noteSelect))
  }

  /**
   * Saves a recording as a sample for the sounds, all of it: `from` a file, or the microphone.
   * One choice: whether it lasts as long as it is drawn (a stream) or plays once (a word, a door),
   * guessed from it.
   */
  async addSample(from: Recorded, preview: (inst: Instrument) => void): Promise<string | null> {
    const prepared = prepareRecording(from.data, from.rate, true)
    if (prepared.length < RATE / 50) return silent(from.name)
    const { data, note } = tuneRecording(prepared)
    const lasts = h('input', { type: 'checkbox', className: 'switch', checked: isLoudAtItsEnd(data) && data.length > RATE * 0.8 })
    return this.add('New sample', 'Add', nameFromFile(from.name, 'sample'), data, () => ({ note, ...(lasts.checked && { loop: 0 }) }), preview,
      h('label', { className: 'switch-row', title: 'On: it repeats as long as it is drawn, as a stream. Off: it plays once, as a knock.' }, h('span', {}, 'Lasts as long as it is drawn'), lasts))
  }

  /** Asks for a name, then saves a recording in the game. Returns its name. */
  private async add(title: string, ok: string, called: string, data: Float32Array, file: () => InstrumentFile, preview: (inst: Instrument) => void, ...fields: Node[]): Promise<string | null> {
    const nameInput = textField({ value: called })
    const replaces = h('p', { className: 'muted' })
    const check = () => {
      const name = nameInput.value.trim()
      replaces.textContent = this.own.has(name)
        ? `Replaces this game’s “${name}”.`
        : BUILT_IN.has(name)
          ? `Replaces the engine’s “${name}” in this game.`
          : ''
    }
    nameInput.addEventListener('input', check)
    check()
    const ready = () => {
      const { note, volume, loop } = file()
      return instrument(data, note, volume, loop)
    }
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Name', nameInput),
      ...fields,
      h('div', { className: 'row' }, h('button', { type: 'button', onclick: () => preview(ready()) }, 'Listen')),
      replaces,
    )
    const res = await openDialog(title, body, [
      { label: 'Cancel', value: 'cancel' },
      { label: ok, value: 'ok', kind: 'primary' },
    ], () => nameError(nameInput.value.trim(), 'instrument', 'lute'))
    if (res !== 'ok') return null
    const name = nameInput.value.trim()
    const made = file()
    try {
      await this.project.saveInstrument(name, data, made)
    } catch (err) {
      toast(`Could not save: ${(err as Error).message}`)
      return null
    }
    this.own.add(name)
    this.ownRecordings.set(name, { data, ...made })
    this.ready(name)
    this.changed()
    return name
  }
}

/** A recording as it came, and what to call it. */
export interface Recorded {
  data: Float32Array
  rate: number
  name: string
}

function silent(name: string) {
  toast(`${name} is silent.`)
  return null
}

/** Asks for a sound file, and reads it (its channels mixed to one); null: none, or not one. */
export async function soundFile(audio: () => AudioContext): Promise<Recorded | null> {
  const file = await pickFile('audio/*,.wav,.aif,.aiff,.mp3,.m4a,.ogg,.flac')
  if (!file) return null
  try {
    const decoded = await audio().decodeAudioData(await file.arrayBuffer())
    const data = new Float32Array(decoded.length)
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      const ch = decoded.getChannelData(c)
      for (let i = 0; i < data.length; i++) data[i] += ch[i] / decoded.numberOfChannels
    }
    return { data, rate: decoded.sampleRate, name: file.name }
  } catch (err) {
    toast(`Could not read ${file.name}: ${(err as Error).message}`)
    return null
  }
}

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept })
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => resolve(null))
    input.click()
  })
}
