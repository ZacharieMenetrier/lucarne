// The page's one audio context, shared by the editor's pages and the game: Safari on a touch screen wants one.
//
// Why each start of playing gets a new one, at a rate no earlier one had:
//
// In Safari (the Mac web app), the sound can go dead and stay so until the app is quit (a
// reload or a new window is not enough). Measured on 2026-12-04 by tapping the web app's audio
// process (com.apple.WebKit.GPU) after Discord had used the microphone: every context at the
// rate the editor was using, 48 kHz, sent exact zeros, the editor's and a new window's alike;
// a new context at 44.1 kHz, and an <audio> element, were heard. On 2026-12-02 it was the other
// way round: 44.1 kHz dead, 48 kHz heard. So what dies is the rate in use at the time, for as
// long as the app runs; any other rate still plays. Nothing the page can read shows it: the
// context says "running" and its clock goes on, while WebKit's GPU process outputs silence.
//
// So contexts never share a rate (the last one used is remembered, across reloads), and
// playing that starts from the user (a game started, a song or a sound played) gets a new
// context: when the sound dies, playing again brings it back. Music and sounds are made at
// whatever rate the context has; a rate off the device's is resampled on its way out.

let shared: AudioContext | null = null
let listening = false

/** The audio context, made on the first sound. A browser only lets it play after a click or a
 *  key: `audioContext()` resumes it, and so does any key or touch once one has been made. */
export function audioContext(): AudioContext {
  if (!shared) {
    try {
      // Plays even with an iPhone's or iPad's silent switch on (set once: singing switches
      // it to play-and-record for a while, editor/src/music/microphone.ts).
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
      if (session) session.type = 'playback'
    } catch {}
    shared = new AudioContext({ sampleRate: newRate() })
    // A game plays its sounds from its updates, never from a click: the first key or touch
    // lets them be heard (a game opened with ?play starts without one).
    if (!listening) for (const type of ['keydown', 'pointerdown', 'touchend']) window.addEventListener(type, wake, { capture: true })
    listening = true
  }
  wake()
  return shared
}

/**
 * Closes the audio context, and what plays on it: the next sound makes a new one, at a new
 * rate. Called where playing starts from the user, before anything of it plays.
 */
export function renewAudio() {
  if (!shared) return
  const old = shared
  shared = null
  void old.close().catch(() => {})
}

/** Highest and lowest rates given, in Hz: around the devices' own, so sound is as good as at
 *  theirs. Each new context takes the next one down (3900 before they come round again). */
const TOP = 48000
const BOTTOM = 44101
const KEY = 'lucarne-audio-rate'

/** A rate no context had since thousands of them, remembered in the browser. */
function newRate(): number {
  let last = NaN
  try {
    last = Number(localStorage.getItem(KEY))
  } catch {}
  const rate = last > BOTTOM && last <= TOP ? last - 1 : TOP
  try {
    localStorage.setItem(KEY, String(rate))
  } catch {}
  return rate
}

/** Not only "suspended": Safari also has "interrupted", which is where a change of audio
 *  session (singing) or another app taking the sound leaves it, silent until resumed. */
function wake() {
  if (shared && shared.state !== 'running' && shared.state !== 'closed') void shared.resume()
}

// --- The game's mix -----------------------------------------------------------------
//
// What a game plays goes through two channels, music and sounds, each with its volume, then
// through the volume of all of it and a limiter, to the speakers:
//
//   songs  → music  ─┐
//                    ├→ all → limiter → speakers
//   sounds → sounds ─┘
//
// The volumes are the listening player's (`player.volume`): this machine applies player 1's,
// a guest the ones the host sends it. The editor's pages play straight to the speakers: what
// is made there is heard as it is, whatever a game set.

/**
 * The music under the sounds, by a fixed amount: each is evened out on its own (instruments
 * by how loud they sound, sounds by their peak), which left them about as loud as each other
 * (measured on the engine's sounds and the songs of ../lutin, loudest 400 ms: both around
 * −13 dB). A song plays all the time, a sound for a moment: at the same level, the music
 * covers the sounds. 6 dB under them as heard, and 3 more because a sound is placed left or
 * right, and a mono sound placed in the middle is 3 dB softer in each ear than the music,
 * which is played to both as it is.
 */
const MUSIC_LEVEL = 10 ** (-9 / 20)
/**
 * The limiter: two sounds at their peak, or a sound over a loud passage of a song, would go
 * past full scale, and the browser would cut what is over (a harsh crackle). Turned down for
 * a moment instead, a few hundredths of a second, only when it happens: below its threshold,
 * nothing changes. A DynamicsCompressor made a limiter (its steepest ratio, no knee); it looks
 * a little ahead, so a hit is caught before it goes over. It also turns everything up by its
 * "makeup gain", 0.57 dB here: not heard, and its peaks still stay under full scale (measured).
 */
const LIMIT_DB = -1
const LIMIT_RATIO = 20
/**
 * A volume (0 to 1) as heard: even steps of loudness, over 40 dB as on the Sounds page (1 is
 * as made, 0.5 is 20 dB under it), and 0 silence. A plain multiplication would put nearly all
 * of the change at the bottom of a slider.
 */
export const heardGain = (v: number) => (v <= 0 ? 0 : 10 ** ((40 * (Math.min(1, v) - 1)) / 20))

/** The three volumes, 0 to 1. */
export interface Volumes {
  all: number
  music: number
  sounds: number
}

interface Mix {
  context: AudioContext
  all: GainNode
  music: GainNode
  sounds: GainNode
}

let mix: Mix | null = null
let volumes: Volumes = { all: 1, music: 1, sounds: 1 }

/** The mix of the audio context in use: made with it (a new context, a new mix). */
function currentMix(): Mix {
  const ctx = audioContext()
  if (mix?.context === ctx) return mix
  const all = ctx.createGain()
  const music = ctx.createGain()
  const sounds = ctx.createGain()
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = LIMIT_DB
  limiter.knee.value = 0
  limiter.ratio.value = LIMIT_RATIO
  limiter.attack.value = 0.002
  limiter.release.value = 0.15
  music.connect(all)
  sounds.connect(all)
  all.connect(limiter).connect(ctx.destination)
  mix = { context: ctx, all, music, sounds }
  apply(mix, false)
  return mix
}

/** Where songs play: the music channel. */
export function musicChannel(): AudioNode {
  return currentMix().music
}

/** Where sounds play: the sounds channel. */
export function soundsChannel(): AudioNode {
  return currentMix().sounds
}

/** The listening player's volumes: changed over a few hundredths of a second (no click). */
export function hearVolumes(v: Volumes) {
  if (v.all === volumes.all && v.music === volumes.music && v.sounds === volumes.sounds) return
  volumes = { all: v.all, music: v.music, sounds: v.sounds }
  if (mix && mix.context === shared) apply(mix, true)
}

/** Takes a gain from where it is now to `to` in `seconds`: no click, whatever it was doing. */
export function fade(node: GainNode, to: number, seconds: number) {
  const gain = node.gain
  const t = node.context.currentTime
  gain.cancelScheduledValues(t)
  gain.setValueAtTime(gain.value, t)
  gain.linearRampToValueAtTime(to, t + seconds)
}

/** Samples as a mono AudioBuffer: it plays on any context, so it is kept across them. */
export function bufferOf(data: Float32Array, rate: number): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.max(1, data.length), sampleRate: rate, numberOfChannels: 1 })
  buffer.getChannelData(0).set(data)
  return buffer
}

function apply(m: Mix, glide: boolean) {
  const t = m.context.currentTime
  const set = (node: GainNode, gain: number) => {
    if (!glide) node.gain.value = gain
    else {
      node.gain.cancelScheduledValues(t)
      node.gain.setTargetAtTime(gain, t, 0.015)
    }
  }
  set(m.all, heardGain(volumes.all))
  set(m.music, heardGain(volumes.music) * MUSIC_LEVEL)
  set(m.sounds, heardGain(volumes.sounds))
}
