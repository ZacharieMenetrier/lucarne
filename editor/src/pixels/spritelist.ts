// The list of the Pixels page: everything on the board, the groups (groups.ts) as its folders,
// one level deep. The list itself is tree.ts, as the Code page's; this file says what its rows
// are and does what is asked there: making a sprite, a tileset, a font or a group, renaming,
// duplicating, deleting, importing a font, moving to a group or out of one.

import { AUTOTILE_SIZE, type AutotileFormat } from '../../../runtime/autotiles'
import { nameError, uniqueName } from '../../../server/names.mjs'
import { BOARD_GAP } from '../board'
import { attempt, confirmDialog, h, openDialog, textField, toast } from '../dialog'
import type { Editor } from './editor'
import { blankFont, fontFromFile, fontNameFromFile, fontSample, presetFonts, type PresetFont } from '../font'
import type { MenuAction } from '../menu'
import { DELETE_KEY, RENAME_KEY, Tree, type TreeItem } from '../tree'
import { groupKey, groupNameError, groupOfKey, typedIn } from '../grouping'
import { deletionOf } from './deletion'
import { boardBase, type Project } from '../project'
import { MAX_ART_SIZE, MAX_TILESET_COLUMNS, MIN_TILESET_COLUMNS, defaultMeta, fontKey, isFont, isTileset, newSprite, shownName, tilesetKey, type Sprite } from '../sprite'
import { makeThumb } from '../thumbs'
import type { Rect } from '../bitmap'
import type { View } from './view'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

/** What the lists act on: the Pixels page's board, and what the other pages say. */
export interface SpriteListHost {
  readonly project: Project
  readonly editor: Editor
  readonly view: View
  /** board.json changed (a sprite came, went or moved). */
  boardChanged(): void
  /** Saves what is not saved yet. */
  flush(): Promise<void>
  /** A sprite is deleted: nothing of it is to be saved any more. */
  forget(name: string): void
  /** Thumbnails changed: the animation panel's too. */
  thumbsChanged(): void
  /** The maps that use a tileset's tiles or place a sprite (by its name on the board): it
   * cannot be deleted then. */
  mapsUsing(name: string): string[]
  /** A tileset or a sprite was renamed (names on the board): the maps follow. */
  renamed(from: string, to: string): Promise<void>
}

/** By the name shown, whatever it is: a tileset is found among the sprites it goes with. */
const byName = (a: string, b: string) => shownName(a).localeCompare(shownName(b), 'en', { numeric: true }) || (a < b ? -1 : 1)

/** The group a folder of the list is, "" for none. */
const groupOf = (key: string | null) => (key === null ? '' : groupOfKey(key) ?? '')

/** A new group's side when it is not drawn on the board, in sprite pixels. */
const GROUP_SIDE = 128

export class SpriteList {
  private spriteNames: string[] = []
  private readonly tree: Tree
  private readonly thumbs = new Map<string, HTMLCanvasElement>()
  /** The sprite drawn that the list last selected: another one is selected when it changes. */
  private seen: string | null = null
  private thumbTimer = 0
  private readonly staleThumbs = new Set<string>()

  constructor(private readonly host: SpriteListHost) {
    const { editor, view } = host
    $('empty-new').addEventListener('click', () => this.newSprite(null))
    this.tree = new Tree($('images-panel'), {
      title: 'Sprites',
      makes: (into) => this.makesAll(into),
      empty: 'Nothing on the board yet.',
      kept: `lucarne:open-groups:${host.project.name}`,
      startsClosed: true,
      sharesKeys: true,
    }, {
      open: (name, go) => {
        editor.activate(name)
        this.seen = editor.active
        view.focus(name, go)
        if (go) this.toBoard()
      },
      opened: (key) => view.focus(key),
      menu: (key) => this.menu(key),
      rename: (key) => this.rename(key),
      remove: (keys) => void this.deleteAll(keys).then(() => this.tree.focus()),
      // A group stays at the top: there is one level of them.
      dragged: (key) => (groupOfKey(key) === null ? this.tree.actedOn(key).filter((k) => groupOfKey(k) === null) : []),
      ghost: (names) => [makeThumb(editor.sprites.get(names[0])!.sprite.frames[0]), names.length > 1 ? `${names.length} items` : shownName(names[0])],
      drop: (names, into) => {
        const group = groupOf(into)
        if (names.every((n) => editor.sprites.get(n)?.group === group)) return null
        return () => {
          editor.moveToGroup(names, group)
          this.tree.select(names)
          view.reveal(names[0])
        }
      },
    })
    // Dropped in a group, or out of one, a sprite changes place in the list.
    let revision = 0
    editor.subscribe(() => {
      if (revision === editor.groupRevision) return
      revision = editor.groupRevision
      this.show()
    })
  }

  /** The names on the board, sorted. */
  get names(): readonly string[] {
    return this.spriteNames
  }

  /** Free space for a sprite of this size, near the middle of the screen. */
  freeSpot(w: number, hh: number) {
    const c = this.host.view.center()
    return this.host.editor.newSpot(w, hh, { x: Math.round(c.x - w / 2), y: Math.round(c.y - hh / 2) })
  }

  /** Makes a sprite active, brings it into view and selects its row. */
  focusSprite(name: string) {
    this.host.editor.activate(name)
    this.host.view.focus(name)
    // Not in the list yet: selected once it is (`mark`).
    if (!this.spriteNames.includes(name)) return
    this.seen = name
    this.tree.select([name])
  }

  /** The keyboard goes from the list to the board: its keys are the tools'. */
  private toBoard() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }

  /** Brings the list up to date with the board: sprites created, renamed or deleted. */
  refresh() {
    this.spriteNames = [...this.host.editor.sprites.keys()].sort()
    for (const name of this.spriteNames) {
      if (!this.thumbs.has(name)) this.thumbs.set(name, makeThumb(this.host.editor.sprites.get(name)!.sprite.frames[0]))
    }
    for (const name of this.thumbs.keys()) if (!this.host.editor.sprites.has(name)) this.thumbs.delete(name)
    this.show()
  }

  /** A sprite that could not be read keeps its name: a new one must not overwrite its files. */
  private nameTaken(name: string) {
    return this.spriteNames.includes(name) || this.host.editor.unread.has(name)
  }

  private uniqueName(base: string) {
    return uniqueName(base, (n) => this.nameTaken(n))
  }

  /** What is wrong with a name typed for a sprite, a tileset or a font (`prefix`: its
   * folder on the board, "tiles/" or "fonts/"; the name typed is without it, and `current` too). */
  private nameError(name: string, current?: string, prefix = '') {
    const kind = prefix === 'tiles/' ? 'tileset' : prefix === 'fonts/' ? 'font' : 'sprite'
    return nameError(name, kind, 'hero-walk', (n) => this.nameTaken(prefix + n), current)
  }

  /** The columns and rows fields of a tileset, in tiles: a width of MIN to MAX columns (fewer
   * when the picture would pass MAX_ART_SIZE), and rows as many as the picture allows. Both
   * change later from its bottom right corner (see `resizeRect`). */
  private tileFields(columns: number, rows: number) {
    const t = this.host.editor.tileSize
    const most = Math.floor(MAX_ART_SIZE / t)
    const maxColumns = Math.min(MAX_TILESET_COLUMNS, most)
    const width = h('input', { type: 'number', min: MIN_TILESET_COLUMNS, max: maxColumns, value: columns, name: 'columns', inputMode: 'numeric' })
    const height = h('input', { type: 'number', min: 1, max: most, value: rows, name: 'rows', inputMode: 'numeric' })
    const el = h('div', {}, h('label', {}, 'Columns', width), h('label', {}, 'Rows', height))
    const read = () => ({ w: Number(width.value) * t, h: Number(height.value) * t })
    const check = () => {
      const c = Number(width.value)
      const r = Number(height.value)
      if (!(Number.isInteger(c) && c >= MIN_TILESET_COLUMNS && c <= maxColumns)) return `Columns: a whole number between ${MIN_TILESET_COLUMNS} and ${maxColumns}.`
      if (!(Number.isInteger(r) && r >= 1 && r <= most)) return `Rows: a whole number between 1 and ${most}.`
      return null
    }
    return { el, read, check }
  }

  /**
   * A new tileset, in a format that never changes (see runtime/autotiles.ts): Tiles, placed one
   * by one, as many rows as wanted; or an autotile, Dual grid or Lines, made at the exact size
   * of its template, 4 × 4 tiles, which the board shows faintly to draw on.
   */
  private async newTileset(group: string) {
    const nameInput = textField({ value: shownName(this.uniqueName(tilesetKey('tileset'))) })
    const size = this.tileFields(8, 8)
    const t = this.host.editor.tileSize
    const formats: { id: AutotileFormat | null; name: string; about: string }[] = [
      { id: null, name: 'Tiles', about: 'Placed one by one, by hand.' },
      { id: 'dual', name: 'Dual grid', about: 'Areas that edge themselves: grass, water, sand, floors. 4 × 4 tiles.' },
      { id: 'lines', name: 'Lines', about: 'Joins its neighbours: fences, pipes, rails, paths. 4 × 4 tiles.' },
    ]
    let format: AutotileFormat | null = null
    const choices = formats.map((f) => {
      const input = h('input', { type: 'radio', name: 'tileset-format', checked: f.id === null })
      input.addEventListener('change', () => {
        format = f.id
        size.el.hidden = format !== null
      })
      return h('label', { className: 'format-choice' }, input, h('span', {}, h('strong', {}, f.name), h('small', { className: 'muted' }, f.about)))
    })
    const body = h('div', { className: 'fields' }, h('label', {}, 'Name', nameInput), h('div', { className: 'format-choices', role: 'radiogroup', 'aria-label': 'Format' }, ...choices), size.el)
    const res = await openDialog('New tileset', body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Create', value: 'ok', kind: 'primary' },
    ], () => this.nameError(nameInput.value.trim(), undefined, 'tiles/') ?? (format === 'dual' && t % 2 ? `A Dual grid is drawn half a tile off the cells: it needs an even tile size (the game's is ${t}).` : format ? null : size.check()))
    if (!res) return
    const name = tilesetKey(nameInput.value.trim())
    if (format) {
      const side = AUTOTILE_SIZE * t
      const sprite = newSprite(name, side, side)
      sprite.meta.format = format
      await this.create(sprite, group)
      return
    }
    const { w, h: hh } = size.read()
    await this.create(newSprite(name, w, hh), group)
  }

  /**
   * A new font: blank (every cell empty, to draw in; its cells grow from a corner), or a copy
   * of a preset, each shown writing a line. Picking one names the font after it, unless a
   * name was typed.
   */
  private async newFont(group: string) {
    const unique = (base: string) => shownName(this.uniqueName(fontKey(base)))
    let auto = unique('font')
    let chosen: PresetFont | null = null
    const nameInput = textField({ value: auto })
    const items: HTMLButtonElement[] = []
    const item = (preset: PresetFont | null) => {
      const b = h('button', {
        type: 'button',
        className: 'font-preset' + (preset === chosen ? ' active' : ''),
        onclick: () => {
          chosen = preset
          for (const i of items) i.classList.toggle('active', i === b)
          if (nameInput.value.trim() === auto) nameInput.value = auto = unique(preset?.name ?? 'font')
        },
      },
      h('span', {}, preset?.name ?? 'Blank'),
      preset ? fontSample(preset.sheet) : h('small', { className: 'muted' }, 'Draw every character in its cell.'))
      items.push(b)
      return b
    }
    const list = h('div', { className: 'font-presets' }, item(null))
    const body = h('div', { className: 'fields' }, h('label', {}, 'Name', nameInput), h('h3', { className: 'field-title' }, 'Start from'), list)
    void presetFonts().then((all) => list.append(...all.map(item)), (err: Error) => toast(`Could not read the fonts: ${err.message}`))
    const closed = openDialog('New font', body, [
      { label: 'Import…', value: 'import', kind: 'left' },
      { label: 'Cancel', value: 'cancel' },
      { label: 'Create', value: 'ok', kind: 'primary' },
    ], (v) => (v === 'ok' ? this.nameError(nameInput.value.trim(), undefined, 'fonts/') : null), 'instrument-dialog')
    // The file picker opens in the click itself: Safari opens none once the click is over
    // (the dialog answers a moment later).
    body.closest('dialog')!.querySelector('button[value="import"]')!.addEventListener('click', () => this.importFont(group))
    const res = await closed
    if (res !== 'ok') return
    const name = fontKey(nameInput.value.trim())
    const preset = chosen as PresetFont | null
    const sheet = preset ? preset.sheet.clone() : blankFont()
    if (preset?.license) await this.host.project.saveLicense(boardBase(name), preset.license)
    await this.create({ name, meta: defaultMeta(sheet.width, sheet.height), frames: [sheet] }, group)
  }

  /** Gives a font cells for the characters of a text it does not have: another language's. */
  private async addCharacters(name: string) {
    const text = h('textarea', { rows: 5, spellcheck: false, name: 'characters' })
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Text', text),
      h('p', { className: 'muted' }, 'Paste a text, or an alphabet: each character the font does not have gets a cell to draw it in.'))
    this.focusSprite(name)
    await openDialog(`Add characters to ${shownName(name)}`, body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Add', value: 'ok', kind: 'primary' },
    ], () => (this.host.editor.active === name ? this.host.editor.addCharacters(text.value) : 'This font is not there any more.'))
  }

  /** Asks for a pixel font file (and its license, if it has one) and puts it on the board. */
  private importFont(group: string) {
    const picker = h('input', { type: 'file', multiple: true, accept: '.ttf,.otf,.woff,.woff2,.txt,.md' })
    picker.addEventListener('change', () => void this.importFontFiles([...(picker.files ?? [])], group))
    picker.click()
  }

  private async importFontFiles(files: File[], group: string) {
    const source = files.find((f) => /\.(ttf|otf|woff2?)$/i.test(f.name))
    if (!source) return toast('Choose a font file: .ttf, .otf or .woff (and its license).')
    const licenseFile = files.find((f) => f !== source && /\.(txt|md)$/i.test(f.name))
    let sheet
    try {
      sheet = await fontFromFile(await source.arrayBuffer())
    } catch (err) {
      return toast(`Could not read the font: ${(err as Error).message}`)
    }
    const name = this.uniqueName(fontKey(fontNameFromFile(source.name)))
    if (licenseFile) await this.host.project.saveLicense(boardBase(name), await licenseFile.text())
    await this.create({ name, meta: defaultMeta(sheet.width, sheet.height), frames: [sheet] }, group)
  }

  /** Types the name of a new sprite in a folder of the list: one tile large, its corners resize it (Move tool). */
  private newSprite(into: string | null) {
    const side = this.host.editor.tileSize
    this.tree.nameNew(into, false, {
      label: 'Name of the sprite',
      error: (typed) => {
        const { group, name } = typedIn(groupOf(into), typed)
        return (into === null && typed.includes('/') ? groupNameError(group) : null) ?? this.nameError(name)
      },
      done: async (typed, byKey) => {
        if (!typed) return
        const { group, name } = typedIn(groupOf(into), typed)
        if (group && !this.host.editor.groups.has(group)) this.makeGroup(group)
        await this.create(newSprite(name, side, side), group)
        // On to drawing it.
        if (byKey) this.toBoard()
      },
    })
  }

  // --- Groups

  private groupError(name: string, current?: string) {
    return groupNameError(name, (n) => this.host.editor.groups.has(n), current)
  }

  /** Types the name of a new group: of a frame drawn on the board, with what is in it, or an empty one. */
  newGroup(frame?: Rect) {
    const { editor } = this.host
    this.tree.settle()
    this.tree.nameNew(null, true, {
      label: 'Name of the group',
      error: (typed) => this.groupError(typed),
      done: (name, byKey) => {
        // Another may be drawn by now.
        if (editor.draft === frame) editor.draft = null
        if (!name) return editor.emit()
        this.makeGroup(name, frame)
        if (!byKey) return
        this.tree.select([groupKey(name)])
        this.tree.focus()
      },
      // A frame drawn starts with a name, so that a click elsewhere keeps it.
    }, frame ? uniqueName('group', (n) => editor.groups.has(n)) : '')
  }

  /** Makes a group, empty near the middle of the screen unless its frame is drawn. */
  private makeGroup(name: string, frame?: Rect) {
    const { editor, view } = this.host
    if (frame) return editor.addGroup(name, frame)
    const c = view.center()
    // In no group: there is one level of them.
    const spot = editor.newSpot(GROUP_SIDE, GROUP_SIDE, { x: Math.round(c.x - GROUP_SIDE / 2), y: Math.round(c.y - GROUP_SIDE / 2) }, '')
    editor.addGroup(name, { ...spot, w: GROUP_SIDE, h: GROUP_SIDE })
    view.reveal(groupKey(name))
  }

  private repackGroup(group: string) {
    this.host.editor.repackGroup(group)
    this.host.view.reveal(groupKey(group))
  }

  /** Saves something new and puts it on the board, near the middle of the screen: in `group` ("" for none), or, not said, in the one shown there. */
  async create(sprite: Sprite, group?: string) {
    if (!(await attempt('create', () => this.host.project.saveSprite(sprite)))) return
    const { width: w, height: hh } = sprite.frames[0]
    if (group === undefined) {
      const spot = this.freeSpot(w, hh)
      this.host.editor.addSprite(sprite, spot.x, spot.y)
    } else {
      const c = this.host.view.center()
      this.host.editor.addTo(sprite, group, { x: Math.round(c.x - w / 2), y: Math.round(c.y - hh / 2) })
    }
    this.host.boardChanged()
    this.refresh()
    this.focusSprite(sprite.name)
  }

  /** Types another name in the place of a row. */
  private rename(key: string) {
    const group = groupOfKey(key)
    const shown = group ?? shownName(key)
    const prefix = key.slice(0, key.length - shown.length)
    const { editor } = this.host
    this.tree.rename(key, {
      label: `New name of ${shown}`,
      error: (typed) => (group === null ? this.nameError(typed, shown, prefix) : this.groupError(typed, group)),
      done: async (typed, byKey) => {
        if (!typed || typed === shown) return
        const to = prefix + typed
        if (group !== null) {
          this.tree.renamed((k) => (k === key ? to : k))
          editor.renameGroup(group, typed)
        } else if (!editor.sprites.has(key) || !(await this.renameSprite(key, to))) return
        if (!byKey) return
        this.tree.select([to])
        this.tree.focus()
      },
    })
  }

  /** Copies a sprite under a new name, next to it on the board. */
  private async duplicateSprite(from: string) {
    await this.host.flush()
    const copy = this.host.editor.snapshot(from)
    if (!copy) return
    copy.name = this.uniqueName(`${from}-copy`)
    const copied = await attempt('duplicate', async () => {
      await this.host.project.saveSprite(copy)
      await this.host.project.copyLicense(boardBase(from), boardBase(copy.name))
    })
    if (!copied) return
    const r = this.host.editor.rectOf(from)!
    this.host.editor.addTo(copy, this.host.editor.sprites.get(from)!.group, { x: r.x + r.w + BOARD_GAP, y: r.y })
    this.host.boardChanged()
    this.refresh()
    this.focusSprite(copy.name)
  }

  /** Returns whether its row is still the one the keyboard is on: another may be by the time its files are written. */
  private async renameSprite(from: string, to: string): Promise<boolean> {
    await this.host.flush()
    const snapshot = this.host.editor.snapshot(from)
    if (!snapshot) return false
    snapshot.name = to
    const renamed = await attempt('rename', async () => {
      await this.host.project.saveSprite(snapshot)
      await this.host.project.copyLicense(boardBase(from), boardBase(to))
      await this.host.project.deleteSprite(from)
    })
    if (!renamed) return false
    const on = this.tree.at === from
    this.host.editor.renameSprite(from, to)
    this.host.boardChanged()
    await this.host.renamed(from, to)
    const thumb = this.thumbs.get(from)
    this.thumbs.delete(from)
    if (thumb) this.thumbs.set(to, thumb)
    this.refresh()
    return on
  }

  /** Deletes the rows selected (Delete, on the board too), once confirmed. */
  deletePicked() {
    return this.deleteAll(this.tree.selected)
  }

  private async deleteAll(keys: string[]) {
    if (!keys.length) return
    const { editor, project } = this.host
    const held = new Map(keys.flatMap((key) => {
      const group = groupOfKey(key)
      return group === null ? [] : [[group, this.heldBy(group)] as const]
    }))
    const { title, message, remove, groups } = deletionOf(keys.filter((k) => groupOfKey(k) === null), this.host.mapsUsing, held)
    // Empty groups hold nothing to lose, and ⌘Z brings them back.
    const empty = !remove.length && groups.length === held.size && groups.length > 0
    if (!empty) {
      if (!remove.length) return void (await openDialog(title, h('p', {}, message), [{ label: 'OK', value: 'ok', kind: 'primary' }]))
      if (!(await confirmDialog(title, message, 'Delete', true))) return
    }
    for (const name of remove) {
      // Gone meanwhile (another app, git).
      if (!editor.sprites.has(name)) continue
      this.host.forget(name)
      if (!(await attempt(`delete “${shownName(name)}”`, () => project.deleteSprite(name)))) break
      editor.removeSprite(name)
      this.host.boardChanged()
    }
    for (const group of groups) if (!this.heldBy(group).length) editor.ungroup(group)
    this.refresh()
  }

  /** What is in a group, by name. */
  private heldBy(group: string): string[] {
    const { sprites } = this.host.editor
    return this.spriteNames.filter((n) => sprites.get(n)?.group === group).sort(byName)
  }

  /** A sprite was drawn on: its thumbnail follows, a moment later. */
  scheduleThumb(name: string) {
    this.staleThumbs.add(name)
    if (this.thumbTimer) return
    this.thumbTimer = window.setTimeout(() => {
      this.thumbTimer = 0
      for (const n of this.staleThumbs) {
        const snap = this.host.editor.snapshot(n)
        if (!snap) continue
        const old = this.thumbs.get(n)
        const thumb = makeThumb(snap.frames[0])
        this.thumbs.set(n, thumb)
        old?.replaceWith(thumb)
      }
      this.staleThumbs.clear()
      this.host.thumbsChanged()
    }, 250)
  }

  /** The rows of the list: the groups, each with what it holds, then what is in none. */
  private show() {
    const { editor } = this.host
    const groups = new Map<string, TreeItem[]>([...editor.groups.keys()].sort().map((g) => [g, []]))
    const free: TreeItem[] = []
    for (const name of [...this.spriteNames].sort(byName)) {
      const pl = editor.sprites.get(name)
      if (pl) (groups.get(pl.group) ?? free).push(this.item(name))
    }
    this.tree.show([...[...groups].map(([group, holds]) => ({ key: groupKey(group), name: group, holds, menu: true })), ...free])
    this.mark()
  }

  private item(name: string): TreeItem {
    const kind = isTileset(name) ? 'tileset' : isFont(name) ? 'font' : ''
    return {
      key: name,
      name: shownName(name),
      picture: () => this.thumbs.get(name) ?? h('span', { className: 'thumb' }),
      after: () => (kind ? [h('span', { className: 'tree-count muted' }, kind)] : []),
      menu: true,
    }
  }

  /** What makes something, in this folder of the list. */
  private makes(into: string | null): MenuAction[] {
    return [
      { label: 'New Sprite…', run: () => this.newSprite(into) },
      { label: 'New Tileset…', run: () => void this.newTileset(groupOf(into)) },
      { label: 'New Font…', run: () => void this.newFont(groupOf(into)) },
    ]
  }

  /** Everything that can be made: a group too, which goes in none. */
  private makesAll(into: string | null): MenuAction[] {
    return [...this.makes(into), { label: 'New Group…', separated: true, run: () => this.newGroup() }]
  }

  private menu(key: string | null): MenuAction[] {
    if (key === null) return this.makesAll(null)
    const on = this.tree.actedOn(key)
    const remove = { key: DELETE_KEY, danger: true, run: () => void this.deleteAll(on).then(() => this.tree.focus()) }
    if (on.length > 1) return [{ label: `Delete ${on.length} items`, ...remove }]
    const group = groupOfKey(key)
    const rename = { label: 'Rename…', key: RENAME_KEY, run: () => this.rename(key) }
    if (group === null) {
      return [
        rename,
        { label: 'Duplicate', run: () => void this.duplicateSprite(key) },
        ...(isFont(key) ? [{ label: 'Add characters…', run: () => void this.addCharacters(key) }] : []),
        { label: 'Delete', ...remove },
      ]
    }
    return [
      ...this.makes(key),
      { ...rename, separated: true },
      ...(this.heldBy(group).length ? [{ label: 'Repack', run: () => this.repackGroup(group) }] : []),
      { label: 'Ungroup', run: () => this.host.editor.ungroup(group) },
      { label: 'Delete', ...remove },
    ]
  }

  /** Selects the sprite being drawn, its group opened, when it is another one: closing a group, or moving a sprite, changes nothing. */
  mark() {
    const { active } = this.host.editor
    if (active === this.seen || (active !== null && !this.spriteNames.includes(active))) return
    this.seen = active
    if (active !== null) this.tree.select([active])
  }
}
