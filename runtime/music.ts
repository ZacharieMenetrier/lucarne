// Music: the game's songs (songs/<name>.json, written on the Music page), heard by each player
// on their own.
//
//   player.music = song('forest')            // this player hears the forest's song
//   for (const p of players) p.music = song('boss')
//   player.music = null                       // silence
//
// A player hears one song at a time, looping. Setting the song already playing changes
// nothing (setting it every update is fine); another one fades the old one out quickly and
// starts from its beginning. Each player has their own: a guest in the forest hears the
// forest while the host is in town. A game for one player sets `players[0].music`.
//
// A song is played as the Music page plays it: rendered whole (runtime/sound.ts) and looped.
// Rendering a song takes a few hundred milliseconds (measured: 0.2 to 0.4 s for the songs of
// ../lutin), which would stop the game for as long: it is rendered off the game's thread
// (songworker.ts) the first time it is heard, and starts as soon as it is ready. It is kept
// for the next times, across restarts, until the song or one of its instruments changes.

import { audioContext, musicChannel } from './audio'
import { renderSong, type Instrument, type Song as SongData } from './sound'

/** Seconds over which a song fades out when another takes its place, or the game stops. */
const FADE = 0.4

/** One of the game's songs (songs/<name>.json): what `player.music` takes. */
export class Song {
  /** @internal */
  readonly data: SongData

  /** @internal Made by `setSongs` only: `song('forest')` gives it. */
  constructor(
    readonly name: string,
    data: SongData,
  ) {
    this.data = data
  }
}

/** A song as the editor hands it to the engine. */
export interface SongEntry {
  name: string
  song: SongData
}

let songs = new Map<string, Song>()
let instruments: (name: string) => Instrument | undefined = () => undefined

/** The song named `name` (songs/<name>.json). */
export function song(name: string): Song {
  const s = songs.get(name)
  if (!s) {
    const names = [...songs.keys()].join(', ') || 'none'
    throw new Error(`No song named "${name}" in songs/ (there are: ${names}).`)
  }
  return s
}

/** @internal Called by `loadGame`: the game's songs, and the instruments they play with. */
export function setSongs(list: SongEntry[], from: (name: string) => Instrument | undefined) {
  const keep = songs
  songs = new Map(list.map(({ name, song: data }) => {
    const old = keep.get(name)
    // The same song object across restarts: the one playing goes on (see `hearMusic`).
    return [name, old && JSON.stringify(old.data) === JSON.stringify(data) ? old : new Song(name, data)]
  }))
  instruments = from
  // Songs gone or changed are not kept, nor are those on their way. One still there goes on
  // rendering: it may be the one heard, waiting for it.
  for (const s of rendered.keys()) if (songs.get(s.name) !== s) rendered.delete(s)
  for (const [job, { song: s }] of rendering) if (songs.get(s.name) !== s) rendering.delete(job)
}

// --- What this machine hears ------------------------------------------------------

/**
 * The rate songs are rendered at, whatever the audio context's: a rendered song is kept for
 * every context (each start of playing gets a new one, at a rate of its own, see audio.ts),
 * and the browser turns it into the context's rate as it plays. Around the devices' own, so
 * it sounds as on the Music page.
 */
const SONG_RATE = 48000

interface Voice {
  source: AudioBufferSourceNode
  gain: GainNode
}

/** A song rendered (null: it is silent), and the instruments it was rendered with. */
interface Rendered {
  buffer: AudioBuffer | null
  made: readonly (Instrument | undefined)[]
}

/** The name of the song this machine plays, and its voice (null until its song is ready). */
let playing: string | null = null
let voice: Voice | null = null
let muted = false
let rendered = new Map<Song, Rendered>()
/** The songs being rendered, by job: the song, and the instruments it is rendered with. */
const rendering = new Map<number, { song: Song; made: (Instrument | undefined)[] }>()
let jobs = 0
let worker: Worker | null = null

/** The instruments a song plays with now. */
const madeOf = (s: Song) => s.data.instruments.map((p) => instruments(p.instrument))
const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * This machine's player hears `name` (null: silence): the runner calls it after every update
 * with player 1's music, a guest with what the host sends.
 */
export function hearMusic(name: string | null) {
  if (name === playing) return
  fadeOut()
  playing = name
  if (name === null) return
  const s = songs.get(name)
  if (!s) return
  const made = madeOf(s)
  const r = rendered.get(s)
  if (r && same(r.made, made)) start(r)
  else render(s, made)
}

/** Renders a song off the game's thread; it starts when ready, if it is still the one heard. */
function render(s: Song, made: (Instrument | undefined)[]) {
  for (const job of rendering.values()) if (job.song === s && same(job.made, made)) return
  if (typeof Worker === 'undefined') {
    done(s, made, renderSong(s.data, instruments, SONG_RATE))
    return
  }
  if (!worker) {
    const w = (worker = new Worker(new URL('./songworker.ts', import.meta.url), { type: 'module' }))
    w.onmessage = (e: MessageEvent<{ job: number; data: Float32Array }>) => {
      const job = rendering.get(e.data.job)
      if (!job) return
      rendering.delete(e.data.job)
      done(job.song, job.made, e.data.data)
    }
  }
  const id = ++jobs
  rendering.set(id, { song: s, made })
  const used: Record<string, Instrument> = {}
  s.data.instruments.forEach((p, i) => {
    if (made[i]) used[p.instrument] = made[i]!
  })
  worker.postMessage({ job: id, song: s.data, instruments: used, rate: SONG_RATE })
}

function done(s: Song, made: (Instrument | undefined)[], data: Float32Array) {
  let buffer: AudioBuffer | null = null
  if (data.length) {
    // Not the context's: an AudioBuffer plays on any context.
    buffer = new AudioBuffer({ length: data.length, sampleRate: SONG_RATE, numberOfChannels: 1 })
    buffer.getChannelData(0).set(data)
  }
  const r: Rendered = { buffer, made }
  rendered.set(s, r)
  if (playing === s.name && !voice) start(r)
}

function start(r: Rendered) {
  if (!r.buffer) return
  const ctx = audioContext()
  const source = ctx.createBufferSource()
  source.buffer = r.buffer
  source.loop = true
  const gain = ctx.createGain()
  gain.gain.value = muted ? 0 : 1
  source.connect(gain).connect(musicChannel())
  source.start()
  voice = { source, gain }
}

function fadeOut() {
  const v = voice
  voice = null
  if (!v) return
  const t = v.gain.context.currentTime
  v.gain.gain.cancelScheduledValues(t)
  v.gain.gain.setValueAtTime(v.gain.gain.value, t)
  v.gain.gain.linearRampToValueAtTime(0, t + FADE)
  try {
    v.source.stop(t + FADE)
  } catch {}
}

/** Stops the music (the game stopped, or a guest left). */
export function stopMusic() {
  fadeOut()
  playing = null
}

/**
 * Silences the music while the editor's pause holds, without losing its place: on the song's
 * own voice, apart from the player's volume (the music channel's, see audio.ts).
 */
export function muteMusic(on: boolean) {
  muted = on
  const v = voice
  if (!v) return
  const t = v.gain.context.currentTime
  v.gain.gain.cancelScheduledValues(t)
  v.gain.gain.setValueAtTime(v.gain.gain.value, t)
  v.gain.gain.linearRampToValueAtTime(on ? 0 : 1, t + 0.05)
}
