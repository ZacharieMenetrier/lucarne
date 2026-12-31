// What goes over the network from the server to a player's machine: the part of the world
// that player sees, as text, and only what changed.
//
// A snapshot is a set of named parts, each a piece of text (see snapshot.ts for what they
// hold): an actor's kind, its place, its fields, a service's fields, the players, the maps, the
// player's camera. A part that reads the same as before is not sent again.
//
// Packets are lost or come out of order (the play channel never resends: an old snapshot is
// worth nothing). So each packet is the difference from a snapshot the machine said it has
// (its last acknowledged one), and stands on its own; with none acknowledged yet, it is a whole
// snapshot. The server keeps the snapshots it sent until a later one is acknowledged.

/** A snapshot: its parts, by name. */
export type Parts = Map<string, string>

/**
 * The difference from one snapshot to the next, as sent: the parts that changed, and the names
 * of those gone. A long part of which a little changed (an actor's fields, one of them a
 * counter) is sent as that little: [name, text, same at the start, same at the end], the
 * numbers of characters kept from the part as it was.
 */
export interface Delta {
  s?: ([string, string] | [string, string, number, number])[]
  d?: string[]
}

/** A part shorter than this is sent whole: saying what to keep would be as long. */
const LONG = 24

/** What changed from `base` (null: nothing known) to `next`. */
export function diff(base: Parts | null, next: Parts): Delta {
  const out: Delta = {}
  for (const [name, text] of next) {
    const was = base?.get(name)
    if (was === text) continue
    if (was === undefined || text.length < LONG) {
      ;(out.s ??= []).push([name, text])
      continue
    }
    const most = Math.min(was.length, text.length)
    let start = 0
    while (start < most && was.charCodeAt(start) === text.charCodeAt(start)) start++
    let end = 0
    while (end < most - start && was.charCodeAt(was.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++
    // Never between the two halves of a character outside the basic plane: each side stays valid text.
    while (start > 0 && (text.charCodeAt(start) & 0xfc00) === 0xdc00) start--
    while (end > 0 && (text.charCodeAt(text.length - end) & 0xfc00) === 0xdc00) end--
    ;(out.s ??= []).push(start + end < 8 ? [name, text] : [name, text.slice(start, text.length - end), start, end])
  }
  if (base) for (const name of base.keys()) if (!next.has(name)) (out.d ??= []).push(name)
  return out
}

/** The snapshot a difference leads to, from the one it was made from. What came is checked: anything may be sent. */
export function apply(base: Parts | null, delta: Delta): Parts {
  const out: Parts = new Map(base ?? [])
  if (Array.isArray(delta.d)) for (const name of delta.d) out.delete(String(name))
  if (!Array.isArray(delta.s)) return out
  for (const e of delta.s) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1] !== 'string') continue
    if (e.length < 4) {
      out.set(e[0], e[1])
      continue
    }
    const was = base?.get(e[0])
    const [start, end] = [e[2], e[3]] as number[]
    if (was === undefined || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < 0 || start + end > was.length) continue
    out.set(e[0], was.slice(0, start) + e[1] + was.slice(was.length - end))
  }
  return out
}
