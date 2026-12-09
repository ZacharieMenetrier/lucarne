// The lists of the Pixels page (sprites, tilesets, fonts), and what is done from them:
// creating one, renaming, duplicating, deleting, importing a font.

import { AUTOTILE_SIZE, type AutotileFormat } from '../../runtime/autotiles'
import { nameError, uniqueName } from '../../server/names.mjs'
import { BOARD_GAP } from './board'
import { confirmDialog, h, openDialog, toast } from './dialog'
import type { Editor } from './editor'
import { blankFont, fontFromFile, fontNameFromFile, fontSample, presetFonts, type PresetFont } from './font'
import { icon } from './icons'
import { dockNew } from './listnew'
import { createActionsMenu } from './menu'
import type { Project } from './project'
import { MAX_SIZE, TILESET_COLUMNS, defaultMeta, fontKey, fontName, isFont, isTileset, newSprite, shownName, tilesetKey, type Sprite } from './sprite'
import { makeThumb } from './thumbs'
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

type ImageKind = 'sprite' | 'tileset' | 'font'
const KIND_LABELS: Record<ImageKind, string> = { sprite: 'sprite', tileset: 'tileset', font: 'font' }

function kindOf(name: string): ImageKind {
  return isTileset(name) ? 'tileset' : isFont(name) ? 'font' : 'sprite'
}

export class SpriteList {
  private spriteNames: string[] = []
  /** The kind of image the list shows: it follows the image being drawn. */
  private tab: ImageKind = 'sprite'
  private readonly thumbs = new Map<string, HTMLCanvasElement>()
  private readonly rows = new Map<string, HTMLElement>()
  /** The sprite whose row is marked active. */
  private marked: string | null = null
  private thumbTimer = 0
  private readonly staleThumbs = new Set<string>()

  constructor(private readonly host: SpriteListHost) {
    $('empty-new').addEventListener('click', () => void this.newSprite())
    $('images-new').addEventListener('click', () => {
      if (this.tab === 'tileset') void this.newTileset()
      else if (this.tab === 'font') void this.newFont()
      else void this.newSprite()
    })
    for (const el of document.querySelectorAll<HTMLElement>('[data-image-tab]')) {
      el.addEventListener('click', () => this.showTab(el.dataset.imageTab as ImageKind))
    }
    this.showTab('sprite')
    dockNew($('images-new'), () => $(`${this.tab}-list`))
  }

  /** Shows one kind of image in the list, its tab lit, and the button under it makes that kind. */
  private showTab(tab: ImageKind) {
    this.tab = tab
    for (const el of document.querySelectorAll<HTMLElement>('[data-image-tab]')) {
      const on = el.dataset.imageTab === tab
      el.classList.toggle('active', on)
      el.setAttribute('aria-selected', String(on))
    }
    $('sprite-list').hidden = tab !== 'sprite'
    $('tileset-list').hidden = tab !== 'tileset'
    $('font-list').hidden = tab !== 'font'
    $('images-new').innerHTML = `${icon('add')}<span>New ${KIND_LABELS[tab]}</span>`
  }

  /** The names on the board, sorted. */
  get names(): readonly string[] {
    return this.spriteNames
  }

  /** Free space for a sprite of this size, near the middle of the screen. */
  freeSpot(w: number, hh: number) {
    const c = this.host.view.center()
    return this.host.editor.layout.freeSpot(w, hh, { x: c.x - w / 2, y: c.y - hh / 2 }, BOARD_GAP)
  }

  /** Makes a sprite active and brings it into view (sprite list). */
  focusSprite(name: string) {
    this.host.editor.activate(name)
    this.host.view.focus(name)
  }

  /** Brings the list up to date with the board: sprites created, renamed or deleted. */
  refresh() {
    this.spriteNames = [...this.host.editor.sprites.keys()].sort()
    for (const name of this.spriteNames) {
      if (!this.thumbs.has(name)) this.thumbs.set(name, makeThumb(this.host.editor.sprites.get(name)!.sprite.frames[0]))
    }
    for (const name of this.thumbs.keys()) if (!this.host.editor.sprites.has(name)) this.thumbs.delete(name)
    this.renderRows()
  }

  /** A sprite that could not be read keeps its name: a new one must not overwrite its files. */
  private nameTaken(name: string) {
    return this.spriteNames.includes(name) || this.host.editor.unread.has(name)
  }

  private uniqueName(base: string) {
    return uniqueName(base, (n) => this.nameTaken(n))
  }

  private sizeFields(w: number, hgt: number) {
    const width = h('input', { type: 'number', min: 1, max: MAX_SIZE, value: w, name: 'width', inputMode: 'numeric' })
    const height = h('input', { type: 'number', min: 1, max: MAX_SIZE, value: hgt, name: 'height', inputMode: 'numeric' })
    const presets = h('div', { className: 'presets' })
    for (const n of [8, 16, 32, 64]) {
      presets.append(
        h('button', {
          type: 'button',
          onclick: () => {
            width.value = height.value = String(n)
          },
        }, `${n}×${n}`),
      )
    }
    const row = h('div', { className: 'size-row' },
      h('label', {}, 'Width', width),
      h('label', {}, 'Height', height),
    )
    const read = () => ({ w: Number(width.value), h: Number(height.value) })
    const check = () => {
      const { w, h: hh } = read()
      const ok = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_SIZE
      return ok(w) && ok(hh) ? null : `Size must be a whole number between 1 and ${MAX_SIZE}.`
    }
    return { el: h('div', {}, row, presets), read, check }
  }

  /** What is wrong with a name typed for a sprite, a tileset or a font (`prefix`: its
   * folder on the board, "tiles/" or "fonts/"; the name typed is without it, and `current` too). */
  private nameError(name: string, current?: string, prefix = '') {
    const kind = prefix === 'tiles/' ? 'tileset' : prefix === 'fonts/' ? 'font' : 'sprite'
    return nameError(name, kind, 'hero-walk', (n) => this.nameTaken(prefix + n), current)
  }

  /** The rows field of a tileset: its width is always TILESET_COLUMNS tiles. */
  private tileFields(rows: number) {
    const t = this.host.editor.tileSize
    const most = Math.floor(MAX_SIZE / t)
    const height = h('input', { type: 'number', min: 1, max: most, value: rows, name: 'rows', inputMode: 'numeric' })
    const el = h('div', {},
      h('label', {}, 'Rows', height),
      h('p', { className: 'muted' }, `${TILESET_COLUMNS} tiles wide, in tiles of ${t} × ${t} pixels (the game’s tile size). Add rows later by dragging a corner.`))
    const read = () => ({ w: TILESET_COLUMNS * t, h: Number(height.value) * t })
    const check = () => {
      const v = Number(height.value)
      return Number.isInteger(v) && v >= 1 && v <= most ? null : `Rows: a whole number between 1 and ${most}.`
    }
    return { el, read, check }
  }

  /**
   * A new tileset, in a format that never changes (see runtime/autotiles.ts): Tiles, placed one
   * by one, as many rows as wanted; or an autotile, Dual grid or Lines, made at the exact size
   * of its template, 4 × 4 tiles, which the board shows faintly to draw on.
   */
  async newTileset() {
    const nameInput = h('input', { type: 'text', value: shownName(this.uniqueName(tilesetKey('tileset'))), autocapitalize: 'off', autocomplete: 'off', spellcheck: false })
    const size = this.tileFields(8)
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
      await this.create(sprite)
      return
    }
    const { w, h: hh } = size.read()
    await this.create(newSprite(name, w, hh))
  }

  /**
   * A new font: blank (every cell empty, to draw in; its cells grow from a corner), or a copy
   * of a preset, each shown writing a line. Picking one names the font after it, unless a
   * name was typed.
   */
  async newFont() {
    const unique = (base: string) => shownName(this.uniqueName(fontKey(base)))
    let auto = unique('font')
    let chosen: PresetFont | null = null
    const nameInput = h('input', { type: 'text', value: auto, autocapitalize: 'off', autocomplete: 'off', spellcheck: false })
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
    body.closest('dialog')!.querySelector('button[value="import"]')!.addEventListener('click', () => this.importFont())
    const res = await closed
    if (res !== 'ok') return
    const name = fontKey(nameInput.value.trim())
    const preset = chosen as PresetFont | null
    const sheet = preset ? preset.sheet.clone() : blankFont()
    if (preset?.license) await this.host.project.saveFontLicense(fontName(name), preset.license)
    await this.create({ name, meta: defaultMeta(sheet.width, sheet.height), frames: [sheet] })
  }

  /** Asks for a pixel font file (and its license, if it has one) and puts it on the board. */
  importFont() {
    const picker = h('input', { type: 'file', multiple: true, accept: '.ttf,.otf,.woff,.woff2,.txt,.md' })
    picker.addEventListener('change', () => void this.importFontFiles([...(picker.files ?? [])]))
    picker.click()
  }

  private async importFontFiles(files: File[]) {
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
    if (licenseFile) await this.host.project.saveFontLicense(fontName(name), await licenseFile.text())
    await this.create({ name, meta: defaultMeta(sheet.width, sheet.height), frames: [sheet] })
  }

  async newSprite() {
    const nameInput = h('input', { type: 'text', value: this.uniqueName('sprite'), autocapitalize: 'off', autocomplete: 'off', spellcheck: false })
    const size = this.sizeFields(16, 16)
    const body = h('div', { className: 'fields' }, h('label', {}, 'Name', nameInput), size.el)
    const res = await openDialog('New sprite', body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Create', value: 'ok', kind: 'primary' },
    ], () => this.nameError(nameInput.value.trim()) ?? size.check())
    if (!res) return

    const { w, h: hh } = size.read()
    await this.create(newSprite(nameInput.value.trim(), w, hh))
  }

  /** Saves a new sprite or tileset and puts it on the board, in free space near the middle of the screen. */
  private async create(sprite: Sprite) {
    try {
      await this.host.project.saveSprite(sprite)
    } catch (err) {
      return toast(`Could not create: ${(err as Error).message}`)
    }
    const { width: w, height: hh } = sprite.frames[0]
    const spot = this.freeSpot(w, hh)
    this.host.editor.addSprite(sprite, spot.x, spot.y)
    this.host.boardChanged()
    this.refresh()
    this.focusSprite(sprite.name)
  }

  private async askRename(from: string) {
    const shown = shownName(from)
    const prefix = from.slice(0, from.length - shown.length)
    const nameInput = h('input', { type: 'text', value: shown, autocapitalize: 'off', autocomplete: 'off', spellcheck: false })
    const body = h('div', { className: 'fields' }, h('label', {}, 'Name', nameInput))
    queueMicrotask(() => nameInput.select())
    const res = await openDialog(isTileset(from) ? 'Rename tileset' : isFont(from) ? 'Rename font' : 'Rename sprite', body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Rename', value: 'ok', kind: 'primary' },
    ], () => this.nameError(nameInput.value.trim(), shown, prefix))
    const name = nameInput.value.trim()
    if (res !== 'ok' || name === shown || !this.host.editor.sprites.has(from)) return
    await this.renameSprite(from, prefix + name)
  }

  /** Copies a sprite under a new name, next to it on the board. */
  private async duplicateSprite(from: string) {
    await this.host.flush()
    const copy = this.host.editor.snapshot(from)
    if (!copy) return
    copy.name = this.uniqueName(`${from}-copy`)
    try {
      await this.host.project.saveSprite(copy)
      await this.copyFontLicense(from, copy.name)
    } catch (err) {
      return toast(`Could not duplicate: ${(err as Error).message}`)
    }
    const r = this.host.editor.rectOf(from)!
    const spot = this.host.editor.layout.freeSpot(r.w, r.h, { x: r.x + r.w + BOARD_GAP, y: r.y }, BOARD_GAP)
    this.host.editor.addSprite(copy, spot.x, spot.y)
    this.host.boardChanged()
    this.refresh()
    this.focusSprite(copy.name)
  }

  /** A font's license goes with its copies. */
  private async copyFontLicense(from: string, to: string) {
    if (!isFont(from)) return
    const license = await this.host.project.loadFontLicense(fontName(from))
    if (license !== null) await this.host.project.saveFontLicense(fontName(to), license)
  }

  private async renameSprite(from: string, to: string) {
    await this.host.flush()
    const snapshot = this.host.editor.snapshot(from)
    if (!snapshot) return
    snapshot.name = to
    try {
      await this.host.project.saveSprite(snapshot)
      await this.copyFontLicense(from, to)
      await this.host.project.deleteSprite(from)
    } catch (err) {
      return toast(`Could not rename: ${(err as Error).message}`)
    }
    this.host.editor.renameSprite(from, to)
    this.host.boardChanged()
    await this.host.renamed(from, to)
    const thumb = this.thumbs.get(from)
    this.thumbs.delete(from)
    if (thumb) this.thumbs.set(to, thumb)
    this.refresh()
  }

  private async deleteSprite(name: string) {
    const maps = this.host.mapsUsing(name)
    if (maps.length) {
      const list = maps.map((m) => `“${m}”`).join(', ')
      const s = maps.length > 1 ? '' : 's'
      const [title, why] = isTileset(name)
        ? ['Tileset in use', `the map${maps.length > 1 ? 's' : ''} ${list} use${s} its tiles. Erase them from the map first.`]
        : ['Sprite in use', `the map${maps.length > 1 ? 's' : ''} ${list} place${s} it. Erase it from the map first (Tiles mode, on the sprites).`]
      await openDialog(title, h('p', {}, `“${shownName(name)}” cannot be deleted: ${why}`), [{ label: 'OK', value: 'ok', kind: 'primary' }])
      return
    }
    const shown = shownName(name)
    const ok = await confirmDialog(
      isTileset(name) ? 'Delete tileset' : isFont(name) ? 'Delete font' : 'Delete sprite',
      isTileset(name)
        ? `“${shown}” (tiles/${shown}.png) will be deleted from the game folder. Git keeps the history of versions already committed.`
        : isFont(name)
          ? `“${shown}” (fonts/${shown}.png, and its license) will be deleted from the game folder. Git keeps the history of versions already committed.`
          : `“${name}” (PNG and JSON) will be deleted from the game folder. Git keeps the history of versions already committed.`,
      'Delete',
      true,
    )
    if (!ok || !this.host.editor.sprites.has(name)) return
    this.host.forget(name)
    try {
      await this.host.project.deleteSprite(name)
    } catch (err) {
      return toast(`Could not delete: ${(err as Error).message}`)
    }
    this.host.editor.removeSprite(name)
    this.host.boardChanged()
    this.refresh()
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

  /**
   * The rows of the three lists (sprites, tilesets, fonts), in order. Only the rows of what
   * came or went are made or removed: a board of thousands of sprites keeps the others.
   */
  private renderRows() {
    const lists = { sprite: $('sprite-list'), tileset: $('tileset-list'), font: $('font-list') }
    for (const [name, row] of this.rows) {
      if (!this.host.editor.sprites.has(name)) {
        row.remove()
        this.rows.delete(name)
      }
    }
    const next = { sprite: null as ChildNode | null, tileset: null as ChildNode | null, font: null as ChildNode | null }
    for (const list of Object.values(lists)) list.querySelector(':scope > p')?.remove()
    for (const [kind, list] of Object.entries(lists) as [keyof typeof lists, HTMLElement][]) next[kind] = list.firstChild
    for (const name of this.spriteNames) {
      const kind = kindOf(name)
      let row = this.rows.get(name)
      if (!row) {
        row = this.makeRow(name)
        this.rows.set(name, row)
      }
      const thumb = this.thumbs.get(name)
      const shown = row.querySelector('.thumb')
      if (thumb && shown !== thumb) shown?.replaceWith(thumb)
      // Already in its place: nothing moves.
      if (next[kind] === row) next[kind] = row.nextSibling
      else lists[kind].insertBefore(row, next[kind])
    }
    for (const [kind, list] of Object.entries(lists) as [ImageKind, HTMLElement][]) {
      // Before the New button, when it is in the list.
      if (!list.querySelector(':scope > .sprite-row')) list.prepend(h('p', { className: 'muted' }, `No ${KIND_LABELS[kind]}s yet.`))
    }
    this.mark()
  }

  private makeRow(name: string) {
    const label = shownName(name)
    const menu = createActionsMenu(`Options for ${label}`, [
      { label: 'Rename', run: () => void this.askRename(name) },
      { label: 'Duplicate', run: () => void this.duplicateSprite(name) },
      { label: 'Delete', run: () => void this.deleteSprite(name), danger: true },
    ])
    return h('div', { className: 'sprite-row', 'data-row': name },
      h('button', { className: 'sprite-item', 'data-name': name, onclick: () => this.focusSprite(name) },
        this.thumbs.get(name) ?? h('span', { className: 'thumb' }),
        h('span', { className: 'sprite-label' }, label)),
      menu.el)
  }

  /** Marks the row of the sprite being drawn. */
  mark() {
    const active = this.host.editor.active
    if (this.marked === active) return
    if (this.marked !== null) this.rows.get(this.marked)?.querySelector('.sprite-item')?.classList.remove('active')
    if (active !== null) this.rows.get(active)?.querySelector('.sprite-item')?.classList.add('active')
    this.marked = active
    // Another image drawn (picked on the board, made, undone to): the list shows its kind,
    // and its row.
    if (active !== null) {
      this.showTab(kindOf(active))
      this.rows.get(active)?.scrollIntoView({ block: 'nearest' })
    }
  }
}
