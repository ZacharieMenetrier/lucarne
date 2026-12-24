// The game's sound effects (sounds/<name>.json, drawn on the Sounds page), by name.
//
//   const jump = sound('jump')
//   jump.play()                 // everyone hears it, centered
//   jump.play(this)             // at this actor, following it while it rings
//   jump.play({ x: 40, y: 96 }) // at a point of the world
//   player.play(jump)           // only that player hears it
//
// Each player hears from their camera (see hearing.ts): a sound anywhere on their screen is
// at full volume, placed left or right by where it is, and fades out to silence half a screen
// beyond the edge; a sound in another map is not heard.
//
// The editor loads every sound before the game's code runs, so `sound()` works anywhere,
// even at the top of a file. A sound has no settings when it plays: how loud it is and how it
// sounds are in its file.
//
// - A sound played again while it still rings starts over: the earlier one stops (a short
//   fade, not a click), as a string struck again does in the music. Repeats never pile up into
//   something louder or muddier. Different sounds play together.
// - Repeats are not identical: a sound is made a few times (TAKES), and each play picks one
//   that was not the last. The first take is made when the game starts (or on its first play),
//   the others right after, off the game's thread (soundworker.ts). Loading a game makes
//   none: the World page runs the game's code to draw its actors, and never plays a sound.
// - Sounds stop when the game is paused or stopped, and are silent while a script drives the
//   game (`lucarne.step` runs many updates at once: they would all sound together). Those are
//   listed instead (`heardSounds`), so a script still knows what was played.

import { audioContext, bufferOf, fade, soundsChannel } from './audio'
import { checkChange } from '../phase'
import type { Player } from '../players'
import { RATE, type Instrument } from './sound'
import { renderSound, type Sound as Drawing } from './sfx'

/** Takes of each sound: enough that a repeat is rarely heard twice in a row the same. */
const TAKES = 4
/** Seconds over which a sound fades out when it starts over or is stopped. */
const FADE = 0.005

interface Playing {
  source: AudioBufferSourceNode
  gain: GainNode
  pan: StereoPannerNode
}

/** Where a sound plays: an actor (followed while it rings) or a point; null: everywhere. */
export type Where = { readonly x: number; readonly y: number } | null

/** @internal A sound played in this update, for whom (null: everyone), and where. */
export interface Played {
  sound: Sound
  at: Where
  to: Player | null
}

/** Played since the last mix (see hearing.ts). */
let played: Played[] = []

/** A sound as the editor hands it to the engine: its name and its drawing (sounds/<name>.json). */
export interface SoundData {
  name: string
  sound: Drawing
}

export class Sound {
  readonly name: string
  /** @internal The sound as it plays (mono, at RATE), one per take; empty until it is made,
   *  and for good when nothing is drawn. */
  readonly takes: Float32Array[] = []
  /** @internal What it is made from: its drawing, and the samples it plays, by name. */
  readonly drawing: Drawing
  /** @internal */
  readonly samples: ReadonlyMap<string, Instrument>
  /** @internal Its first take was made (when nothing is drawn, there is none). */
  made = false
  private buffers: AudioBuffer[] = []
  private last = -1
  private playing: Playing | null = null

  /** @internal */
  constructor(name: string, drawing: Drawing, samples: ReadonlyMap<string, Instrument> = new Map()) {
    this.name = name
    this.drawing = drawing
    this.samples = samples
  }

  /** @internal Makes its first take, if it has none yet. */
  make() {
    if (this.made) return
    this.made = true
    const first = renderSound(this.drawing, (name) => this.samples.get(name))
    if (first) this.takes.push(first)
  }

  /**
   * Plays the sound from its start (if it was still ringing for a player, it starts over).
   * With no place, every player hears it, centered. At an actor (`play(this)`), each player
   * hears it from where that actor is, while it rings; at a point (`play({ x, y })`), from
   * there.
   */
  play(at?: { readonly x: number; readonly y: number }) {
    checkChange('play()')
    if (at !== undefined && (typeof at !== 'object' || at === null || typeof at.x !== 'number' || typeof at.y !== 'number')) {
      throw new Error(`${this.name}.play(${String(at)}): play() takes an actor or a point { x, y }, or nothing.`)
    }
    this.make()
    played.push({ sound: this, at: at ?? null, to: null })
  }

  /** @internal Played for one player alone (`player.play(s)`). */
  playFor(player: Player) {
    checkChange('play()')
    this.make()
    played.push({ sound: this, at: null, to: player })
  }

  /** @internal How long it rings, in seconds (its first take). */
  get seconds(): number {
    return this.takes.length ? this.takes[0].length / RATE : 0
  }

  /**
   * @internal This machine hears it start, at a volume (0 to 1) and a place left or right
   * (-1 to 1). While a script drives the game, it is listed instead.
   */
  sound(volume: number, pan: number) {
    this.make()
    if (!this.takes.length) return
    const ctx = audioContext()
    this.stop()
    const i = this.pick()
    const source = ctx.createBufferSource()
    source.buffer = this.buffers[i] ??= bufferOf(this.takes[i], RATE)
    const gain = ctx.createGain()
    gain.gain.value = volume
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    source.connect(gain).connect(panner).connect(soundsChannel())
    source.start()
    const p: Playing = { source, gain, pan: panner }
    // Only if it is still this take: one cut short ends after the take that replaced it began.
    source.onended = () => {
      if (this.playing === p) this.playing = null
    }
    this.playing = p
  }

  /** @internal It rings on, somewhere else (an actor it follows moved). */
  move(volume: number, pan: number) {
    const p = this.playing
    if (!p) return
    const t = p.gain.context.currentTime
    // Over an update, so that a sound following a running actor glides.
    p.gain.gain.setTargetAtTime(volume, t, 0.016)
    p.pan.pan.setTargetAtTime(pan, t, 0.016)
  }

  /** @internal Stops it if it is playing. */
  stop() {
    const p = this.playing
    if (!p) return
    this.playing = null
    // From its volume as it is (a sound far off is quiet), never from full.
    fade(p.gain, 0, FADE)
    p.source.stop(p.gain.context.currentTime + FADE)
  }

  /** Any take but the last one played. */
  private pick() {
    const n = this.takes.length
    let i = Math.floor(Math.random() * (n > 1 ? n - 1 : n))
    if (n > 1 && i >= this.last) i++
    return (this.last = i)
  }
}

let loaded = new Map<string, Sound>()
let quiet = false
let worker: Worker | null = null

/** @internal What was played since the last call (see hearing.ts). */
export function takePlayed(): Played[] {
  const out = played
  played = []
  return out
}

/** The sound named `name` (sounds/<name>.json). */
export function sound(name: string): Sound {
  const s = loaded.get(name)
  if (!s) {
    const names = [...loaded.keys()].join(', ') || 'none'
    throw new Error(`No sound named "${name}" in sounds/ (there are: ${names}).`)
  }
  return s
}

/** The drawing each loaded sound was made from, as JSON. */
let drawings = new Map<Sound, string>()

/** Do two sounds play the very same samples? */
const sameSamples = (a: ReadonlyMap<string, Instrument>, b: ReadonlyMap<string, Instrument>) => a.size === b.size && [...a].every(([name, i]) => b.get(name) === i)

/**
 * Called by `loadGame`: the game's sounds, made later (see `makeSounds`), and the instruments
 * they play. A sound drawn the same as in the last game, with the same samples, keeps its takes:
 * making a sound takes milliseconds, and a game's hundred sounds would delay every start.
 */
export function setSounds(list: SoundData[], instruments: (name: string) => Instrument | undefined = () => undefined) {
  stopSounds()
  quiet = false
  played = []
  worker?.terminate()
  worker = null
  const was = loaded
  const madeFrom = new Map<Sound, string>()
  loaded = new Map(
    list.map(({ name, sound }) => {
      const drawing = JSON.stringify(sound)
      const old = was.get(name)
      const samples = new Map(sound.instruments.flatMap((p) => {
        const i = instruments(p.instrument)
        return i ? [[p.instrument, i] as const] : []
      }))
      const s = old && drawings.get(old) === drawing && sameSamples(old.samples, samples) ? old : new Sound(name, sound, samples)
      madeFrom.set(s, drawing)
      return [name, s]
    }),
  )
  drawings = madeFrom
}

/** Called when the game starts: makes each sound's first take, and the others in the background. */
export function makeSounds() {
  for (const s of loaded.values()) s.make()
  // The takes still to make: all but the first of a new sound, the rest of one cut short.
  const missing = (s: Sound) => (s.takes.length > 0 ? TAKES - s.takes.length : 0)
  const more = [...loaded.values()].filter((s) => missing(s) > 0)
  if (worker || !more.length || typeof Worker === 'undefined') return
  const w = (worker = new Worker(new URL('./soundworker.ts', import.meta.url), { type: 'module' }))
  w.onmessage = (e: MessageEvent<{ name: string; data: Float32Array }>) => {
    if (worker === w) loaded.get(e.data.name)?.takes.push(e.data.data)
  }
  for (const s of more) w.postMessage({ name: s.name, sound: s.drawing, samples: s.samples, count: missing(s) })
}

/** Stops every sound playing (the game paused or stopped). */
export function stopSounds() {
  for (const s of loaded.values()) s.stop()
}

/** While on, sounds are listed rather than heard (a script running updates at once). */
export function quietSounds(on: boolean) {
  quiet = on
}

/** The sounds found by name (a guest hears what the host names). */
export function findSound(name: string): Sound | null {
  return loaded.get(name) ?? null
}

/** Are sounds listed rather than heard (see `quietSounds`)? */
export function isQuiet() {
  return quiet
}
