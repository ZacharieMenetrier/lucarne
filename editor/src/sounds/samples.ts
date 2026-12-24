// The samples as the Sounds page shows them: a palette, each with its color, the same in every
// sound, so that a drawing's colors say what it is made of. A sample is an instrument
// (music/instruments.ts): the engine's made for sounds first, in the order below (tones, strings
// and bells, knocks and wet things, what lives or moves, air and debris), then the songs' ones.

import type { InstrumentEntry } from '../music/instruments'

/** The engine's samples made for sounds (runtime/sound/samples/), and their colors. */
const COLORS: Record<string, string> = {
  soft: '#6fe3b2',
  retro: '#ffd23f',
  buzz: '#d6f53c',
  sparkle: '#b77dff',
  pluck: '#ff9f5a',
  twang: '#e2c46b',
  glass: '#6cc6ff',
  metal: '#a9b6c8',
  click: '#c4a6ff',
  wood: '#c98a52',
  slime: '#8be04a',
  water: '#22c3d6',
  voice: '#ff5c5c',
  growl: '#b8404f',
  bird: '#ff8de0',
  creak: '#9a7560',
  noise: '#ff7aa8',
  boom: '#8f6bff',
  wind: '#e4eef5',
  stream: '#4a7dff',
  fire: '#ff6a1f',
  rustle: '#a8a05a',
}
const ORDER = Object.keys(COLORS)

/** A hue (0 to 1) as a color, softer than those above: they stand out from the songs' instruments. */
function softColor(hue: number): string {
  const part = (at: number) => {
    const k = (at + hue * 12) % 12
    return Math.round(255 * (0.66 - 0.2 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0')
  }
  return `#${part(0)}${part(8)}${part(4)}`
}

/** A sample's color. One not above takes one from its name: the same in every sound. */
export function sampleColor(name: string): string {
  if (COLORS[name]) return COLORS[name]
  let n = 0
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0
  // Names a letter apart end far apart.
  return softColor((n * 0.618034) % 1)
}

export interface SampleGroup {
  /** Over its samples; none over the first, which are what the panel is for. */
  title: string
  names: string[]
}

/** The palette's groups: the game's own, those made for sounds, then the songs' instruments and drums. */
export function sampleGroups(list: readonly InstrumentEntry[]): SampleGroup[] {
  const of = (keep: (i: InstrumentEntry) => boolean) => list.filter(keep).map((i) => i.name)
  return [
    { title: 'This game', names: of((i) => i.own) },
    { title: 'Sounds', names: of((i) => i.sample).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)) },
    { title: 'Instruments', names: of((i) => !i.own && !i.sample && !i.drum) },
    { title: 'Drums', names: of((i) => !i.own && !i.sample && i.drum) },
  ].filter((g) => g.names.length)
}
