import { describe, expect, it } from 'vitest'
import { RATE } from '../runtime/sound/sound'
import { COLUMNS, LOUDEST, SPEED_SECONDS, TEXTURES, drawnSeconds, emptySound, lastColumn, parseSound, renderDry, renderLoop, renderSound, rowFrequency, serializeSound, synthesize, volumeGain } from '../runtime/sound/sfx'
import { SoundEditor } from '../editor/src/sounds/sfx'

const FILES = Object.fromEntries(
  Object.entries(import.meta.glob('../editor/sounds/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>).map(([p, t]) => [p.replace(/^.*\//, '').replace(/\.json$/, ''), t]),
)
const preset = (name: string) => parseSound(FILES[name])

describe('sound files', () => {
  it('round-trip, writing only what is not the default', () => {
    const s = emptySound()
    s.texture = 'glass'
    s.pitch[0] = 12
    s.pitch[3] = 5
    s.volume[1] = 4
    const text = serializeSound(s)
    expect(JSON.parse(text)).toEqual({ texture: 'glass', pitch: [12, null, null, 5], volume: [23, 4] })
    expect(parseSound(text)).toEqual(s)
  })

  it('fills missing columns and clamps values', () => {
    const s = parseSound('{"texture":"nope","pitch":[40,-1],"volume":[99]}')
    expect(s.texture).toBe('soft')
    expect(s.pitch.length).toBe(COLUMNS)
    expect(s.pitch.slice(0, 3)).toEqual([23, 0, null])
    expect(s.volume[0]).toBe(LOUDEST)
  })

  it('the preset sounds all read and make a sound', () => {
    expect(Object.keys(FILES).length).toBe(39)
    for (const [name, text] of Object.entries(FILES)) {
      const s = parseSound(text)
      expect(lastColumn(s), name).toBeGreaterThanOrEqual(0)
      expect(serializeSound(s)).toBe(text)
    }
  })
})

describe('making a sound', () => {
  it('rows are a pentatonic scale from C2', () => {
    expect(rowFrequency(0)).toBeCloseTo(65.41, 1)
    expect(rowFrequency(5)).toBeCloseTo(130.81, 1)
    expect(rowFrequency(23)).toBeCloseTo(1567.98, 0)
  })

  it('nothing drawn is no sound', () => {
    expect(synthesize(emptySound())).toBeNull()
  })

  it('every texture makes a sound at 16 kHz in 16-bit steps, as long as drawn at least', async () => {
    for (const texture of TEXTURES) {
      const s = preset('jump')
      s.texture = texture
      const d = renderSound(s)!
      expect(d.length, texture).toBeGreaterThanOrEqual(Math.floor(5 * SPEED_SECONDS[s.speed] * RATE))
      // Plain checks per sample and one expect per texture: an expect for each of the
      // samples took over 5 s on a CI runner and timed the release out.
      let peak = 0
      const off = d.findIndex(x => !Number.isFinite(x) || Math.abs(x * 32767 - Math.round(x * 32767)) >= 0.005)
      expect(off, `${texture}: sample ${off} is ${d[off]}`).toBe(-1)
      for (const x of d) peak = Math.max(peak, Math.abs(x))
      expect(peak, texture).toBeGreaterThan(0.5)
      expect(peak).toBeLessThanOrEqual(1)
    }
  })

  it('the newer textures play every row without drifting', () => {
    for (const texture of ['buzz', 'voice', 'twang', 'slime', 'bird', 'sparkle', 'stream', 'creak', 'wind', 'fire', 'rustle'] as const) {
      for (const glide of [false, true]) {
        const s = emptySound()
        Object.assign(s, { texture, glide })
        for (let c = 0; c < COLUMNS; c++) s.pitch[c] = c
        const d = synthesize(s)!
        let sum = 0
        for (const x of d) sum += x
        expect(Number.isFinite(sum), texture).toBe(true)
        expect(Math.abs(sum / d.length), texture).toBeLessThan(0.02)
      }
    }
  })

  it('a struck voice of its own (twang, bird, slime) is cut short by the next hit', () => {
    for (const texture of ['twang', 'bird', 'slime'] as const) {
      const s = emptySound()
      Object.assign(s, { texture, ring: 'very-ringing' })
      s.pitch[0] = 5
      s.pitch[10] = 5
      s.volume[10] = 0
      const d = renderDry(s)!
      const col = Math.round(SPEED_SECONDS.fast * RATE)
      const peak = (a: number, b: number) => Math.max(...d.slice(a, b).map(Math.abs))
      // Well after the second, quiet hit: the first is no longer ringing over it.
      expect(peak(12 * col, 14 * col), texture).toBeLessThan(peak(0, col) / 10)
    }
  })

  it('a loop is the first time round, then the loop to repeat, without a seam', () => {
    for (const [name, texture, echo] of [['campfire', 'fire', 'off'], ['stream', 'stream', 'lots'], ['coin', 'retro', 'off'], ['metal-ping', 'metal', 'some']] as const) {
      const s = preset(name)
      Object.assign(s, { texture, echo })
      const { data, start } = renderLoop(s)!
      const round = data.length - start
      // At least 2 s (a short drawing over and over), a whole number of times the drawing; once
      // for a struck texture of partials.
      const times = round / (drawnSeconds(s) * RATE)
      expect(Math.abs(times - Math.round(times)), name).toBeLessThan(0.01)
      if (texture === 'metal') expect(Math.round(times)).toBe(1)
      else expect(round, name).toBeGreaterThanOrEqual(2 * RATE - 1)
      // Going round, from its end to its start, is no bigger a step than the sound's own.
      let step = 0
      for (let i = start + 1; i < data.length; i++) step = Math.max(step, Math.abs(data[i] - data[i - 1]))
      expect(Math.abs(data[start] - data[data.length - 1]), name).toBeLessThanOrEqual(step)
    }
  })

  it('a steady line loops at a steady level, crossing from its end into its start', () => {
    // Just after going round, against the whole loop, over a few loops (they flutter).
    for (const texture of ['soft', 'retro', 'noise'] as const) {
      let after = 0, all = 0
      for (let k = 0; k < 8; k++) {
        const s = emptySound()
        Object.assign(s, { texture, speed: 'mid' })
        for (let c = 0; c < 8; c++) s.pitch[c] = 10
        const { data, start } = renderLoop(s)!
        for (let i = start; i < start + 240; i++) after += data[i] ** 2 / 240
        for (let i = start; i < data.length; i++) all += data[i] ** 2 / (data.length - start)
      }
      expect(Math.sqrt(after / all), texture).toBeGreaterThan(0.85)
    }
  })

  it('the echo repeats the sound after its delay, and makes it longer', () => {
    const s = emptySound()
    s.texture = 'click'
    s.pitch[0] = 12
    const dry = renderSound(s)!
    s.echo = 'lots'
    const wet = renderSound(s)!
    expect(wet.length).toBeGreaterThan(dry.length + RATE)
    // A click, then its first repeat 0.2 s later (louder than the room around it).
    const level = (a: number, b: number) => Math.max(...wet.slice(a, b).map(Math.abs))
    const at = Math.round(0.2 * RATE)
    expect(level(at - 40, at + 200)).toBeGreaterThan(2 * level(at - 600, at - 300))
  })

  it('a quiet column is quieter', () => {
    const s = emptySound()
    s.pitch[0] = s.pitch[10] = 12
    s.volume[10] = 0
    const d = renderDry(s)!
    const col = Math.round(SPEED_SECONDS.fast * RATE)
    const peak = (a: number) => Math.max(...d.slice(a, a + col).map(Math.abs))
    expect(peak(10 * col)).toBeLessThan(peak(0) / 10)
  })

  it('the level makes the whole sound quieter, even one pixel', () => {
    const s = emptySound()
    s.pitch[0] = 12
    const peak = (d: Float32Array) => Math.max(...d.map(Math.abs))
    const loud = peak(renderSound(s)!)
    s.level = LOUDEST - 13
    expect(peak(renderSound(s)!) / loud).toBeCloseTo(volumeGain(s.level), 1)
  })

  it('the level is kept in the file only when it is not the loudest', () => {
    const s = emptySound()
    expect(serializeSound(s)).not.toContain('level')
    s.level = 10
    expect(parseSound(serializeSound(s)).level).toBe(10)
  })
})

describe('SoundEditor', () => {
  const open = () => {
    const ed = new SoundEditor()
    const edits: string[] = []
    ed.onEdit = (n) => edits.push(n)
    ed.open('beep', emptySound())
    return { ed, edits }
  }

  it('a stroke draws a line of pixels, one undo', () => {
    const { ed, edits } = open()
    ed.down(0, 0)
    ed.move(4, 8)
    ed.up()
    expect(ed.sound!.pitch.slice(0, 6)).toEqual([0, 2, 4, 6, 8, null])
    expect(edits).toEqual(['beep'])
    ed.undo()
    expect(lastColumn(ed.sound!)).toBe(-1)
    ed.redo()
    expect(ed.sound!.pitch[4]).toBe(8)
  })

  it('pressing on a pixel erases, the eraser erases, the right button erases', () => {
    const { ed } = open()
    ed.down(2, 5)
    ed.up()
    ed.down(2, 5)
    ed.move(3, 5)
    ed.up()
    expect(ed.sound!.pitch[2]).toBeNull()
    ed.down(1, 1)
    ed.up()
    ed.down(1, 9, true)
    ed.up()
    expect(ed.sound!.pitch[1]).toBeNull()
    ed.down(0, 3)
    ed.up()
    ed.setTool('eraser')
    ed.down(0, 20)
    ed.up()
    expect(ed.sound!.pitch[0]).toBeNull()
  })

  it('the volume tool sets each column, heard where there is a pixel', () => {
    const { ed } = open()
    const heard: number[][] = []
    ed.onPlace = (r, v) => heard.push([r, v])
    ed.down(1, 7)
    ed.up()
    ed.setTool('volume')
    ed.down(0, 10)
    ed.move(2, 12)
    ed.up()
    expect(ed.sound!.volume.slice(0, 4)).toEqual([10, 11, 12, LOUDEST])
    expect(ed.sound!.pitch[1]).toBe(7)
    expect(heard).toEqual([[7, LOUDEST], [7, 11]])
  })

  it('settings, clear and a replaced sound are each one undo', () => {
    const { ed, edits } = open()
    ed.set('texture', 'metal')
    ed.set('texture', 'metal')
    expect(edits.length).toBe(1)
    ed.down(0, 3)
    ed.up()
    ed.clear()
    expect(ed.sound!.texture).toBe('metal')
    expect(lastColumn(ed.sound!)).toBe(-1)
    ed.replace(preset('coin'))
    expect(ed.sound!.texture).toBe('retro')
    ed.undo()
    ed.undo()
    expect(ed.sound!.pitch[0]).toBe(3)
  })
})
