// A side list as a tree of folders, as VS Code's Explorer has it: what a hand knows there works
// here (decisions/code.md). The files of the Code page (code/filetree.ts), what is on the board of
// the Pixels page (pixels/spritelist.ts), and the maps, songs and sounds (grouplist.ts) are such lists.
//
// Over the rows, always in view, the game's search (⌘P), and one + for all that the list makes: a
// field opens in the tree, in the folder selected, and the name is typed where it will be. Renaming is the same field, in the
// row's place. Enter or a click elsewhere accepts it, Escape gives up, and what is wrong with the
// name shows under it as it is typed.
//
// A click selects a row and shows it, the keyboard staying here; a double click goes to it. A
// folder opens and closes. ⌘ and ⇧ select several. Rows are dragged to a folder, which opens when
// they wait over it. A right click has the rest, each with its key; so does the ⋮ of a row, there
// under the pointer and on the rows selected.
//
// This file is the list and what is done in it; what the rows are, and what happens to them, is
// said by whose list it is (TreeHost).

import { h, textField } from './dialog'
import { icon } from './icons'
import { openMenuAt, type MenuAction } from './menu'
import { Picked } from './picked'
import { dragRows } from './rowdrag'
import { openSearch } from './search/searchwindow'

export interface TreeItem {
  key: string
  name: string
  /** What it holds, when it is a folder, even empty. */
  holds?: TreeItem[]
  /**
   * What it holds is its own (a map's actors): it is no folder. A click shows it, only its arrow
   * opens it, and nothing is put or made in it.
   */
  whole?: boolean
  /** Its picture, before its name. */
  picture?: () => HTMLElement
  /** What its row says after its name, and `says`, the same as text: another, and the row is made again. */
  after?: () => Node[]
  says?: string
  /** Something can be done to it: it has a ⋮. */
  menu: boolean
}

export interface TreeHost {
  /** Shows a row's thing; `go`: the keyboard goes to it. */
  open(key: string, go: boolean): void
  /** A folder was opened with a click. */
  opened?(key: string): void
  /** ⌘ or ⇧ changed the rows selected, these now. */
  picked?(keys: string[]): void
  /** What can be done to a row, or in the space under them all (null). */
  menu(key: string | null): MenuAction[]
  rename(key: string): void
  remove(keys: string[]): void
  undo?(again: boolean): void
  /** The rows that go with this one when it is dragged; none: it stays. */
  dragged(key: string): string[]
  /** What follows the pointer. */
  ghost(keys: string[]): (Node | string)[]
  /** What dropping these in a folder (null: in none) does, or null when they cannot go there. */
  drop(keys: string[], into: string | null): (() => void) | null
}

export interface TreeOptions {
  title: string
  /** All that the list makes, what goes in a folder going in this one (null: in none): the menu of its +. */
  makes: (into: string | null) => MenuAction[]
  /** Said when there is nothing. */
  empty?: string
  /** Where the browser keeps which folders are open. */
  kept: string
  /** Folders are closed until opened, instead of open until closed. */
  startsClosed?: boolean
  /**
   * The page has keys of its own that go on working from the list (Space, Delete, ⌘Z): the list
   * leaves it those. The arrows then show what they reach, as Space cannot.
   */
  sharesKeys?: boolean
  /** The rows have an order of their own: something new goes last. */
  ordered?: boolean
}

/** A name to be typed in the tree. */
export interface Naming {
  /** What the field is, for a screen reader. */
  label: string
  /** What is wrong with what is typed, or null. */
  error(typed: string): string | null
  /** Accepted, or null: given up, or nothing typed. `byKey`: with Enter or Escape. */
  done(typed: string | null, byKey: boolean): void
}

interface Field extends Naming {
  current: string | null
  input: HTMLInputElement
  row: HTMLElement
  stop: AbortController
}

interface Place {
  item: TreeItem
  /** The folder it is in, null for none. */
  parent: string | null
  level: number
}

export const MAC = /Mac|iP(hone|ad)/.test(navigator.platform)
export const RENAME_KEY = MAC ? '⏎' : 'F2'
export const DELETE_KEY = MAC ? '⌘⌫' : 'Del'
/** How long rows wait over a folder closed before it opens. */
const OPEN_AFTER_MS = 500

export class Tree {
  private readonly tree: HTMLElement
  private items: TreeItem[] = []
  private places = new Map<string, Place>()
  /** The folders that are not as they start: closed, or open with `startsClosed`. */
  private turned: Set<string>
  /** The rows selected, by their keys. */
  private readonly picked = new Picked()
  /** The row the keyboard is on: the last one clicked, or reached with the arrows. */
  at: string | null = null
  private field: Field | null = null
  /** What the tree last drew, drawn again only when that changes, and where everything was then. */
  private drawn: string | null = null
  private drawnPlaces = this.places
  /** The rows drawn: those of what did not change are kept. */
  private readonly made = new Map<string, { says: string; row: HTMLElement; button: HTMLElement }>()

  constructor(readonly root: HTMLElement, private readonly options: TreeOptions, private readonly host: TreeHost) {
    this.turned = this.keptFolders()
    const { title, makes } = options
    const buttons = [
      { title: `Search the game (${MAC ? '⌘P' : 'Ctrl+P'})`, icon: 'search', run: () => openSearch?.() },
      { title: 'New', icon: 'add', run: (button: HTMLElement) => openMenuAt(button, makes(this.folderFor()), () => this.focus()) },
    ]
    this.tree = h('div', { className: 'tree', role: 'tree', 'aria-label': title, 'aria-multiselectable': 'true' })
    const make = h('div', { className: 'tree-new' }, ...buttons.map((b) => h('button', { type: 'button', className: 'icon-btn', title: b.title, 'aria-label': b.title, html: icon(b.icon) })))
    // Heard from above the buttons: a menu open under one closes with a click on it (openMenuAt).
    make.addEventListener('click', (e) => {
      const button = (e.target as Element).closest('button')
      if (button) buttons[[...make.children].indexOf(button)].run(button)
    })
    root.classList.add('tree-side')
    root.tabIndex = -1
    root.append(h('div', { className: 'panel-head' }, h('h2', {}, title), make), this.tree)
    // Rows went under the head: a line parts them (style.css).
    this.tree.addEventListener('scroll', () => root.classList.toggle('scrolled', this.tree.scrollTop > 0), { passive: true })
    root.addEventListener('keydown', (e) => this.onKey(e))
    this.tree.addEventListener('click', (e) => this.onClick(e))
    this.tree.addEventListener('dblclick', (e) => {
      const key = this.keyOf(e.target)
      if (key !== null && !this.isFolder(key) && !this.moreOf(e.target) && !this.onArrow(e.target)) this.host.open(key, true)
    })
    this.tree.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      if (!this.field) this.openMenu(this.keyOf(e.target), { x: e.clientX, y: e.clientY })
    })
    this.tree.addEventListener('pointerdown', (e) => this.startDrag(e))
  }

  // --- What it shows ------------------------------------------------------------

  /** Shows these. While a name is typed, once it is done. */
  show(items: TreeItem[]) {
    this.items = items
    this.places = new Map()
    const place = (item: TreeItem, parent: string | null, level: number) => {
      this.places.set(item.key, { item, parent, level })
      for (const i of item.holds ?? []) place(i, item.key, level + 1)
    }
    for (const item of items) place(item, null, 0)
    this.render()
  }

  /** Selects these, the folders they are in opened, and brings the first into view; none: nothing is selected. */
  select(keys: readonly string[]) {
    const held = this.tree.contains(document.activeElement)
    const [first, ...more] = keys
    if (first === undefined) {
      this.at = null
      this.picked.keep(() => false)
      this.light()
      if (held && !this.field) this.focus()
      return
    }
    this.at = first
    this.picked.one(first)
    for (const key of more) this.picked.toggle(key)
    let opened = false
    for (const key of keys.flatMap((key) => this.foldersOf(key))) if (this.isClosed(key)) opened = this.turn(key)
    if (opened) this.keepFolders()
    this.render()
    this.rowOf(first)?.scrollIntoView({ block: 'nearest' })
    if (held && !this.field) this.focus()
  }

  /** The keyboard on the list. */
  focus() {
    ;((this.at === null ? undefined : this.rowOf(this.at)) ?? this.root).focus({ preventScroll: true })
  }

  /** The rows in sight, from top to bottom. */
  inSight(items = this.items): string[] {
    return items.flatMap((i) => [i.key, ...(i.holds && !this.isClosed(i.key) ? this.inSight(i.holds) : [])])
  }

  /** The rows selected, from top to bottom. */
  get selected(): string[] {
    return this.inSight().filter((key) => this.picked.has(key))
  }

  has(key: string) {
    return this.places.has(key)
  }

  /** Can things be put in it? */
  isFolder(key: string) {
    return this.opens(key) && !this.places.get(key)!.item.whole
  }

  /** Does it open and close? */
  private opens(key: string) {
    return this.places.get(key)?.item.holds !== undefined
  }

  /** The keyboard is on the list. */
  get focused() {
    return this.root.contains(document.activeElement)
  }

  /** The folder a row is in, null for none. */
  parentOf(key: string): string | null {
    return this.places.get(key)?.parent ?? null
  }

  /** What an action is done to: the rows selected when this is one of them, else it alone. */
  actedOn(key: string): string[] {
    return this.picked.has(key) ? this.selected : [key]
  }

  /** Folders have other keys now: closed or open, they stay so. */
  renamed(to: (key: string) => string) {
    this.turned = new Set([...this.turned].map(to))
    this.keepFolders()
  }

  /** The folders a row is in, the closest first. */
  private foldersOf(key: string): string[] {
    const folders: string[] = []
    for (let k = this.parentOf(key); k !== null; k = this.parentOf(k)) folders.push(k)
    return folders
  }

  private isClosed(key: string) {
    return this.turned.has(key) !== !!this.options.startsClosed
  }

  private turn(key: string): true {
    if (!this.turned.delete(key)) this.turned.add(key)
    return true
  }

  private render() {
    if (this.field) return
    const drawn = this.toDraw()
    if (drawn !== this.drawn) {
      this.drawn = drawn
      // Drawn again, the tree keeps the keyboard.
      const held = this.tree.contains(document.activeElement)
      for (const key of this.made.keys()) if (!this.places.has(key)) this.made.delete(key)
      const { empty } = this.options
      this.tree.replaceChildren(...(this.items.length || !empty ? this.rowsOf(this.items) : [h('p', { className: 'muted' }, empty)]))
      if (this.at !== null && !this.places.has(this.at)) this.at = this.instead(this.at)
      // Nothing is acted on unseen.
      this.picked.keep((key) => this.isShown(key))
      if (this.at !== null && !this.picked.names.size && this.isShown(this.at)) this.picked.one(this.at)
      this.drawnPlaces = this.places
      if (held) this.focus()
    }
    this.light()
  }

  /** All that the rows say, and which folders are open. */
  private toDraw(): string {
    const shape = (items: TreeItem[]): unknown[] => items.map((i) => [i.key, i.name, i.says, i.menu, i.holds && shape(i.holds)])
    return JSON.stringify([shape(this.items), [...this.turned].sort()])
  }

  /** What is gone leaves the selection to what took its place, or to the folder it was in. */
  private instead(gone: string): string | null {
    const was = this.drawnPlaces.get(gone)
    if (!was) return null
    for (const [key, { item, parent }] of this.places) if (parent === was.parent && item.name === was.item.name) return key
    let parent = was.parent
    while (parent !== null && !this.places.has(parent)) parent = this.drawnPlaces.get(parent)?.parent ?? null
    return parent
  }

  /** Lights the rows selected; Tab reaches the one the keyboard is on. */
  private light() {
    const stop = (this.at === null ? undefined : this.rowOf(this.at)) ?? this.rowOf(this.items[0]?.key ?? '')
    for (const [key, { row, button }] of this.made) {
      const on = this.picked.has(key)
      row.classList.toggle('active', on)
      button.setAttribute('aria-selected', String(on))
      button.tabIndex = button === stop ? 0 : -1
    }
  }

  private isShown(key: string) {
    return this.places.has(key) && !this.foldersOf(key).some((k) => this.isClosed(k))
  }

  /** The button of a row in sight. */
  private rowOf(key: string): HTMLElement | undefined {
    return this.isShown(key) ? this.made.get(key)?.button : undefined
  }

  private keyOf(el: EventTarget | null): string | null {
    return (el as Element | null)?.closest('.tree-row')?.querySelector<HTMLElement>('.tree-item')?.dataset.key ?? null
  }

  /** Each one's row and, after a folder's, what it holds, which folds: closed, it waits to be opened to be drawn. */
  private rowsOf(items: TreeItem[]): HTMLElement[] {
    return items.flatMap((item) => {
      const row = this.row(item)
      if (!item.holds) return [row]
      const closed = this.isClosed(item.key)
      row.querySelector('.tree-item')!.setAttribute('aria-expanded', String(!closed))
      const holder = h('div', { className: `tree-folder${closed ? ' closed' : ''}`, role: 'group', 'aria-label': item.name, 'data-folder': item.key, style: `--level: ${this.places.get(item.key)!.level}` },
        h('div', {}, ...(closed ? [] : this.rowsOf(item.holds))))
      return [row, holder]
    })
  }

  private row(item: TreeItem): HTMLElement {
    const { key, name, holds } = item
    const { level } = this.places.get(key)!
    const says = JSON.stringify([name, level, item.says, item.menu, !holds, item.whole])
    const kept = this.made.get(key)
    if (kept?.says === says) return kept.row
    const button = h('button', { type: 'button', className: 'tree-item', role: 'treeitem', 'aria-level': String(level + 1), 'data-key': key },
      holds ? h('span', { className: 'tree-arrow', html: icon('expand') }) : null,
      item.picture?.() ?? null,
      h('span', { className: 'tree-label', title: name }, name),
      ...(item.after?.() ?? []))
    const more = `Options for ${name}`
    const row = h('div', { className: `tree-row${holds && !item.whole ? ' tree-dir' : ''}`, role: 'none', style: `--level: ${level}` }, button,
      item.menu ? h('div', { className: 'menu' }, h('button', { type: 'button', className: 'small icon-btn', title: more, 'aria-label': more, 'aria-haspopup': 'menu', 'aria-expanded': 'false', tabIndex: -1, html: icon('more') })) : null)
    this.made.set(key, { says, row, button })
    return row
  }

  /** Closes or opens a folder in place, so that it slides. */
  private fold(key: string, close: boolean) {
    const { row, button } = this.made.get(key) ?? {}
    if (!row || !button || this.isClosed(key) === close) return
    this.turn(key)
    this.keepFolders()
    const holder = row.nextElementSibling!
    if (close) this.picked.keep((k) => this.isShown(k))
    else holder.firstElementChild!.replaceChildren(...this.rowsOf(this.places.get(key)!.item.holds!))
    button.setAttribute('aria-expanded', String(!close))
    holder.classList.toggle('closed', close)
    // Drawn as it is now: opened again by a selection, it is drawn again.
    if (this.drawn !== null) this.drawn = this.toDraw()
    this.light()
  }

  private keptFolders(): Set<string> {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(this.options.kept) ?? '[]')
      return new Set(Array.isArray(kept) ? kept.filter((key) => typeof key === 'string') : [])
    } catch {
      return new Set()
    }
  }

  private keepFolders() {
    try {
      localStorage.setItem(this.options.kept, JSON.stringify([...this.turned]))
    } catch {}
  }

  // --- Selecting ----------------------------------------------------------------

  private onClick(e: MouseEvent) {
    const key = this.keyOf(e.target)
    if (key === null) return
    if (this.moreOf(e.target)) {
      // A name being typed is accepted first, which draws the rows again.
      this.finish(true)
      const button = this.moreOf(this.rowOf(key)?.nextElementSibling ?? null)
      if (button) this.openMenu(key, button)
      return
    }
    if (this.onArrow(e.target) && !this.isFolder(key)) return this.fold(key, !this.isClosed(key))
    this.at = key
    if (e.shiftKey || e.metaKey || (e.ctrlKey && !MAC)) {
      if (e.shiftKey) this.picked.upTo(key, this.inSight())
      else this.picked.toggle(key)
      this.host.picked?.(this.selected)
    } else {
      this.picked.one(key)
      if (this.isFolder(key)) {
        this.fold(key, !this.isClosed(key))
        if (!this.isClosed(key)) this.host.opened?.(key)
      }
      // The second click of two leaves the keyboard to what is shown.
      else if (e.detail < 2) this.host.open(key, false)
    }
    this.light()
    // Safari does not focus a button clicked: the keys go on from it all the same.
    if (e.detail < 2 || this.isFolder(key)) this.focus()
  }

  private onArrow(el: EventTarget | null) {
    return (el as Element | null)?.closest('.tree-arrow') != null
  }

  /** The ⋮ of a row that `el` is in (or is around), if any. */
  private moreOf(el: EventTarget | null): HTMLElement | null {
    return (el as Element | null)?.closest('.menu')?.querySelector('button') ?? null
  }

  /** The menu of a row (null: of the space under them all), at the pointer or under its ⋮. */
  private openMenu(key: string | null, at: { x: number; y: number } | HTMLElement) {
    if (key !== null && !this.picked.has(key)) {
      this.at = key
      this.picked.one(key)
      this.light()
    }
    openMenuAt(at, this.host.menu(key), () => this.focus())
  }

  /** The keys of a code editor's list of files. */
  private onKey(e: KeyboardEvent) {
    // Those of the field are its own: ⌘Z there undoes what is typed.
    if (this.field) return
    const { sharesKeys } = this.options
    const mod = e.metaKey || e.ctrlKey
    const done = (run: () => void) => {
      e.preventDefault()
      run()
    }
    if (this.host.undo && mod && !e.altKey && e.key.toLowerCase() === 'z') return done(() => this.host.undo!(e.shiftKey))
    const { at } = this
    const row = at === null ? undefined : this.rowOf(at)
    if (at === null || !row || !(e.target as Element).classList.contains('tree-item')) return
    if ((MAC && e.metaKey && e.key === 'Backspace') || (!sharesKeys && !mod && e.key === 'Delete')) return done(() => this.host.remove(this.actedOn(at)))
    const open = () => (this.isFolder(at) ? this.fold(at, !this.isClosed(at)) : this.host.open(at, e.key !== ' '))
    if (MAC && e.metaKey && e.key === 'ArrowDown') return done(open)
    if (mod || e.altKey) return
    // On a Mac, Enter renames, as in the Finder.
    if (e.key === 'F2' || (MAC && e.key === 'Enter')) return done(() => this.host.rename(at))
    if (e.key === 'Enter' || (!sharesKeys && e.key === ' ')) return done(open)
    if (e.key === 'Escape' && this.picked.names.size > 1) return done(() => (this.picked.one(at), this.host.picked?.(this.selected), this.light()))

    const rows = this.inSight()
    const i = rows.indexOf(at)
    const unfolded = this.opens(at) ? !this.isClosed(at) : null
    let to: string | null | undefined
    if (e.key === 'ArrowDown') to = rows[i + 1]
    else if (e.key === 'ArrowUp') to = rows[i - 1]
    else if (e.key === 'Home') to = rows[0]
    else if (e.key === 'End') to = rows.at(-1)
    else if (e.key === 'ArrowRight') {
      // Into the folder: empty, there is nowhere to go.
      if (unfolded) to = this.places.get(at)!.item.holds![0]?.key
      else if (unfolded === false) this.fold(at, false)
    } else if (e.key === 'ArrowLeft') {
      if (unfolded) this.fold(at, true)
      else to = this.parentOf(at)
    } else return
    e.preventDefault()
    if (to === null || to === undefined) return
    this.at = to
    if (e.shiftKey) this.picked.upTo(to, rows)
    else this.picked.one(to)
    this.light()
    this.rowOf(to)!.focus()
    if (e.shiftKey) this.host.picked?.(this.selected)
    if (sharesKeys && !e.shiftKey && !this.isFolder(to)) this.host.open(to, false)
  }

  // --- Naming -------------------------------------------------------------------

  /** The folder something new goes in: this row, the one it is in, or, not said, that of the row selected. */
  folderFor(key: string | null = null): string | null {
    let at = key ?? this.at
    while (at !== null && !this.isFolder(at)) at = this.parentOf(at)
    return at
  }

  /** Types the name of something new in a folder (null: in none), starting from `value`. */
  nameNew(into: string | null, isFolder: boolean, naming: Naming, value = '') {
    this.finish(true)
    if (into !== null) for (const key of [...this.foldersOf(into).reverse(), into]) this.fold(key, false)
    const holder = into === null ? this.tree : this.made.get(into)?.row.nextElementSibling?.firstElementChild
    if (!holder) return
    // Where it will be: a folder over the folders, the rest under them.
    const under = [...holder.children].find((el) => el.classList.contains('tree-row') && !el.classList.contains('tree-dir'))
    const level = into === null ? 0 : this.places.get(into)!.level + 1
    this.type(naming, null, value, level, isFolder ? h('span', { className: 'tree-arrow', html: icon('expand') }) : null, (row) => holder.insertBefore(row, isFolder ? holder.firstChild : this.options.ordered ? null : under ?? null))
  }

  /** Types another name in the place of a row. */
  rename(key: string, naming: Naming) {
    this.finish(true)
    const { row } = (this.isShown(key) && this.made.get(key)) || {}
    if (!row) return
    const { item, level } = this.places.get(key)!
    const picture = item.picture?.() ?? null
    // Its picture goes to the field: the row is made again after.
    if (picture) this.made.delete(key)
    this.type(naming, key, item.name, level, item.holds ? h('span', { className: 'tree-arrow', html: icon('expand') }) : picture, (field) => row.replaceWith(field))
  }

  private type(naming: Naming, current: string | null, value: string, level: number, before: HTMLElement | null, place: (row: HTMLElement) => void) {
    const input = textField({ value, 'aria-label': naming.label })
    const row = h('div', { className: 'tree-row tree-name', style: `--level: ${level}` }, before, input, h('div', { className: 'tree-name-error', role: 'alert', hidden: true }))
    const stop = new AbortController()
    this.field = { ...naming, current, input, row, stop }
    place(row)
    const { signal } = stop
    let pressed = false
    input.addEventListener('input', () => this.checkName(), { signal })
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return
      if (e.key === 'Enter') {
        e.preventDefault()
        if (!this.checkName()) this.finish(true, true)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        this.finish(false, true)
      }
    }, { signal })
    // Left for another place of the page, it is accepted; for another app, it waits. A click
    // elsewhere does its own work first: drawing the tree again would take its row away.
    window.addEventListener('pointerdown', () => (pressed = true), { signal, capture: true })
    window.addEventListener('pointerup', () => {
      pressed = false
      if (document.activeElement !== input) setTimeout(() => !signal.aborted && this.finish(true))
    }, { signal, capture: true })
    input.addEventListener('blur', () => {
      if (!pressed && document.hasFocus()) this.finish(true)
    }, { signal })
    row.scrollIntoView({ block: 'nearest' })
    input.focus()
    // The name without its ending, which is rarely what changes.
    const dot = this.isFolder(current ?? '') ? -1 : value.lastIndexOf('.')
    input.setSelectionRange(0, dot < 0 ? value.length : dot)
  }

  /** Says under the field what is wrong with the name typed, and gives it; nothing typed is not wrong yet. */
  private checkName(): string | null {
    const { input, row, error: errorOf } = this.field!
    const typed = input.value.trim()
    const wrong = typed ? errorOf(typed) : null
    const error = row.querySelector<HTMLElement>('.tree-name-error')!
    error.hidden = !wrong
    error.textContent = wrong
    row.classList.toggle('wrong', !!wrong)
    return wrong
  }

  /** A name being typed is accepted, as a click elsewhere does. */
  settle() {
    this.finish(true)
  }

  /**
   * Closes the field: with `accept`, its name is taken, unless it is empty or wrong. `byKey`: the
   * keyboard goes on from there.
   */
  private finish(accept: boolean, byKey = false) {
    const f = this.field
    if (!f) return
    const typed = f.input.value.trim()
    const taken = accept && typed && !this.checkName() ? typed : null
    this.field = null
    f.stop.abort()
    this.drawn = null
    this.render()
    if (byKey) this.focus()
    f.done(taken, byKey)
  }

  // --- Dragging -----------------------------------------------------------------

  /** Drags the rows selected, or another one alone, onto a folder or anywhere among what it holds. */
  private startDrag(e: PointerEvent) {
    const key = this.keyOf(e.target)
    if (key === null || this.field || this.moreOf(e.target) || e.button !== 0 || e.pointerType === 'touch' || e.shiftKey || e.metaKey || e.ctrlKey || !this.host.dragged(key).length) return
    const { tree } = this
    let dragged: string[] = []
    let drop: (() => void) | null = null
    let over: string | null = null
    let waiting = 0
    dragRows(tree, e, {
      ghost: () => {
        if (!this.picked.has(key)) this.picked.one(key)
        this.at = key
        this.light()
        dragged = this.host.dragged(key)
        return this.host.ghost(dragged)
      },
      aim: (el) => {
        const on = el && tree.contains(el) ? el : null
        const row = this.keyOf(on)
        const near = row ?? on?.closest<HTMLElement>('.tree-folder')?.dataset.folder
        const into = near === undefined ? null : this.folderFor(near)
        drop = on && this.host.drop(dragged, into)
        // The folder is lit whole: its row, and what it holds. In none, it is all the list.
        tree.classList.toggle('drop-into', !!drop && into === null)
        for (const r of tree.querySelectorAll<HTMLElement>('.tree-row, .tree-folder')) {
          r.classList.toggle('drop-into', !!drop && into !== null && (r.dataset.folder ?? this.keyOf(r)) === into)
        }
        if (row !== over) {
          over = row
          clearTimeout(waiting)
          if (row !== null && this.isFolder(row) && this.isClosed(row)) waiting = window.setTimeout(() => this.fold(row, false), OPEN_AFTER_MS)
        }
        return !!drop
      },
      drop: () => drop!(),
      end: () => {
        clearTimeout(waiting)
        tree.classList.remove('drop-into')
      },
    })
  }
}
