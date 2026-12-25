// The list of the maps, of the songs or of the sounds, at the left of their page: tree.ts, as
// the Code page's files and the sprites have it, its folders the groups, one level deep. A group
// is a folder of the game (maps/caves/, see GROUP_FOLDERS in server/layout.mjs), and nothing else:
// what is in it goes by its name alone.
//
// This file does what is asked there and is the same for the three: naming, groups, moving,
// deleting. What a map, a song or a sound is, is its page's (GroupListHost).

import { nameError, uniqueName } from '../../server/names.mjs'
import { confirmDialog, toast } from './dialog'
import { Groups, deletionQuestion, groupKey, groupNameError, groupOfKey, typedIn } from './grouping'
import type { MenuAction } from './menu'
import type { Project } from './project'
import { DELETE_KEY, RENAME_KEY, Tree, type TreeItem } from './tree'

export interface GroupListHost {
  /** The list's title ("Maps"), what one is ("map"), and a name to give one ("town"). */
  title: string
  kind: 'map' | 'song' | 'sound'
  example: string
  /** Said when there is none. */
  empty: string
  /** What the files of one are known by (`ThingFiles.base`). */
  base(name: string): string
  names(): Iterable<string>
  /** More about a row than its name. */
  item?(name: string): Partial<TreeItem>
  /** Shows it. */
  open(name: string): void
  /** Makes one, once named in the list. */
  make?(name: string): Promise<unknown>
  /** Makes one in a group ("" for none) in its own way, in place of `make`: more than a name is asked. */
  makeIn?(group: string): void
  /** Each says itself what went wrong, and then returns false. */
  rename(from: string, to: string): Promise<boolean>
  duplicate(from: string, to: string): Promise<boolean>
  remove(name: string): Promise<boolean>
  /** Saves what is not saved yet. */
  flush(): Promise<void>
  /** What else can be done to one. */
  actions?(name: string): MenuAction[]
  /** The rows under one, by their keys, which have a ":" as no name does. */
  inner?: {
    /** These are the ones selected now; `show`: brought into view too. */
    select(keys: string[], show: boolean): unknown
    menu(keys: string[]): MenuAction[]
    remove(keys: string[]): void
  }
}

const isInner = (key: string) => key.includes(':')
const isName = (key: string) => !isInner(key) && groupOfKey(key) === null
/** The group a folder of the list is, "" for none. */
const groupOf = (key: string | null) => (key === null ? '' : groupOfKey(key) ?? '')

export class GroupList {
  readonly root: HTMLElement
  private readonly tree: Tree
  private readonly groups: Groups
  /** What the page has open or selected, and what of it the list last selected. */
  private current: readonly string[] = []
  private seen: string | null = ''
  /** Something is being moved, renamed or deleted, file by file: the list shows it once done. */
  private busy = 0

  constructor(root: HTMLElement, private readonly project: Project, private readonly host: GroupListHost) {
    this.root = root
    const { kind, title } = host
    const kept = (what: string) => `lucarne:${what}-${kind}-groups:${project.name}`
    this.groups = new Groups(() => host.names(), (name) => project.groupAt(host.base(name)), kept('empty'))
    this.tree = new Tree(root, {
      title,
      makes: (into) => this.makesAll(into),
      empty: host.empty,
      kept: kept('open'),
      startsClosed: true,
      sharesKeys: true,
    }, {
      open: (key, go) => {
        // The second click of two, or the key that goes to it: it is shown already.
        if (go) return this.leave()
        if (isInner(key)) return host.inner?.select([key], true)
        host.open(key)
      },
      picked: (keys) => {
        if (keys.length && keys.every(isInner)) host.inner?.select(keys, false)
      },
      menu: (key) => this.menu(key),
      rename: (key) => this.rename(key),
      remove: (keys) => void this.remove(keys),
      // A group stays at the top: there is one level of them.
      dragged: (key) => (isName(key) ? this.tree.actedOn(key).filter(isName) : []),
      ghost: (names) => [names.length > 1 ? `${names.length} ${kind}s` : names[0]],
      drop: (names, into) => {
        const group = groupOf(into)
        return names.every((n) => this.groupOf(n) === group) ? null : () => void this.move(names, group).then(() => this.tree.select(names))
      },
    })
    let shown = 0
    // Several move at once: shown once.
    project.onGroups(() => (shown ||= requestAnimationFrame(() => {
      shown = 0
      this.show()
    })))
  }

  private get Kind() {
    return this.host.kind[0].toUpperCase() + this.host.kind.slice(1)
  }

  private groupOf(name: string) {
    return this.project.groupAt(this.host.base(name))
  }

  private taken(name: string) {
    return [...this.host.names()].includes(name)
  }

  /** `base` if it is free, or with a number. */
  unique(base: string) {
    return uniqueName(base, (n) => this.taken(n))
  }

  nameError(name: string, current?: string) {
    return nameError(name, this.host.kind, this.host.example, (n) => this.taken(n), current)
  }

  // --- What it shows ------------------------------------------------------------

  /** Shows what there is now. */
  show() {
    if (this.busy) return
    const item = (name: string): TreeItem => ({ key: name, name, menu: true, ...this.host.item?.(name) })
    const groups = this.groups.all()
    const free = groups.get('')!
    groups.delete('')
    this.tree.show([...[...groups].map(([group, held]) => ({ key: groupKey(group), name: group, holds: held.map(item), menu: true })), ...free.map(item)])
    this.light()
  }

  /** Selects what the page has open or selected (the keys of its rows), when that changes. */
  mark(keys: readonly string[]) {
    this.current = keys
    if (!this.busy) this.light()
  }

  private light() {
    const now = this.current.join('|')
    // What is not in the list yet is selected once it is.
    if (now === this.seen || !this.current.every((key) => this.tree.has(key))) return
    this.seen = now
    const { selected } = this.tree
    // Selected from here, it is already.
    if (selected.length === this.current.length && this.current.every((key) => selected.includes(key))) return
    this.tree.select(this.current)
  }

  /** The keyboard goes from the list to the page. */
  private leave() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }

  // --- What is done there --------------------------------------------------------

  /** Makes a new one in a folder of the list (null: in none), its name typed there. */
  makeNew(into: string | null = null) {
    const { kind, make, makeIn } = this.host
    if (makeIn) return makeIn.call(this.host, groupOf(into))
    this.tree.nameNew(into, false, {
      label: `Name of the ${kind}`,
      error: (typed) => {
        const { group, name } = typedIn(groupOf(into), typed)
        return (into === null && typed.includes('/') ? groupNameError(group) : null) ?? this.nameError(name)
      },
      done: async (typed, byKey) => {
        if (!typed) return
        const { group, name } = typedIn(groupOf(into), typed)
        this.project.putIn(this.host.base(name), group)
        await make!.call(this.host, name)
        if (byKey) this.leave()
      },
    })
  }

  private newGroup() {
    this.tree.nameNew(null, true, {
      label: 'Name of the group',
      error: (typed) => groupNameError(typed, (n) => this.groups.has(n)),
      done: (name, byKey) => {
        if (!name) return
        this.groups.keep(name)
        this.show()
        if (!byKey) return
        this.tree.select([groupKey(name)])
        this.tree.focus()
      },
    })
  }

  private rename(key: string) {
    if (isInner(key)) return
    const group = groupOfKey(key)
    const shown = group ?? key
    this.tree.rename(key, {
      label: `New name of ${shown}`,
      error: (typed) => (group === null ? this.nameError(typed, key) : groupNameError(typed, (n) => this.groups.has(n), group)),
      done: async (typed, byKey) => {
        if (!typed || typed === shown) return
        const to = group === null ? typed : groupKey(typed)
        let on = false
        await this.whole(async () => {
          if (group !== null) {
            await this.move(this.groups.heldBy(group), typed)
            if (this.groups.heldBy(group).length) return
            this.groups.forget(group)
            this.groups.keep(typed)
          } else {
            // Gone meanwhile (another app, git).
            if (!this.taken(key)) return
            this.project.putIn(this.host.base(typed), this.groupOf(key))
            if (!(await this.host.rename(key, typed))) return
          }
          this.tree.renamed((k) => (k === key ? to : k))
          // Another row may have been clicked by the time the files are written.
          on = this.tree.at === key
        })
        if (!on || !byKey) return
        this.tree.select([to])
        this.tree.focus()
      },
    })
  }

  /** Copies one under a free name, in its group. */
  async duplicate(from: string) {
    const to = this.unique(`${from}-copy`)
    this.project.putIn(this.host.base(to), this.groupOf(from))
    await this.host.duplicate(from, to)
  }

  /** Moves these to a group ("" for none). The one they leave stays, even empty. */
  private async move(names: string[], group: string) {
    await this.whole(async () => {
      const left = new Set(names.map((n) => this.groupOf(n)))
      try {
        await this.host.flush()
        await this.project.moveFiles(new Map(names.map((n) => [this.host.base(n), group])))
      } catch (err) {
        toast(`Could not move: ${(err as Error).message}`)
      }
      for (const g of left) this.groups.keep(g)
    })
  }

  private async ungroup(group: string) {
    await this.whole(async () => {
      await this.move(this.groups.heldBy(group), '')
      this.groups.forget(group)
    })
  }

  /** The maps, songs or sounds and the groups selected, when the keyboard is on them. */
  get held(): string[] {
    return this.tree.focused ? this.tree.selected.filter((key) => !isInner(key)) : []
  }

  /** Deletes rows, once confirmed: a group with all it holds. */
  async remove(keys: string[]) {
    if (keys.length && keys.every(isInner)) return this.host.inner?.remove(keys)
    const groups = keys.flatMap((key) => groupOfKey(key) ?? [])
    const names = [...new Set([...keys.filter(isName), ...groups.flatMap((g) => this.groups.heldBy(g))])]
    const held = this.tree.focused
    // Empty groups hold nothing to lose.
    if (names.length) {
      const { title, message } = deletionQuestion(this.host.kind, names, groups)
      if (!(await confirmDialog(title, message, 'Delete', true))) return
    }
    await this.whole(async () => {
      for (const name of names) {
        // Gone meanwhile (another app, git).
        if (!this.taken(name)) continue
        const group = this.groupOf(name)
        if (!(await this.host.remove(name))) break
        this.groups.keep(group)
      }
      for (const group of groups) this.groups.forget(group)
      // The rows selected are gone: what the page has open is, again.
      this.seen = null
    })
    if (held) this.tree.focus()
  }

  /** Does this whole before the list shows any of it. */
  private async whole(run: () => Promise<void>) {
    this.busy++
    try {
      await run()
    } finally {
      this.busy--
      this.show()
    }
  }

  private make(into: string | null): MenuAction {
    return { label: `New ${this.Kind}…`, run: () => this.makeNew(into) }
  }

  /** All that the list makes, one of its kind going into a folder of it (null: in none). */
  private makesAll(into: string | null): MenuAction[] {
    return [this.make(into), { label: 'New Group…', run: () => this.newGroup() }]
  }

  private menu(key: string | null): MenuAction[] {
    const { kind, inner, actions } = this.host
    if (key === null) return this.makesAll(null)
    const on = this.tree.actedOn(key)
    if (isInner(key)) return inner?.menu(on.filter(isInner)) ?? []
    const keys = on.filter((k) => !isInner(k))
    const remove = { key: DELETE_KEY, danger: true, run: () => void this.remove(keys) }
    if (keys.length > 1) return [{ label: `Delete ${keys.length} ${keys.every(isName) ? `${kind}s` : 'items'}`, ...remove }]
    const rename = { label: 'Rename…', key: RENAME_KEY, run: () => this.rename(key) }
    const group = groupOfKey(key)
    if (group !== null) return [this.make(key), { ...rename, separated: true }, { label: 'Ungroup', run: () => void this.ungroup(group) }, { label: 'Delete', ...remove }]
    return [rename, ...(actions?.call(this.host, key) ?? []), { label: 'Duplicate', run: () => void this.duplicate(key) }, { label: 'Delete', ...remove }]
  }
}
