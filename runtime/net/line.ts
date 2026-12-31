// A bad connection, on purpose: what this machine sends leaves late, unevenly, or not at all.
//
// Two windows on one computer are joined by a perfect line, and a game that feels right there
// says nothing of how it feels across a town. So a person (or a script) trying a game sets the
// line of each window with the test handle, `lucarne.line({ latency: 80, jitter: 30, loss: 0.1 })`,
// and plays the game as a far-away player would; `lucarne.line(null)` gives the real line
// back. It is a tool for trying a game, never something a game sets: the handle only exists
// in the editor's Play.
//
// Only what this machine sends is held back (each window sets its own, so the way there and
// the way back can differ). The reliable channel keeps its order and loses nothing; the play
// channel may lose a message and let one overtake another, as the real one does.

import type { Peer } from './net'

/** How this machine's messages leave. */
export interface Line {
  /** Milliseconds each message waits before it leaves. */
  latency?: number
  /** Up to this many more, at random, each message its own. */
  jitter?: number
  /** The share of the play channel's messages that never leave, 0 to 1. */
  loss?: number
}

let line: Line | null = null

/** @internal Sets how this machine's messages leave from now on (null: at once, all of them). */
export function setLine(to: Line | null) {
  if (to !== null) {
    const bad = (['latency', 'jitter', 'loss'] as const).find((k) => to[k] !== undefined && !(typeof to[k] === 'number' && to[k]! >= 0 && to[k]! <= (k === 'loss' ? 1 : 2000)))
    if (bad) throw new Error(`lucarne.line(): ${bad} is ${bad === 'loss' ? 'a share from 0 to 1' : 'milliseconds, from 0 to 2000'} (got ${String(to[bad])}).`)
  }
  line = to && (to.latency || to.jitter || to.loss) ? { ...to } : null
}

/** @internal The line set, or null. */
export function lineNow(): Line | null {
  return line
}

/** @internal `peer`, whose sends go through the line set at the time of each. */
export function lined(peer: Peer): Peer {
  /** When the last reliable message leaves: the next one never before it. */
  let last = 0
  const wait = (l: Line) => (l.latency ?? 0) + Math.random() * (l.jitter ?? 0)
  const send = peer.sendPlay.bind(peer)
  const sendControl = peer.sendControl.bind(peer)
  peer.sendPlay = (text) => {
    if (!line) return send(text)
    if (Math.random() < (line.loss ?? 0)) return
    setTimeout(() => {
      try {
        send(text)
      } catch {
        // The connection closed meanwhile.
      }
    }, wait(line))
  }
  peer.sendControl = (text) => {
    const now = performance.now()
    if (!line && last <= now) return sendControl(text)
    last = Math.max(last, now + (line ? wait(line) : 0))
    setTimeout(() => {
      try {
        sendControl(text)
      } catch {
        // The connection closed meanwhile.
      }
    }, last - now)
  }
  return peer
}
