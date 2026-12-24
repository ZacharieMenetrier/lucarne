// Reads the sounds drawn before the samples (until version 0.1.9): one texture for the whole
// sound, a speed, a grit, a glide and a ring. The textures are samples now, under the same names
// (sound/samples/), so an old sound reads as a drawing with that one sample, close to what it was.
// It is written as it is now the next time it is saved.

import type { Echo, Sound } from './sfx'

const TEXTURES = ['soft', 'retro', 'buzz', 'voice', 'pluck', 'twang', 'glass', 'metal', 'wood', 'click', 'water', 'slime', 'bird', 'sparkle', 'stream', 'creak', 'noise', 'wind', 'fire', 'rustle']
/** The textures that were a line rather than hits. */
const HELD = ['soft', 'retro', 'noise', 'buzz', 'voice', 'sparkle', 'stream', 'creak', 'wind', 'fire', 'rustle']
/** Those of them with a note of their own, where two pixels side by side were two notes. */
const TUNED = ['soft', 'retro', 'buzz', 'voice', 'creak']
const SPEEDS: Record<string, number> = { blink: 60, fast: 30, mid: 20, slow: 12 }
const ECHOES = ['a-little', 'some', 'lots', 'huge']
/** Seconds a ring took to die: a struck texture's when cut short, a line's when it had a tail. */
const DRY: Record<string, number> = { 'very-dry': 0.45, dry: 0.85 }
const TAIL: Record<string, number> = { ringing: 0.4, 'very-ringing': 1.2 }
/** A voice under this row growled, all of it. */
const GROWL = 7
const COLUMNS = 24, ROWS = 24, LOUDEST = 23

const clamp = (x: unknown, most: number, otherwise: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(most, Math.round(x))) : otherwise)

export function fromTexture(j: Record<string, unknown>): Sound {
  const texture = TEXTURES.includes(j.texture as string) ? (j.texture as string) : 'soft'
  let tempo = SPEEDS[j.speed as string] ?? 30
  const given = Array.isArray(j.pitch) ? j.pitch : []
  let pitch = Array.from({ length: Math.min(COLUMNS, given.length) }, (_, c) => (typeof given[c] === 'number' ? clamp(given[c], ROWS - 1, 0) : null))
  let volume = pitch.map((_, c) => clamp(Array.isArray(j.volume) ? j.volume[c] : undefined, LOUDEST, LOUDEST))
  // Side by side, two pixels are one note now. Where they were two, the drawing is twice as fine
  // and twice as fast, with an empty column between them.
  const held = HELD.includes(texture)
  const parts = (c: number) => pitch[c] !== null && pitch[c + 1] != null && (held ? pitch[c] !== pitch[c + 1] : true)
  if (j.glide !== true && (!held || TUNED.includes(texture)) && pitch.some((_, c) => parts(c))) {
    volume = volume.flatMap((v) => [v, v])
    pitch = pitch.flatMap((r, c) => [r, parts(c) || !held ? null : r])
    tempo *= 2
  }
  const dies = (held ? TAIL : DRY)[j.ring as string]
  while (pitch.length && pitch[pitch.length - 1] === null) pitch.pop()
  if (dies && pitch.length) {
    // Within the 24 columns when it can be: a drawing one still sees whole.
    const last = pitch.length - 1, n = Math.max(1, Math.min(Math.round(dies * tempo), Math.max(8, COLUMNS - 2 - last)))
    volume.length = last + 1
    for (let i = 1; i <= n; i++) {
      volume.push(Math.round(volume[last] * (1 - i / n)))
      if (held) pitch.push(pitch[last])
    }
  }
  return {
    tempo,
    echo: ECHOES.includes(j.echo as string) ? (j.echo as Echo) : 'off',
    level: clamp(j.level, LOUDEST, LOUDEST),
    instruments: [{ instrument: texture === 'voice' && pitch.every((r) => r === null || r < GROWL) ? 'growl' : texture, pitch }],
    volume,
  }
}
