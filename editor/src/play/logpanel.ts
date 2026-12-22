// The Log of the play screen: a button in the play bar, and the panel it opens under the game,
// with the rows of `log.ts`. The rows stay in place while their values change; the panel follows
// the last one while it is scrolled to the end.

import { h } from '../dialog'
import type { CodePlace } from '../code/code'
import { logText, type LogRow, type PlayLog } from './log'

/** How often the rows on screen follow the log, in milliseconds. */
const REFRESH = 100

export class LogPanel {
  readonly button: HTMLButtonElement
  readonly panel: HTMLElement
  private readonly fresh = h('span', { className: 'play-log-new', hidden: true })
  private readonly list = h('div', { className: 'play-log-rows' })
  private readonly empty: HTMLElement
  private readonly shown = new Map<LogRow, { root: HTMLElement; tick: HTMLElement; text: HTMLElement; count: HTMLElement; at: number }>()
  private version = -1
  /** The rows added when the panel was last open: the button counts those after. */
  private seen = 0
  private timer = 0

  constructor(private readonly log: PlayLog, private readonly open: (place: CodePlace) => void) {
    this.button = h('button', {
      type: 'button',
      className: 'play-tool play-log-button',
      title: "Log: what the game's code writes with log()",
      'aria-pressed': 'false',
      onclick: () => this.toggle(),
    }, h('span', {}, 'Log'), this.fresh)
    this.empty = h('div', { className: 'play-log-empty' }, 'Nothing yet. Write ', h('code', {}, "log('hit', this.health)"), " in the game's code.")
    this.panel = h('div', { className: 'play-log', hidden: true }, this.empty, this.list)
  }

  /** Follows the log while a game is on screen. */
  follow(on: boolean) {
    clearInterval(this.timer)
    if (on) this.timer = window.setInterval(() => this.render(), REFRESH)
  }

  private toggle() {
    const open = this.panel.hidden !== false
    this.panel.hidden = !open
    this.button.classList.toggle('active', open)
    this.button.setAttribute('aria-pressed', String(open))
    this.version = -1
    this.render()
    if (open) this.panel.scrollTop = this.panel.scrollHeight
  }

  private render() {
    const { log } = this
    if (this.version === log.version) return
    this.version = log.version
    // A new Play counts from zero again.
    if (!this.panel.hidden || log.added < this.seen) this.seen = this.panel.hidden ? 0 : log.added
    const fresh = log.added - this.seen
    this.fresh.hidden = fresh === 0
    this.fresh.textContent = fresh > 99 ? '99+' : String(fresh)
    if (this.panel.hidden) return
    const atEnd = this.panel.scrollTop + this.panel.clientHeight >= this.panel.scrollHeight - 4
    this.empty.hidden = log.rows.length > 0
    const rows = new Set(log.rows)
    for (const [row, el] of this.shown) {
      if (rows.has(row)) continue
      el.root.remove()
      this.shown.delete(row)
    }
    for (const row of log.rows) {
      let el = this.shown.get(row)
      if (!el) {
        el = this.rowOf(row)
        this.shown.set(row, el)
        this.list.append(el.root)
      }
      if (el.at === row.count) continue
      el.at = row.count
      el.tick.textContent = String(row.tick)
      el.text.textContent = logText(row)
      el.count.textContent = row.count > 1 ? `×${row.count}` : ''
    }
    if (atEnd) this.panel.scrollTop = this.panel.scrollHeight
  }

  private rowOf(row: LogRow) {
    const tick = h('span', { className: 'play-log-tick', title: 'The update' })
    const text = h('span', { className: 'play-log-text' })
    const count = h('span', { className: 'play-log-count', title: 'How many times' })
    const { at } = row
    const place = at
      ? h('a', { className: 'play-log-place', title: 'Open this line', onclick: () => this.open(at) }, `${at.file}:${at.line}`)
      : h('span', {})
    const root = h('div', { className: 'play-log-row' }, tick, h('span', { className: 'play-log-by' }, row.by), text, count, place)
    return { root, tick, text, count, at: 0 }
  }
}
