// Play's log: what the game wrote with `log()` (runtime/log.ts), as rows. No DOM here: the panel
// under the game (logpanel.ts) and the AI handle (`lucarne.log()`) show the same rows.

import { Actor } from '../../../runtime/world'
import { Service } from '../../../runtime/services'
import { decodeMappings, originalPlace, type CodePlace, type SourceMap } from '../code/code'
import { describeActor, plain } from './handle'

/** Rows kept: the oldest go first. */
export const LOG_ROWS = 1000
/** A row's text is cut there: what is longer is not read in a log. */
const LONGEST = 2000

export interface LogRow {
  /** The update it was last logged in (0: the start). */
  tick: number
  by: string
  /** The values as they were then: JSON, or a text for what has no JSON form. */
  values: unknown[]
  /** The line of code, when the game's source is at hand. */
  at: CodePlace | null
  /** How many times: a line that logs at every update stays one row. */
  count: number
}

/** A value as it is now, JSON-safe. An actor logged itself shows its values. */
function kept(v: unknown): unknown {
  if (v instanceof Actor) return describeActor(v)
  if (v instanceof Service) return plain({ ...v })
  if (v instanceof Map) return kept([...v])
  if (v instanceof Set) return kept([...v])
  if (v instanceof Error) return String(v)
  if (typeof v === 'function') return `function ${v.name}`
  // undefined, a symbol, a bigint; an object of a class by its name.
  return plain(v) ?? (v && typeof v === 'object' ? v.constructor?.name ?? 'object' : String(v))
}

/** A row's values on one line: texts as they are, the rest as JSON. */
export function logText(row: LogRow): string {
  const text = row.values.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ')
  return text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text
}

/** Where in game.js (imported from a blob: URL) the innermost frame of a stack is: "line:column". */
function frameOf(stack: string): string {
  return /(?:blob|data):[^\s)]+?:(\d+:\d+)(?=[\s)]|$)/.exec(stack)?.[1] ?? ''
}

export class PlayLog {
  readonly rows: LogRow[] = []
  /** Rows ever added, those gone included: what is new since a look is a difference. */
  added = 0
  /** Changes at every log and at every clear: nothing to show again while it stays. */
  version = 0
  /** For each line of code and who ran it, its rows that may still take the next update's. */
  private readonly open = new Map<string, LogRow[]>()
  private map: { map: SourceMap; decoded: number[][][] } | null = null
  /** The rows logged since `mark`. */
  private marked = new Set<LogRow>()

  /** Empties it, for a new Play whose game.js has this source map (null: no source at hand). */
  start(map: SourceMap | null) {
    this.rows.length = 0
    this.added = 0
    this.version++
    this.open.clear()
    this.marked.clear()
    this.map = map && { map, decoded: decodeMappings(map.mappings) }
  }

  /** Writes a row, or adds to the one this line wrote in the update before (`stack`: the call's). */
  write(values: readonly unknown[], by: string, tick: number, stack: string) {
    this.version++
    const frame = frameOf(stack)
    const key = `${by} ${frame}`
    // render.ts runs at every displayed frame: several times in one update.
    const latest = by === 'render.ts' ? tick : tick - 1
    const mine = (this.open.get(key) ?? []).filter((r) => r.tick >= tick - 1 && r.tick <= tick)
    let row = mine.find((r) => r.tick <= latest)
    if (row) {
      row.tick = tick
      row.values = values.map(kept)
      row.count++
    } else {
      const [line, col] = frame.split(':').map(Number)
      row = { tick, by, values: values.map(kept), at: this.map && frame ? originalPlace(this.map.map, this.map.decoded, line, col) : null, count: 1 }
      this.rows.push(row)
      this.added++
      mine.push(row)
      if (this.rows.length > LOG_ROWS) {
        const gone = this.rows.shift()!
        this.marked.delete(gone)
        for (const [k, list] of this.open) if (list.includes(gone)) this.open.set(k, list.filter((r) => r !== gone))
      }
    }
    this.open.set(key, mine)
    this.marked.add(row)
  }

  /** What is logged from now on gets rows of its own, listed by `sinceMark`: a step tells its own. */
  mark() {
    this.open.clear()
    this.marked.clear()
  }

  sinceMark(): LogRow[] {
    return this.rows.filter((r) => this.marked.has(r))
  }
}

/** A row for a script: its place as `file:line`. */
export function plainRow(r: LogRow) {
  return { tick: r.tick, by: r.by, values: r.values, at: r.at && `${r.at.file}:${r.at.line}`, count: r.count }
}
