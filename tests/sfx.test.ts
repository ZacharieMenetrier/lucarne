import { describe, expect, it } from 'vitest'
import { RATE, instrument } from '../runtime/sound/sound'
import {
  LOUDEST, MAX_COLUMNS, MAX_TEMPO, MIN_TEMPO, ROWS, drawnSeconds, emptySound, lastColumn, parseSound, renderLoop, renderPixel, renderSound,
  rowNote, rowOf, serializeSound, volumeAt, volumeGain, type Sound,
} from '../runtime/sound/sfx'
import { SoundEditor, randomSound, vary } from '../editor/src/sounds/sfx'
import { SAMPLES, sample } from './samples'

const FILES = Object.fromEntries(
  Object.entries(import.meta.glob('../editor/sounds/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>).map(([p, t]) => [p.replace(/^.*\//, '').replace(/\.json$/, ''), t]),
)
const drawing = (instruments: Record<string, (number | null)[]>, more: Partial<Sound> = {}): Sound => ({
  ...emptySound(), ...more, instruments: Object.entries(instruments).map(([instrument, pitch]) => ({ instrument, pitch })),
})
const peak = (d: Float32Array, from = 0, to = d.length) => d.subarray(from, to).reduce((m, v) => Math.max(m, Math.abs(v)), 0)
/** The same dice every time. */
const dice = (seed = 1) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)

describe('sound files', () => {
  it('round-trip, writing only what is not the default', () => {
    const s = drawing({ glass: [12, null, null, 5], boom: [3] }, { volume: [23, 4] })
    const text = serializeSound(s)
    expect(JSON.parse(text)).toEqual({ instruments: { glass: [12, null, null, 5], boom: [3] }, volume: [23, 4] })
    expect(parseSound(text)).toEqual(s)
    const all = { ...s, tempo: 60, echo: 'lots' as const, level: 10 }
    expect(parseSound(serializeSound(all))).toEqual(all)
  })

  it('brings values in range, and drops what says nothing', () => {
    const s = parseSound('{"tempo":999,"echo":"nope","instruments":{"a":[40,-1,null,null],"b":[null]},"volume":[99,5,5,5]}')
    expect(s).toEqual({ tempo: MAX_TEMPO, echo: 'off', level: LOUDEST, instruments: [{ instrument: 'a', pitch: [23, 0] }], volume: [23, 5] })
    expect(parseSound('{"tempo":0}').tempo).toBe(MIN_TEMPO)
    expect(parseSound(JSON.stringify({ instruments: { a: Array(999).fill(1) } })).instruments[0].pitch.length).toBe(MAX_COLUMNS)
  })

  it('say what is wrong with instruments that are not lists of rows', () => {
    expect(() => parseSound('{"instruments":[]}')).toThrow(/instruments is an object/)
    expect(() => parseSound('{"instruments":{"soft":3}}')).toThrow(/soft is a list of rows/)
    expect(() => parseSound('[]')).toThrow('not a sound')
  })

  it('of before the samples are read: their texture is the sample of that name, their speed the tempo', () => {
    const s = parseSound('{"texture":"glass","speed":"slow","pitch":[12,null,5],"volume":[23,23,10]}')
    expect(s.instruments.map((p) => p.instrument)).toEqual(['glass'])
    expect(s.instruments[0].pitch.filter((r) => r !== null)).toEqual(expect.arrayContaining([12, 5]))
    // Written back, it is a sound as any other.
    expect(serializeSound(s)).not.toContain('texture')
    expect(parseSound(serializeSound(s))).toEqual(s)
    expect(lastColumn(parseSound('{"texture":"nope","pitch":[]}'))).toBe(-1)
  })

  it('the presets are all read, use the samples there are, and make a sound that fits the grid', () => {
    expect(Object.keys(FILES).length).toBe(39)
    for (const [name, text] of Object.entries(FILES)) {
      const s = parseSound(text)
      expect(serializeSound(s), name).toBe(text)
      for (const p of s.instruments) expect(sample(p.instrument), `${name}: ${p.instrument}`).toBeDefined()
      expect(peak(renderSound(s, sample)!), name).toBeGreaterThan(0)
    }
  })
})

describe('making a sound', () => {
  it('rows are a pentatonic scale from C2, and a sample is tried at the one nearest its note', () => {
    expect([0, 1, 2, 3, 4, 5].map(rowNote)).toEqual([36, 38, 40, 43, 45, 48])
    expect(rowNote(ROWS - 1)).toBe(91)
    expect(rowOf(60)).toBe(10)
    expect(rowOf(null)).toBe(10)
  })

  it('nothing drawn, or only a sample there is not, is no sound', () => {
    expect(renderSound(emptySound(), sample)).toBeNull()
    expect(renderSound(drawing({ gone: [3] }), sample)).toBeNull()
    expect(renderLoop(emptySound(), sample)).toBeNull()
    // The others are still heard.
    expect(renderSound(drawing({ gone: [3], soft: [12] }), sample)).not.toBeNull()
  })

  it('every sample makes a sound on every row, in 16-bit steps, as long as drawn at least', () => {
    expect(SAMPLES.size).toBe(22)
    for (const [name, i] of SAMPLES) {
      const s = drawing({ [name]: Array.from({ length: ROWS }, (_, c) => c) })
      const d = renderSound(s, sample)!
      if (i.held) expect(d.length, name).toBeGreaterThan(0.9 * drawnSeconds(s) * RATE)
      let sum = 0
      for (const v of d) {
        sum += v
        if (Math.abs(v * 32767 - Math.round(v * 32767)) > 0.01) throw new Error(`${name}: not a 16-bit step`)
      }
      expect(Math.abs(sum / d.length), name).toBeLessThan(0.02)
      expect(peak(d), name).toBeGreaterThan(0.5)
      expect(peak(d)).toBeLessThanOrEqual(1)
    }
  })

  it('a sample that lasts sounds as long as it is drawn, one that dies out rings to its end', () => {
    const [soft, glass] = [1, 12].map((n) => renderSound(drawing({ soft: Array(n).fill(10) }), sample)!.length).concat(renderSound(drawing({ glass: [10] }), sample)!.length).slice(1)
    expect(renderSound(drawing({ soft: [10] }), sample)!.length).toBeLessThan(0.2 * RATE)
    expect(soft / RATE).toBeCloseTo(12 / 30, 0)
    expect(glass).toBeGreaterThan(0.3 * RATE)
  })

  it('neighbours slide into each other; an empty column starts a new note', () => {
    // A click at the start of the recording, then silence: heard once a note.
    const data = new Float32Array(RATE)
    data[8] = 1
    const tick = instrument(data, 60)
    const hits = (pitch: (number | null)[]) => {
      const d = renderSound(drawing({ tick: pitch }), () => tick)!
      let n = 0, last = -RATE
      d.forEach((v, i) => {
        if (Math.abs(v) < 0.3) return
        if (i - last > 100) n++
        last = i
      })
      return n
    }
    expect(hits([10, 10, 10])).toBe(1)
    expect(hits([10, null, 10])).toBe(2)
  })

  it('a column’s volume is that of all that sounds in it, what rings too: 0 cuts it', () => {
    const column = RATE / 30
    const cut = renderSound(drawing({ glass: [10] }, { volume: [23, 23, 0] }), sample)!
    expect(cut.length).toBeLessThan(4 * column)
    const s = drawing({ soft: Array(12).fill(10) }, { volume: [...Array(6).fill(23), 6] })
    expect(volumeAt(s, 11)).toBe(6)
    const d = renderSound(s, sample)!
    expect(peak(d, 9 * column, 10 * column) / peak(d, 2 * column, 4 * column)).toBeCloseTo(volumeGain(6), 1)
  })

  it('the level makes the whole sound quieter, even one pixel', () => {
    const s = drawing({ soft: [12] })
    const loud = peak(renderSound(s, sample)!)
    s.level = LOUDEST - 13
    expect(peak(renderSound(s, sample)!) / loud).toBeCloseTo(volumeGain(s.level), 2)
  })

  it('the echo repeats the sound after its delay, and makes it longer', () => {
    const dry = renderSound(drawing({ click: [12] }), sample)!
    const wet = renderSound(drawing({ click: [12] }, { echo: 'lots' }), sample)!
    expect(wet.length).toBeGreaterThan(dry.length + RATE)
    // A click, then its first repeat 0.2 s later (louder than the room around it).
    const at = Math.round(0.2 * RATE)
    expect(peak(wet, at - 40, at + 200)).toBeGreaterThan(2 * peak(wet, at - 600, at - 300))
  })

  it('a loop strikes a sample that rings each time round, even drawn from its first column to its last', () => {
    for (const [instrument, pitch] of [['pluck', [12]], ['wood', [12, 13, 14]], ['stream', [12]]] as const) {
      const { data, start } = renderLoop({ ...emptySound(), tempo: 4, instruments: [{ instrument, pitch: [...pitch] }] }, sample)!
      expect(data.subarray(start).reduce((peak, v) => Math.max(peak, Math.abs(v)), 0), instrument).toBeGreaterThan(0.5)
    }
  })

  it('a loop is the first time round, then the loop to repeat, without a seam', () => {
    for (const [name, pitch, echo] of [['fire', Array(20).fill(5), 'off'], ['stream', Array(12).fill(10), 'lots'], ['retro', [19, 19, null, 21], 'off'], ['metal', [10, null, null, 14], 'some']] as const) {
      const s = drawing({ [name]: [...pitch] }, { echo })
      const { data, start } = renderLoop(s, sample)!
      const round = data.length - start
      // At least 2 s (a short drawing over and over), a whole number of times the drawing.
      // Its start is moved a hair, to where its wave meets the end's.
      const once = drawnSeconds(s) * RATE
      expect(Math.abs(round - Math.round(round / once) * once) / RATE, name).toBeLessThan(0.03)
      expect(round, name).toBeGreaterThanOrEqual(2 * RATE - 1)
      // Going round, from its end to its start, is no bigger a step than the sound's own.
      let step = 0
      for (let i = start + 1; i < data.length; i++) step = Math.max(step, Math.abs(data[i] - data[i - 1]))
      expect(Math.abs(data[start] - data[data.length - 1]), name).toBeLessThanOrEqual(step)
    }
  })

  it('a pixel is heard alone, as loud as it is drawn', () => {
    const i = sample('soft')!
    expect(peak(renderPixel(i, 10, 10)!) / peak(renderPixel(i, 10, LOUDEST)!)).toBeCloseTo(volumeGain(10), 2)
    expect(renderPixel(i, 10, LOUDEST, 0.1)!.length).toBeLessThan(0.25 * RATE)
  })
})

describe('SoundEditor', () => {
  const open = (sound = emptySound()) => {
    const ed = new SoundEditor()
    const edits: string[] = []
    ed.onEdit = (n) => edits.push(n)
    ed.open('beep', sound)
    return { ed, edits }
  }
  const press = (ed: SoundEditor, col: number, row: number, erase = false) => {
    ed.down(col, row, erase)
    ed.up()
  }
  const drawn = (ed: SoundEditor) => Object.fromEntries(ed.sound!.instruments.map((p) => [p.instrument, p.pitch]))

  it('a stroke draws a line of pixels, one undo', () => {
    const { ed, edits } = open()
    ed.down(0, 0)
    ed.move(4, 8)
    ed.up()
    expect(drawn(ed)).toEqual({ soft: [0, 2, 4, 6, 8] })
    expect(edits).toEqual(['beep'])
    ed.undo()
    expect(lastColumn(ed.sound!)).toBe(-1)
    ed.redo()
    expect(drawn(ed).soft[4]).toBe(8)
  })

  it('each sample has a pixel a column, several samples in one column; a cell holds one', () => {
    const { ed } = open()
    press(ed, 2, 5)
    ed.pick('boom')
    press(ed, 2, 9)
    expect(drawn(ed)).toEqual({ soft: [null, null, 5], boom: [null, null, 9] })
    press(ed, 2, 12)
    expect(drawn(ed).boom).toEqual([null, null, 12])
    // Over the other's pixel: it takes its place.
    press(ed, 2, 5)
    expect(drawn(ed)).toEqual({ boom: [null, null, 5] })
  })

  it('pressing on a pixel of the sample in hand erases it, and only it', () => {
    const { ed } = open(drawing({ soft: [5, 5, 5], boom: [9, 9, 9] }))
    ed.down(0, 5)
    ed.move(1, 5)
    ed.up()
    expect(drawn(ed)).toEqual({ soft: [null, null, 5], boom: [9, 9, 9] })
  })

  it('the eraser and the right button take any sample’s pixels, all those on the way', () => {
    const { ed } = open(drawing({ soft: [2, 5], boom: [9, 9, 9] }))
    press(ed, 1, 5, true)
    expect(drawn(ed)).toEqual({ soft: [2], boom: [9, 9, 9] })
    ed.setTool('eraser')
    ed.down(0, 0)
    ed.move(0, 20)
    ed.up()
    expect(drawn(ed)).toEqual({ boom: [null, 9, 9] })
    // An empty cell: nothing to undo.
    const before = serializeSound(ed.sound!)
    press(ed, 5, 5)
    expect(serializeSound(ed.sound!)).toBe(before)
  })

  it('the volumes are dragged with any tool, each column alone, heard where there is a pixel', () => {
    const { ed } = open(drawing({ soft: [null, 7, null, null, 7] }))
    const heard: unknown[][] = []
    ed.onPlace = (...a) => heard.push(a)
    ed.setTool('eraser')
    ed.downVolume(0, 10)
    ed.move(2, 12)
    ed.up()
    expect(ed.sound!.volume).toEqual([10, 11, 12, LOUDEST])
    expect(heard).toEqual([['soft', 7, 11]])
    // Past the last pixel, to cut what rings.
    ed.downVolume(6, 0)
    ed.up()
    expect(ed.sound!.volume).toEqual([10, 11, 12, 23, 23, 23, 0])
  })

  it('a pixel drawn after the sound died out is heard', () => {
    const { ed } = open(drawing({ soft: [5, 5, 5] }, { volume: [23, 12, 2] }))
    press(ed, 4, 5)
    expect([0, 1, 2, 3, 4].map((c) => volumeAt(ed.sound!, c))).toEqual([23, 12, 2, 2, 23])
  })

  it('one stroke goes on as far as a drawing can, and no further', () => {
    const { ed, edits } = open()
    ed.down(0, 5)
    ed.move(60, 5)
    ed.move(MAX_COLUMNS + 9, 5)
    ed.up()
    expect(drawn(ed)).toEqual({ soft: Array(MAX_COLUMNS).fill(5) })
    expect(edits.length).toBe(1)
  })

  it('opening a sound takes one of its samples in hand', () => {
    const { ed } = open(drawing({ glass: [1], boom: [2] }))
    expect(ed.instrument).toBe('glass')
    ed.pick('boom')
    ed.open('other', drawing({ wood: [1], boom: [2] }))
    expect(ed.instrument).toBe('boom')
    ed.open('empty', emptySound())
    expect(ed.instrument).toBe('boom')
  })

  it('settings, clear and a replaced sound are each one undo', () => {
    const { ed, edits } = open()
    ed.set('tempo', 60)
    ed.set('tempo', 60)
    expect(edits.length).toBe(1)
    press(ed, 0, 3)
    ed.clear()
    expect(ed.sound).toMatchObject({ tempo: 60, instruments: [] })
    ed.replace(parseSound(FILES.coin))
    ed.undo()
    ed.undo()
    expect(drawn(ed)).toEqual({ soft: [3] })
  })
})

describe('the die', () => {
  it('makes up sounds that are heard, of the samples there are', () => {
    const random = dice()
    for (let i = 0; i < 200; i++) {
      const s = randomSound(random)
      for (const p of s.instruments) expect(sample(p.instrument), p.instrument).toBeDefined()
      expect(parseSound(serializeSound(s))).toEqual(s)
      expect(lastColumn(s)).toBeGreaterThanOrEqual(0)
      expect(lastColumn(s)).toBeLessThan(24)
    }
  })

  it('varies the sound there is: another one, of the same samples and columns', () => {
    const random = dice(7)
    for (const [name, text] of Object.entries(FILES)) {
      const s = parseSound(text), other = vary(s, random)
      expect(serializeSound(other), name).not.toBe(text)
      expect(serializeSound(s), name).toBe(text)
      expect(other.instruments.map((p) => [p.instrument, p.pitch.map((r) => r === null)]), name).toEqual(s.instruments.map((p) => [p.instrument, p.pitch.map((r) => r === null)]))
      expect(parseSound(serializeSound(other)), name).toEqual(other)
    }
    expect(lastColumn(vary(emptySound(), random))).toBeGreaterThanOrEqual(0)
  })
})
