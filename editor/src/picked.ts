// What is selected in a side list (tree.ts): the row clicked, and more with ⌘ or Ctrl (one by one)
// and ⇧ (all up to there), as in a file manager. Never nothing once a row was clicked.

export class Picked {
  readonly names = new Set<string>()
  /** Where ⇧ starts from: the last one clicked without it. */
  private from: string | null = null

  has(name: string) {
    return this.names.has(name)
  }

  /** Only this one. */
  one(name: string | null) {
    this.names.clear()
    if (name !== null) this.names.add(name)
    this.from = name
  }

  /** One more, or one less; the last one stays. */
  toggle(name: string) {
    if (!this.names.has(name)) this.names.add(name)
    else if (this.names.size > 1) this.names.delete(name)
    this.from = name
  }

  /** All those between the last one clicked and this one, in the list as it shows them (`rows`). */
  upTo(name: string, rows: readonly string[]) {
    const from = this.from === null ? -1 : rows.indexOf(this.from)
    if (from < 0) return this.one(name)
    const to = rows.indexOf(name)
    this.names.clear()
    for (const n of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) this.names.add(n)
  }

  /** Lets go of the ones the list does not show any more (deleted, in a folder closed): nothing is acted on unseen. */
  keep(shown: (name: string) => boolean) {
    for (const name of this.names) if (!shown(name)) this.names.delete(name)
  }
}
