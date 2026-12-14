// A small timer for the benchmarks: runs a piece of work a few times and prints how long
// it took (the median, and the slowest), next to its budget when it has one.
//
//   measure('one update', () => { startUpdate(); updateWorld() }, { setup, runs: 10, budget: 16.7 })

import { it } from 'vitest'

/**
 * A displayed frame's CPU side (building the frame, sorting, writing the vertices). It shares
 * one display frame (16.7 ms at 60 Hz) with the update that came before and with the GPU, which
 * node cannot measure: 4 ms leaves both their room. Measured 0.06 ms (the big game) to 0.8 ms
 * (15,000 actors on one screen's maps) when the WebGL2 pipeline was built.
 */
export const FRAME_BUDGET = 4

export interface Measure {
  /** Runs once before the first run, not timed: what every run shares. */
  prepare?: () => void | Promise<void>
  /** Runs before every run, not timed. */
  setup?: () => void | Promise<void>
  runs?: number
  /**
   * What it should take at most, in milliseconds: 16.7 for an update; FRAME_BUDGET for a
   * frame's CPU side.
   */
  budget?: number
}

export function measure(name: string, fn: () => unknown, { prepare, setup, runs = 10, budget }: Measure = {}) {
  it(name, async ({ task }) => {
    await prepare?.()
    const times: number[] = []
    for (let i = 0; i < runs; i++) {
      await setup?.()
      const start = performance.now()
      await fn()
      times.push(performance.now() - start)
    }
    times.sort((a, b) => a - b)
    const median = times[times.length >> 1]
    const worst = times[times.length - 1]
    const over = budget !== undefined && median > budget ? `  OVER ${budget} ms` : ''
    const label = task.suite?.name ? `${task.suite.name}: ${name}` : name
    console.log(`${label.padEnd(72)} ${median.toFixed(2).padStart(9)} ms  (slowest ${worst.toFixed(2)} ms)${over}`)
  }, 120_000)
}
