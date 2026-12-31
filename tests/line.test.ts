// A bad connection on purpose (runtime/net/line.ts): what a machine sends leaves late,
// unevenly or not at all, and the reliable channel keeps its order.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lined, setLine } from '../runtime/net/line'
import type { Peer } from '../runtime/net/net'

function peer() {
  const got: [string, string, number][] = []
  const p: Peer = {
    sendControl: (text) => void got.push(['control', text, performance.now()]),
    sendPlay: (text) => void got.push(['play', text, performance.now()]),
    onControl: () => {},
    onPlay: () => {},
    onClose: () => {},
    close: () => {},
  }
  return { p: lined(p), got }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  setLine(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a line made bad on purpose', () => {
  it('sends at once when none is set', () => {
    const { p, got } = peer()
    p.sendPlay('a')
    p.sendControl('b')
    expect(got.map((g) => g[1])).toEqual(['a', 'b'])
  })

  it('holds each message for its latency, and up to its jitter more', () => {
    const { p, got } = peer()
    setLine({ latency: 80, jitter: 40 })
    const start = performance.now()
    for (let i = 0; i < 50; i++) p.sendPlay(String(i))
    vi.advanceTimersByTime(79)
    expect(got.length).toBe(0)
    vi.advanceTimersByTime(42)
    expect(got.length).toBe(50)
    const waits = got.map((g) => g[2] - start)
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(80)
    expect(Math.max(...waits)).toBeLessThanOrEqual(121)
    // Uneven: they did not all leave together.
    expect(new Set(waits.map(Math.round)).size).toBeGreaterThan(5)
  })

  it('loses the share it is told to on the play channel, and nothing on the reliable one', () => {
    const { p, got } = peer()
    setLine({ loss: 0.5 })
    for (let i = 0; i < 400; i++) {
      p.sendPlay('p')
      p.sendControl(String(i))
    }
    vi.advanceTimersByTime(10)
    const play = got.filter((g) => g[0] === 'play').length
    expect(play).toBeGreaterThan(140)
    expect(play).toBeLessThan(260)
    expect(got.filter((g) => g[0] === 'control').map((g) => g[1])).toEqual(Array.from({ length: 400 }, (_, i) => String(i)))
  })

  it('keeps the reliable channel in order, also when the line is taken away while messages wait', () => {
    const { p, got } = peer()
    setLine({ latency: 50, jitter: 200 })
    for (let i = 0; i < 20; i++) p.sendControl(String(i))
    setLine(null)
    p.sendControl('last')
    vi.advanceTimersByTime(300)
    expect(got.map((g) => g[1])).toEqual([...Array.from({ length: 20 }, (_, i) => String(i)), 'last'])
  })

  it('refuses what is not a line, saying what one is', () => {
    expect(() => setLine({ latency: -5 })).toThrow('lucarne.line(): latency is milliseconds, from 0 to 2000 (got -5).')
    expect(() => setLine({ loss: 3 })).toThrow('loss is a share from 0 to 1')
  })
})
