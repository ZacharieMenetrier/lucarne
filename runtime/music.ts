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
// A song is played as the Music page plays it: rendered whole (runtime/sound.ts), once per
// audio context, and looped.

import { audioContext } from './audio'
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
  const keep = new Map([...songs].map(([name, s]) => [name, s]))
  songs = new Map(list.map(({ name, song: data }) => {
    const old = keep.get(name)
    // The same song object across restarts: the one playing goes on (see `hearMusic`).
    return [name, old && JSON.stringify(old.data) === JSON.stringify(data) ? old : new Song(name, data)]
  }))
  instruments = from
}

/** @internal The song named so, or null (a guest hears what the host names). */
export function findSong(name: string): Song | null {
  return songs.get(name) ?? null
}

// --- What this machine hears ------------------------------------------------------

interface Voice {
  source: AudioBufferSourceNode
  gain: GainNode
}

/** The name of the song this machine plays, and its voice. */
let playing: string | null = null
let voice: Voice | null = null
let muted = false
/** Each song rendered, for the audio context it was rendered at. */
let rendered = new Map<string, AudioBuffer>()
let renderedFor: AudioContext | null = null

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
  const ctx = audioContext()
  if (renderedFor !== ctx) {
    rendered = new Map()
    renderedFor = ctx
  }
  let buffer = rendered.get(name)
  if (!buffer) {
    const data = renderSong(s.data, instruments, ctx.sampleRate)
    if (!data.length) return
    buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
    buffer.getChannelData(0).set(data)
    rendered.set(name, buffer)
  }
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.loop = true
  const gain = ctx.createGain()
  gain.gain.value = muted ? 0 : 1
  source.connect(gain).connect(ctx.destination)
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

/** @internal The song this machine plays now, by name. */
export function heardSong(): string | null {
  return playing
}

/** Stops the music (the game stopped, or a guest left). */
export function stopMusic() {
  fadeOut()
  playing = null
}

/** Silences the music while the editor's pause holds, without losing its place. */
export function muteMusic(on: boolean) {
  muted = on
  const v = voice
  if (!v) return
  const t = v.gain.context.currentTime
  v.gain.gain.cancelScheduledValues(t)
  v.gain.gain.setValueAtTime(v.gain.gain.value, t)
  v.gain.gain.linearRampToValueAtTime(on ? 0 : 1, t + 0.05)
}
