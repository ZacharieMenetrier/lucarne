// The page's one audio context, shared by the editor's pages and the game: an iPad wants one.

let shared: AudioContext | null = null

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
    shared = new AudioContext({ sampleRate: offRate() })
    // A game plays its sounds from its updates, never from a click: the first key or touch
    // lets them be heard (a game opened with ?play starts without one).
    for (const type of ['keydown', 'pointerdown', 'touchend']) window.addEventListener(type, wake, { capture: true })
  }
  wake()
  return shared
}

/**
 * A rate the sound output is not at. In Safari (the Mac web app, 2026-12-02), the output at the
 * device's own rate can go silent and stay so until the app is quit (a reload is not enough):
 * every context at that rate runs but is not heard, while one at another rate, resampled on
 * its way out, still is. Music and sounds are made at whatever rate the context has.
 */
function offRate(): number {
  const probe = new AudioContext()
  const device = probe.sampleRate
  void probe.close()
  return device === 48000 ? 44100 : 48000
}

/** Not only "suspended": Safari also has "interrupted", which is where a change of audio
 *  session (singing) or another app taking the sound leaves it, silent until resumed. */
function wake() {
  if (shared && shared.state !== 'running' && shared.state !== 'closed') void shared.resume()
}
