// The page's one audio context, shared by the editor's pages and the game: an iPad wants one.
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
      // it to play-and-record for a while, editor/src/microphone.ts).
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
