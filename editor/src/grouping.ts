// Groups in a side list, without the DOM: the names their rows go by, what is typed to put
// something new in one, and, for the maps, the songs and the sounds (grouplist.ts), which groups
// there are and what deleting asks. What sits on the board has its groups in pixels/groups.ts.

import { nameError } from '../../server/names.mjs'

/** A group among the names of what it holds: "#" is in no name (server/names.mjs). */
export const groupKey = (group: string) => `#${group}`
/** The group a key names, or null for a thing's name. */
export const groupOfKey = (key: string) => (key.startsWith('#') ? key.slice(1) : null)

/** What is typed for something new in a group ("" for none): in none, `farm/cow` is in the group farm. */
export function typedIn(group: string, typed: string): { group: string; name: string } {
  const cut = group ? -1 : typed.indexOf('/')
  return cut < 0 ? { group, name: typed } : { group: typed.slice(0, cut), name: typed.slice(cut + 1) }
}

/** What is wrong with a name typed for a group, or null. */
export function groupNameError(name: string, taken: (name: string) => boolean = () => false, current?: string) {
  return nameError(name, 'group', 'forest', taken, current)
}

export const byName = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) || (a < b ? -1 : 1)

/**
 * The groups of the maps, the songs or the sounds: the folders that hold some, and those left
 * empty in this list. A folder comes with its first file and goes with its last (git keeps no
 * empty one, nor does GitHub), so an empty group is only this browser's until something is in it.
 */
export class Groups {
  private readonly empty: Set<string>

  /** `kept`: where the browser keeps the empty ones. */
  constructor(private readonly names: () => Iterable<string>, private readonly groupOf: (name: string) => string, private readonly kept: string) {
    this.empty = new Set(this.read())
  }

  /** Every group by name, with what it holds; under "", last, what is in none. */
  all(): Map<string, string[]> {
    const held = new Map<string, string[]>()
    for (const name of [...this.names()].sort(byName)) {
      const group = this.groupOf(name)
      if (!held.has(group)) held.set(group, [])
      held.get(group)!.push(name)
    }
    // From now on, its files say it is there: gone with them, it is gone.
    const filled = [...this.empty].filter((group) => held.has(group))
    if (filled.length) this.write(() => filled.forEach((group) => this.empty.delete(group)))
    const groups = new Set([...held.keys(), ...this.empty].filter(Boolean))
    return new Map([...[...groups].sort(byName), ''].map((group) => [group, held.get(group) ?? []]))
  }

  has(group: string) {
    return group !== '' && this.all().has(group)
  }

  heldBy(group: string): string[] {
    return this.all().get(group) ?? []
  }

  /** The group stays in the list, with nothing in it. */
  keep(group: string) {
    if (group && !this.has(group)) this.write(() => this.empty.add(group))
  }

  /** An empty group goes. */
  forget(group: string) {
    if (this.empty.has(group)) this.write(() => this.empty.delete(group))
  }

  private read(): string[] {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(this.kept) ?? '[]')
      return Array.isArray(kept) ? kept.filter((g) => typeof g === 'string' && !groupNameError(g)) : []
    } catch {
      return []
    }
  }

  private write(change: () => void) {
    change()
    try {
      localStorage.setItem(this.kept, JSON.stringify([...this.empty]))
    } catch {}
  }
}

/** The names written in a question, the others counted: a dialog is not a list. */
const SHOWN = 8

export const GIT = 'Git keeps the history of versions already committed.'
export const quoted = (names: readonly string[]) => names.map((n) => `“${n}”`).join(', ')

export function listed(names: readonly string[]) {
  const shown = names.length > SHOWN ? names.slice(0, SHOWN - 1) : names
  return quoted(shown) + (shown.length < names.length ? ` and ${names.length - shown.length} more` : '')
}

/** What deleting things of a `kind` ("map") asks first; `groups`: those that go too, with all they hold. */
export function deletionQuestion(kind: string, names: readonly string[], groups: readonly string[] = []): { title: string; message: string } {
  const whole = groups.length ? `, with the group${groups.length > 1 ? 's' : ''} ${quoted(groups)}` : ''
  return {
    title: names.length === 1 ? `Delete ${kind}` : `Delete ${names.length} ${kind}s`,
    message: `${listed(names)} will be deleted from the game folder${whole}. ${GIT}`,
  }
}
