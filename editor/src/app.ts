// The Pixels page: the board of sprites, its tools and shortcuts, and saving it. Its panels
// are their own modules: the palette (palettepanel.ts), the lists of sprites, tilesets and
// fonts (spritelist.ts), the animation (frames.ts).

import { BOARD_GAP, shelfLayout } from './board'
import { BOARD_FILE, PALETTE_FILE, SETTINGS_FILE } from '../../server/layout.mjs'
import { SHADE, hexToColor, isHex } from './color'
import { h, openDialog, toast } from './dialog'
import { Editor, type ToolId } from './editor'
import { Autosave, showSaveStatus, type SaveStatus } from './autosave'
import { FramesPanel } from './frames'
import { icon } from './icons'
import { createEditorSwitch, createMenu, currentPage } from './menu'
import { attachInput } from './input'
import { PalettePanel } from './palettepanel'
import { normalizeHex, type Project } from './project'
import { isPlaying } from './play'
import type { Session } from './session'
import { isFont, isTileset, shownName } from './sprite'
import { SpriteList } from './spritelist'
import { tagColor } from './tagcolors'
import { View } from './view'
import { renderOnChange } from './model'

const TOOLS: { id: ToolId; label: string; key: string }[] = [
  { id: 'pencil', label: 'Pencil', key: 'B' },
  { id: 'eraser', label: 'Eraser', key: 'E' },
  { id: 'fill', label: 'Fill', key: 'G' },
  { id: 'picker', label: 'Eyedropper', key: 'I' },
  { id: 'line', label: 'Line', key: 'L' },
  { id: 'rect', label: 'Rectangle', key: 'R' },
  { id: 'rectFill', label: 'Filled rectangle', key: '⇧R' },
  { id: 'select', label: 'Select', key: 'M' },
  { id: 'move', label: 'Move sprite', key: 'V' },
]

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

/** The autosave's keys besides the board's items (by board name): those names cannot be one. */
/** What the page saves, by file (see autosave.ts). */
const BOARD_KEY = BOARD_FILE
const PALETTE_KEY = PALETTE_FILE
const SETTINGS_KEY = SETTINGS_FILE

// ---------------------------------------------------------------------------

/**
 * The mark a row of the image card starts with, as the board marks what it places: the origin
 * a blue dot, a point a grey one, tiles above the actors a blue ▲, a box a square in its tag's
 * color (`box` alone: a new one, its tag not named yet).
 */
type Marker = 'origin' | 'point' | 'above' | 'box' | string

function marker(m: Marker) {
  const known = ['origin', 'point', 'above', 'box'].includes(m)
  return h('span', {
    className: `card-mark card-mark-${known ? m : 'box'}`,
    ...(known ? {} : { style: `--mark: ${m}` }),
    'aria-hidden': 'true',
  })
}

/** A list of the image card (its points, its boxes): a title and its +, and the rows. */
function cardList(kind: string, title: string, addTitle: string, add: () => void) {
  const singular = kind.replace(/e?s$/, '')
  return h('div', { id: `image-card-${kind}`, className: 'card-points' },
    h('div', { className: 'card-points-head' },
      h('span', {}, title),
      h('button', { type: 'button', className: 'icon', title: addTitle, 'aria-label': `Add a ${singular}`, html: icon('add'), onclick: add })),
    h('div', { id: `image-card-${singular}-list`, className: 'card-point-list' }))
}

/**
 * A row of the image card: one button that chooses what it places (and the tool with it), lit
 * while chosen, then its trash. The origin and the tiles above have neither name nor trash.
 */
function cardRow(r: {
  id: string
  marker: Marker
  name: string
  /** Not a name the code writes (Origin, Above the actors): in the text's font. */
  plain?: boolean
  /** What it is, quiet, at its end: where the origin is. */
  value?: string
  on: boolean
  title: string
  choose: () => void
  rename?: () => void
  deleteTitle?: string
  remove?: () => void
}) {
  return h('div', { className: `card-point${r.on ? ' active' : ''}`, 'data-id': r.id },
    h('button', {
      type: 'button',
      className: `card-point-name${r.plain ? ' plain' : ''}`,
      title: r.title,
      onclick: r.choose,
      ...(r.rename ? { ondblclick: r.rename } : {}),
    }, marker(r.marker), h('span', {}, r.name), ...(r.value ? [h('span', { className: 'card-point-value' }, r.value)] : [])),
    ...(r.on && r.remove ? [h('button', {
      type: 'button',
      className: 'icon',
      title: r.deleteTitle,
      'aria-label': r.deleteTitle,
      html: icon('trash'),
      onclick: r.remove,
    })] : []))
}

/** Is a name being typed in this list? It is then not drawn again under the cursor. */
function isTyping(list: HTMLElement) {
  return !!document.activeElement && list.querySelector('input') === document.activeElement
}

/**
 * A field in a list of the image card, in the place of the row `id` (a rename) or at its end
 * (a new one), shaped as a row: Enter keeps it, Esc or leaving it empty forgets it.
 */
function nameField(f: { list: HTMLElement; id: string | null; marker: Marker; value: string; placeholder: string; label: string; datalist?: string; done: (name: string) => void }) {
  const row = f.id === null ? null : f.list.querySelector(`[data-id="${CSS.escape(f.id)}"]`)
  const input = h('input', {
    type: 'text',
    value: f.value,
    placeholder: f.placeholder,
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    ...(f.datalist ? { list: f.datalist } : {}),
    'aria-label': f.label,
  })
  const el = h('label', { className: 'card-point card-point-field' }, marker(f.marker), input)
  let finished = false
  const finish = (keep: boolean) => {
    if (finished) return
    finished = true
    el.remove()
    f.done(keep ? input.value.trim() : '')
  }
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true)
    else if (e.key === 'Escape') finish(false)
    else return
    e.preventDefault()
    e.stopPropagation()
  })
  input.addEventListener('blur', () => finish(true))
  if (row) row.replaceWith(el)
  else f.list.append(el)
  input.focus()
  input.select()
}

export class App {
  readonly editor: Editor
  readonly view: View
  /** Saves the board's items (by board name) and board.json; reads them again, and the
   * palette and the settings, when they change on disk. */
  private readonly saver: Autosave
  private readonly palette: PalettePanel
  private readonly list: SpriteList
  private readonly frames: FramesPanel
  private rememberedSprite: string | null = null
  /** The maps that use a tileset's tiles or place a sprite (by its name on the board): it
   * cannot be deleted then. */
  mapsUsing: (name: string) => string[] = () => []
  /** A tileset or a sprite was renamed (names on the board): the maps follow. */
  onRenamed: (from: string, to: string) => Promise<void> = async () => {}
  /** Saves the sprites not saved yet (what the game's code draws with). */
  saveSprites() {
    return this.saver.flush()
  }

  constructor(
    private readonly project: Project,
    private readonly session: Session,
  ) {
    this.editor = new Editor(project.palette)
    this.editor.shadows = project.shadows
    this.editor.tileSize = project.settings.tileSize
    this.editor.tags = [...project.settings.tags]
    this.view = new View($<HTMLCanvasElement>('canvas'), this.editor)
    try {
      this.view.showChecker = localStorage.getItem('lucarne.checker') === '1'
      this.view.seeShade = localStorage.getItem('lucarne.see-shade') === '1'
    } catch {}
    this.saver = new Autosave({
      save: (key) => {
        // Taken now: the editor's frames go on changing while it is written.
        if (key === BOARD_KEY) {
          const board = this.editor.boardFile()
          return () => this.project.saveBoard(board)
        }
        const sprite = this.editor.snapshot(key)
        return sprite ? () => this.project.saveSprite(sprite) : null
      },
      reload: (key, refused) => {
        if (key === BOARD_KEY) return this.reloadBoard(refused)
        if (key === PALETTE_KEY) return this.reloadPalette()
        if (key === SETTINGS_KEY) return this.reloadSettings()
        return this.reloadSprite(key, refused)
      },
      status: (s) => this.renderStatus(s),
    })
    this.palette = new PalettePanel(project, this.editor, () => this.saver.edited(BOARD_KEY))
    this.frames = new FramesPanel(this.editor)
    this.list = new SpriteList({
      project,
      editor: this.editor,
      view: this.view,
      boardChanged: () => this.saver.edited(BOARD_KEY),
      flush: () => this.saver.flush(),
      forget: (name) => this.saver.drop(name),
      thumbsChanged: () => this.frames.refreshThumbs(),
      mapsUsing: (name) => this.mapsUsing(name),
      renamed: (from, to) => this.onRenamed(from, to),
    })
    session.onSave(() => this.saver.flush())
    this.editor.onEdit = (name) => {
      this.saver.edited(name)
      this.list.scheduleThumb(name)
    }
    this.editor.onMoved = () => this.saver.edited(BOARD_KEY)
    // Tags are the game's (game.json), named here, in the card's Boxes.
    this.editor.onTags = (tags) => {
      this.project.settings = { ...this.project.settings, tags: [...tags] }
      void this.project.saveSettings(this.project.settings).catch((err) => toast(`game.json could not be saved: ${err instanceof Error ? err.message : String(err)}`))
    }
    project.onChange((path) => {
      const file = project.kindOf(path)
      if (file?.kind === 'item') this.saver.changed(file.name)
      else if (file?.kind === 'board') this.saver.changed(BOARD_KEY)
      else if (file?.kind === 'palette') this.saver.changed(PALETTE_KEY)
      else if (file?.kind === 'settings') this.saver.changed(SETTINGS_KEY)
    })
    this.editor.onReveal = (name) => this.view.reveal(name)
    this.editor.onMessage = toast
  }

  async start() {
    this.buildTopbar()
    this.buildTools()
    this.buildSelectionBar()
    this.buildCard()
    this.bindKeys()
    renderOnChange(this.editor, () => this.render())

    this.palette.render()
    await this.loadBoard()
    const last = this.lastSprite
    const names = this.list.names
    this.editor.activate(last && names.includes(last) ? last : (names[0] ?? null))
    this.view.fit()
    this.render()
    this.saver.start()
  }

  /** Loads every sprite and places it on the board. */
  private async loadBoard() {
    const [files, board] = await Promise.all([this.project.readBoard(), this.project.loadBoard()])
    const { placements, background, paletteRows } = board.value
    board.hold()
    this.editor.background = background
    this.editor.paletteRows = paletteRows
    this.palette.render()
    const names = [...files.keys()]
    const failed: { name: string; err: Error }[] = []
    const sprites = await Promise.all(
      names.map(async (name) => {
        const loaded = files.get(name)!
        try {
          const sprite = await this.project.spriteFrom(name, loaded.value)
          loaded.hold()
          return sprite
        } catch (err) {
          failed.push({ name, err: err as Error })
          return null
        }
      }),
    )
    if (failed.length === 1) toast(failed[0].err.message)
    else if (failed.length) toast(`${failed.length} sprites could not be read (${failed[0].err.message}). Reload to try again.`)
    // board.json is never written from a partial read: a sprite that failed keeps its place.
    this.editor.unread = new Map()
    for (const { name } of failed) {
      const p = placements.get(name)
      if (p) this.editor.unread.set(name, p)
    }
    const unplaced: { name: string; w: number; h: number }[] = []
    for (const s of sprites) {
      if (!s) continue
      const p = placements.get(s.name)
      if (p) this.editor.addSprite(s, p.x, p.y)
      else unplaced.push({ name: s.name, w: s.meta.frameWidth, h: s.meta.frameHeight })
    }
    // Sprites with no position yet (first opening, files added by hand) go
    // in rows below the others.
    const b = this.editor.bounds()
    const origin = b ? { x: b.x, y: b.y + b.h + BOARD_GAP * 2 } : { x: 0, y: 0 }
    const layout = shelfLayout(unplaced, origin)
    for (const s of sprites) {
      const p = s && layout.get(s.name)
      if (p) this.editor.addSprite(s, p.x, p.y)
    }
    // Only sprites whose files are gone are dropped from board.json.
    const listed = new Set(names)
    const stale = [...placements.keys()].some((n) => !listed.has(n))
    const untangled = this.editor.untangle()
    if (unplaced.length || stale || untangled) this.saver.edited(BOARD_KEY)
    this.list.refresh()
  }

  /** Reads a sprite, a tileset or a font again (see `Saving.reload`): it may have come, gone,
   * or changed. */
  private async reloadSprite(name: string, refused: boolean) {
    const loaded = await this.project.loadSprite(name)
    if (loaded.same) return true
    const sprite = loaded.value && (await this.project.spriteFrom(name, loaded.value).catch((err: Error) => err))
    if (this.editor.editing(name) || (!refused && this.saver.waiting(name))) return false
    const shown = this.editor.sprites.has(name)
    // A file that cannot be read keeps the editor's version, which its next save writes.
    if (sprite instanceof Error) toast(`“${shownName(name)}” changed on disk but cannot be read (${sprite.message}). The editor keeps its version.`)
    else if (sprite === null) {
      if (shown) {
        this.editor.removeSprite(name)
        this.saver.drop(name)
        this.saver.edited(BOARD_KEY)
      }
    } else if (shown) {
      const before = this.editor.rectOf(name)!
      this.editor.reloadSprite(sprite)
      const after = this.editor.rectOf(name)!
      if ((after.w !== before.w || after.h !== before.h) && this.editor.untangle()) this.saver.edited(BOARD_KEY)
      this.list.scheduleThumb(name)
    } else {
      // Where board.json places it (git brings both), or where a new sprite goes.
      const placed = this.editor.unread.get(name)
      this.editor.unread.delete(name)
      const { width: w, height: hh } = sprite.frames[0]
      const spot = placed ?? this.list.freeSpot(w, hh)
      this.editor.addSprite(sprite, spot.x, spot.y)
      if (!placed || this.editor.untangle()) this.saver.edited(BOARD_KEY)
    }
    loaded.hold()
    if (refused && sprite && !(sprite instanceof Error)) toast(`“${shownName(name)}” changed on disk while you edited it: it is as on disk now. Undo (⌘Z) to bring your change back.`)
    if (!shown || sprite === null) this.list.refresh()
    return true
  }

  /** Reads board.json again (see `Saving.reload`): where the sprites are, the board's color. */
  private async reloadBoard(refused: boolean) {
    const loaded = await this.project.loadBoard()
    if (loaded.same) return true
    if (this.editor.dragging || (!refused && this.saver.waiting(BOARD_KEY))) return false
    const { placements, background, paletteRows } = loaded.value
    this.editor.placeAll(placements)
    this.editor.background = background
    this.editor.paletteRows = paletteRows
    loaded.hold()
    if (this.editor.untangle()) this.saver.edited(BOARD_KEY)
    if (refused) toast('The board changed on disk while you moved sprites: they are where it says now.')
    this.palette.render()
    this.render()
    return true
  }

  /** Reads palette.json again: its colors replace the palette's. */
  private async reloadPalette() {
    const loaded = await this.project.loadPalette()
    if (loaded.same) return true
    const palette = loaded.value
    // Unreadable or gone, the editor keeps its colors (its next change writes them).
    if (palette instanceof Error) toast(`palette.json changed on disk but cannot be read (${palette.message}). The editor keeps its colors.`)
    else if (palette) {
      this.project.setPalette(palette.colors, palette.shadows)
      this.editor.setPalette(this.project.palette, this.project.shadows)
      this.palette.render()
    }
    loaded.hold()
    return true
  }

  /** Reads game.json again. */
  private async reloadSettings() {
    const loaded = await this.project.loadSettings()
    if (loaded.same) return true
    this.project.settings = loaded.value
    this.editor.loadTags(loaded.value.tags)
    this.setTileSize(loaded.value.tileSize)
    loaded.hold()
    return true
  }

  // --- Sprites --------------------------------------------------------------

  private get lastKey() {
    return `lucarne:last-sprite:${this.project.name}`
  }

  private get lastSprite(): string | null {
    try {
      return localStorage.getItem(this.lastKey)
    } catch {
      return null
    }
  }

  private set lastSprite(name: string | null) {
    try {
      if (name) localStorage.setItem(this.lastKey, name)
      else localStorage.removeItem(this.lastKey)
    } catch {
      // Storage unavailable: not important.
    }
  }

  /** The game's tile size changed (settings): tilesets are cut differently. */
  setTileSize(size: number) {
    this.editor.tileSize = size
    this.view.requestRender()
  }

  // --- Construction ---------------------------------------------------------

  private buildTopbar() {
    $('topbar').prepend(createMenu(), createEditorSwitch())
    $('topbar').append(...this.session.barEnd())
    $('grid').innerHTML = icon('grid')
    $('checker').innerHTML = icon('checker')
    $('see-shade').innerHTML = icon('shade')
    $('fit').innerHTML = icon('fit')
    $('grid').addEventListener('click', () => this.toggleGrid())
    $('checker').addEventListener('click', () => this.toggleChecker())
    $('see-shade').addEventListener('click', () => this.toggleSeeShade())
    $('background').addEventListener('click', () => void this.editBackground())
    $('fit').addEventListener('click', () => this.view.fit())
  }

  /** The editor's own board color, used when the game sets none. */
  private get defaultBackground() {
    return getComputedStyle(document.documentElement).getPropertyValue('--stage-bg').trim() || '#202028'
  }

  private async editBackground() {
    const initial = this.editor.background ?? this.defaultBackground
    const picker = h('input', { type: 'color', value: initial })
    const hex = h('input', { type: 'text', value: initial, autocapitalize: 'off', autocomplete: 'off', spellcheck: false })
    const set = (value: string) => {
      picker.value = value
      hex.value = value
    }
    picker.addEventListener('input', () => (hex.value = picker.value))
    hex.addEventListener('input', () => {
      if (isHex(hex.value)) picker.value = normalizeHex(hex.value).slice(0, 7)
    })
    const swatches = h('div', { className: 'bg-swatches' })
    for (const c of this.project.palette) {
      swatches.append(h('button', { type: 'button', className: 'swatch', title: c, style: `--c: ${c}`, onclick: () => set(c) }))
    }
    const body = h('div', { className: 'fields' },
      h('p', { className: 'muted' }, 'Color behind the sprites, saved with this game. Try the color of your game’s sky or ground.'),
      h('div', { className: 'color-row' }, picker, hex),
      h('label', {}, 'From the palette', swatches),
    )
    const res = await openDialog('Board color', body, [
      { label: 'Default', value: 'reset', kind: 'left' },
      { label: 'Cancel', value: 'cancel' },
      { label: 'Save', value: 'ok', kind: 'primary' },
    ], (v) => (v === 'ok' && (!isHex(hex.value) || normalizeHex(hex.value).length !== 7) ? 'Use the #rrggbb format.' : null))
    if (res === 'reset') this.editor.setBackground(null)
    else if (res === 'ok') {
      const value = normalizeHex(hex.value)
      this.editor.setBackground(value === this.defaultBackground ? null : value)
    }
  }

  private toggleChecker() {
    this.view.showChecker = !this.view.showChecker
    try {
      localStorage.setItem('lucarne.checker', this.view.showChecker ? '1' : '')
    } catch {}
    this.view.requestRender()
    this.render()
  }

  private toggleSeeShade() {
    this.view.seeShade = !this.view.seeShade
    try {
      localStorage.setItem('lucarne.see-shade', this.view.seeShade ? '1' : '')
    } catch {}
    this.view.requestRender()
    this.render()
  }

  private toggleGrid() {
    this.view.showGrid = !this.view.showGrid
    this.view.requestRender()
    this.render()
  }

  private buildTools() {
    const nav = $('tools')
    for (const t of TOOLS) {
      nav.append(
        h('button', {
          className: 'tool',
          title: `${t.label} (${t.key})`,
          'aria-label': t.label,
          'data-tool': t.id,
          html: icon(t.id),
          onclick: () => {
            if (this.editor.toolApplies(t.id)) this.editor.setTool(t.id)
            else toast(this.editor.whyNot(t.id))
          },
        }),
      )
    }
  }

  /**
   * The card of the image being drawn, over the canvas at the bottom right: its name and
   * size, its own tools, and for a sprite its animation and whether it is placed on maps by
   * itself. A font has none.
   */
  private buildCard() {
    const place = h('input', {
      type: 'checkbox',
      className: 'switch',
      'aria-labelledby': 'image-card-place',
      onchange: () => this.editor.setPlaceable(place.checked),
    })
    // How the sprite is shown, not what it is: a view toggle, as the board's (grid,
    // checkerboard), lit while the panel of its frames is open under the canvas. It says how
    // many frames there are, which is what it shows. Never a switch: switches say what the
    // image is (placed on maps).
    const frames = h('button', {
      type: 'button',
      id: 'anim-toggle',
      className: 'card-view-toggle',
      title: 'Show its frames and their speed, under the canvas (A)',
      'aria-pressed': 'false',
      onclick: () => this.toggleFrames(),
    }, h('span', { html: icon('frames') }), h('span', { id: 'anim-toggle-count' }))
    // Top down: what the image is (its name, its size, its frames, whether it is placed on
    // maps as it is), then what is placed on it, each a row that chooses it: a sprite's origin
    // and points, a tileset's tiles above, every image's boxes.
    const card = h('section', { id: 'image-card', className: 'float-card', 'aria-label': 'Image', hidden: true },
      h('header', { className: 'image-card-head' },
        h('h2', { id: 'image-card-name' }),
        h('div', { className: 'image-card-meta' }, h('span', { id: 'image-card-size' }), frames)),
      h('label', {
        id: 'image-card-place-row',
        className: 'image-card-place',
        title: 'Listed with the actors in the World editor, to place on the maps as it is: a table, a tree',
      }, h('span', { id: 'image-card-place' }, 'Place on maps'), place),
      h('div', { id: 'image-card-tool', className: 'card-point-list' }),
      this.buildPoints(),
      this.buildBoxes())
    $('stage').append(card)
  }

  /** The keys the points and boxes lists were last drawn for: drawn again only when they change. */
  private pointsKey = ''
  private boxesKey = ''

  /**
   * A sprite's points, in its card: where the game attaches another sprite (a hand, a hat).
   * A row chooses its point and the Point tool with it: a click on the sprite places it on the
   * frame shown. + names a new one, placed on every frame by its first click. The chosen row
   * has its trash; a double click on its name renames it.
   */
  private buildPoints() {
    return cardList('points', 'Points', 'Add a point: where the game attaches another sprite (a hand, a hat)', () => this.namePoint(null))
  }

  private renderPoints() {
    const ed = this.editor
    const list = $('image-card-point-list')
    const names = ed.pointNames
    const chosen = ed.tool === 'point' ? ed.point : null
    const key = JSON.stringify([ed.active, names, chosen])
    // A name being typed stays as it is.
    if (key === this.pointsKey || isTyping(list)) return
    this.pointsKey = key
    list.replaceChildren(...names.map((name) => cardRow({
      id: name,
      marker: 'point',
      name,
      on: name === chosen,
      title: name === chosen ? 'Double-click to rename it' : `Place ${name}: click the sprite`,
      choose: () => ed.choosePoint(name),
      rename: () => this.namePoint(name),
      deleteTitle: `Delete ${name}, on every frame`,
      remove: () => ed.deletePoint(name),
    })))
  }

  /** A field in the list to name a new point (`from` null) or rename one. */
  private namePoint(from: string | null) {
    nameField({
      list: $('image-card-point-list'),
      id: from,
      marker: 'point',
      value: from ?? '',
      placeholder: 'hand, hat…',
      label: from === null ? 'New point' : `Rename ${from}`,
      done: (name) => {
        this.pointsKey = ''
        const why = name ? (from === null ? this.editor.addPoint(name) : this.editor.renamePoint(from, name)) : null
        if (why) toast(why)
        this.render()
      },
    })
  }

  /**
   * The image's boxes, in its card, as its points are: one per tag, in the tag's color. A row
   * chooses its box and the Box tool with it: a drag on the image draws it on the frame shown
   * (on a tileset, in the tile pressed), a click in it takes it off. + names a new one: a tag
   * of the game, or a new tag, drawn on every frame by its first drag. The chosen row has its
   * trash; a double click on its name renames the tag, in the whole game.
   */
  private buildBoxes() {
    const el = cardList('boxes', 'Boxes', 'Add a box: a body, a blade, where it can be hurt, a wall, water', () => this.nameBox(null))
    el.append(h('datalist', { id: 'image-card-box-tags' }))
    return el
  }

  private renderBoxes() {
    const ed = this.editor
    const list = $('image-card-box-list')
    const slots = ed.boxList
    const chosen = ed.tool === 'box' ? ed.tag : null
    const tileset = !!ed.sprite && isTileset(ed.sprite.name)
    const key = JSON.stringify([ed.active, ed.tags, slots, chosen])
    if (key === this.boxesKey || isTyping(list)) return
    this.boxesKey = key
    list.replaceChildren(...slots.map((slot) => {
      const name = ed.tags[slot] || `#${slot}`
      return cardRow({
        id: String(slot),
        marker: tagColor(slot),
        name,
        on: slot === chosen,
        title: slot === chosen
          ? 'Double-click to rename the tag, in the whole game'
          : tileset ? `Draw ${name}: click a tile, or drag in it` : `Draw ${name}: drag on the sprite`,
        choose: () => ed.chooseBox(slot),
        rename: () => this.nameBox(slot),
        deleteTitle: tileset ? `Delete ${name}, on every tile` : `Delete ${name}, on every frame`,
        remove: () => ed.deleteBox(slot),
      })
    }))
    // + offers the game's tags this image has no box of.
    $('image-card-box-tags').replaceChildren(...ed.tags.filter((n, i) => n && !slots.includes(i)).map((n) => h('option', { value: n })))
  }

  /** A field in the list to name a new box (`slot` null) by its tag, or rename a tag. */
  private nameBox(slot: number | null) {
    const from = slot === null ? '' : this.editor.tags[slot]
    nameField({
      list: $('image-card-box-list'),
      id: slot === null ? null : String(slot),
      marker: slot === null ? 'box' : tagColor(slot),
      value: from,
      placeholder: 'solid, hurt, water…',
      label: slot === null ? 'New box: its tag' : `Rename ${from}`,
      datalist: slot === null ? 'image-card-box-tags' : undefined,
      done: (name) => {
        this.boxesKey = ''
        const why = name ? (slot === null ? this.editor.addBox(name) : this.editor.renameTag(slot, name)) : null
        if (why) toast(why)
        this.render()
      },
    })
  }

  private toggleFrames() {
    this.frames.toggle()
    this.render()
  }

  private renderCard() {
    const ed = this.editor
    const sprite = ed.sprite
    const card = $('image-card')
    card.hidden = !sprite || isFont(sprite.name)
    if (card.hidden || !sprite) return
    const tileset = isTileset(sprite.name)
    const name = $('image-card-name')
    name.textContent = shownName(sprite.name)
    name.title = shownName(sprite.name)
    const { frameWidth: w, frameHeight: hgt } = sprite.meta
    const ts = ed.tileSize
    $('image-card-size').textContent = tileset ? `${w} × ${hgt} · ${w / ts} × ${hgt / ts} tiles` : `${w} × ${hgt}`
    const frames = sprite.meta.frames.length
    const toggle = $('anim-toggle')
    toggle.hidden = tileset
    toggle.classList.toggle('active', this.frames.opened)
    toggle.setAttribute('aria-pressed', String(this.frames.opened))
    $('anim-toggle-count').textContent = `${frames} frame${frames > 1 ? 's' : ''}`
    $('image-card-place-row').hidden = tileset
    card.querySelector<HTMLInputElement>('#image-card-place-row input')!.checked = ed.placeable
    $('image-card-points').hidden = tileset
    if (!tileset) this.renderPoints()
    // The image's own one thing, before its lists: a sprite's origin (the pixel it is
    // anchored by, not a point the game attaches to), a tileset's tiles above the actors.
    const one = $('image-card-tool')
    const origin = ed.origin
    const oneKey = JSON.stringify([tileset, ed.tool, origin])
    if (one.dataset.key !== oneKey) {
      one.dataset.key = oneKey
      one.replaceChildren(tileset
        ? cardRow({
          id: 'above',
          marker: 'above',
          name: 'Above the actors',
          plain: true,
          on: ed.tool === 'above',
          title: 'Tiles drawn over the actors: click a tile, or drag over tiles (U)',
          choose: () => ed.setTool('above'),
        })
        : cardRow({
          id: 'origin',
          marker: 'origin',
          name: 'Origin',
          plain: true,
          value: origin ? `${origin.x}, ${origin.y}` : 'none',
          on: ed.tool === 'origin',
          title: 'The pixel it is anchored by in the game: click it on the sprite, again to clear it (O)',
          choose: () => ed.setTool('origin'),
        }))
    }
    this.renderBoxes()
  }

  private buildSelectionBar() {
    const bar = $('selbar')
    const btn = (label: string, title: string, action: () => void, extra: Record<string, unknown> = {}) =>
      h('button', { title, onclick: action, ...extra }, label)
    // `data-mode`: shown only with a selection ('select') or only with linked copies ('link').
    const sel = { 'data-mode': 'select' }
    bar.append(
      btn('All', 'Select all (⌘A)', () => this.editor.selectAll(), sel),
      btn('Copy', 'Copy (⌘C)', () => this.editor.copy(), { ...sel, 'data-needs': 'sel' }),
      btn('Cut', 'Cut (⌘X)', () => this.editor.cut(), { ...sel, 'data-needs': 'sel' }),
      btn('Paste', 'Paste (⌘V)', () => this.editor.paste(), { ...sel, 'data-needs': 'clip' }),
      h('button', { ...sel, title: 'Flip horizontally (⇧H)', html: icon('flipH'), onclick: () => this.editor.flip('h') }),
      h('button', { ...sel, title: 'Flip vertically (⇧V)', html: icon('flipV'), onclick: () => this.editor.flip('v') }),
      h('button', { ...sel, title: 'Rotate 90° clockwise (⇧T)', html: icon('rotate'), onclick: () => this.editor.rotate() }),
      // Greyed out until the selection has copies, but a click still says why not.
      btn('Copies', '', () => this.editor.linkCopies(), { ...sel, id: 'sel-copies' }),
      h('span', { id: 'sel-linked', className: 'sel-linked', 'data-mode': 'link' }),
      btn('Clear', 'Clear (Delete)', () => this.editor.deleteSelection(), { 'data-needs': 'sel' }),
      btn('Done', 'Done (Enter)', () => this.editor.deselect(), { 'data-needs': 'sel', className: 'primary' }),
    )
  }

  private bindKeys() {
    const input = attachInput(this.view.canvas, this.view, this.editor)
    const toolKeys: Record<string, ToolId> = { b: 'pencil', e: 'eraser', g: 'fill', i: 'picker', l: 'line', r: 'rect', m: 'select', o: 'origin', v: 'move', u: 'above' }

    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement
      if (currentPage() !== 'editor' || isPlaying() || target.closest('input, select, textarea, dialog')) return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      const ed = this.editor

      if (e.key === ' ') {
        input.setSpace(true)
        e.preventDefault()
        return
      }
      if (mod) {
        if (k === 'z') e.shiftKey ? ed.redo() : ed.undo()
        else if (k === 'y') ed.redo()
        else if (k === 'c') ed.copy()
        else if (k === 'x') ed.cut()
        else if (k === 'v') ed.paste()
        else if (k === 'a') ed.selectAll()
        else if (k === 'd') ed.deselect()
        else if (k === 's') void this.saver.flush()
        else return
        e.preventDefault()
        return
      }
      if (e.altKey) return
      if (k === 'r' && e.shiftKey) ed.setTool('rectFill')
      else if (k === 'h' && e.shiftKey) ed.flip('h')
      else if (k === 'v' && e.shiftKey) ed.flip('v')
      else if (k === 't' && e.shiftKey) ed.rotate()
      else if (!e.shiftKey && toolKeys[k]) {
        if (ed.toolApplies(toolKeys[k])) ed.setTool(toolKeys[k])
        else toast(ed.whyNot(toolKeys[k]))
      }
      else if (e.key === 'Delete' || e.key === 'Backspace') ed.deleteSelection()
      else if (k === 'a' && !e.shiftKey) this.toggleFrames()
      else if (k === 'f' && !e.shiftKey) ed.link ? ed.unlink() : ed.linkCopies()
      else if (e.key === 'Enter' && !ed.selection && !ed.floating && !ed.link) ed.playing ? ed.stop() : ed.play()
      else if (k === ',' || k === '<') e.shiftKey ? ed.moveFrame(-1) : ed.setFrameIndex(ed.frame - 1)
      else if (k === '.' || k === '>') e.shiftKey ? ed.moveFrame(1) : ed.setFrameIndex(ed.frame + 1)
      else if (e.key === 'Escape' || e.key === 'Enter') ed.deselect()
      else if (e.key === '#') this.toggleGrid()
      else if (e.key === '0') this.view.fit()
      else if (e.key === '+' || e.key === '=') this.zoomStep(1)
      else if (e.key === '-') this.zoomStep(-1)
      else if (k === 's' && !e.shiftKey) ed.setColor(SHADE)
      else if (/^[1-9]$/.test(e.key)) {
        const hex = this.project.palette[Number(e.key) - 1]
        if (hex) ed.setColor(hexToColor(hex))
      } else return
      e.preventDefault()
    })
    window.addEventListener('keyup', (e) => {
      if (e.key === ' ') input.setSpace(false)
    })
  }

  private zoomStep(dir: 1 | -1) {
    const c = this.view.canvas
    const z = this.view.zoom
    const next = dir > 0 ? Math.max(z + 1, Math.round(z * 1.5)) : Math.min(z - 1, Math.round(z / 1.5))
    this.view.zoomAt(next, c.width / 2, c.height / 2)
  }

  // --- Interface rendering --------------------------------------------------

  private render() {
    const ed = this.editor
    const sprite = ed.sprite

    $('app').classList.toggle('no-sprite', ed.sprites.size === 0)
    if (sprite && sprite.name !== this.rememberedSprite) {
      this.rememberedSprite = sprite.name
      this.lastSprite = sprite.name
    }
    $('grid').classList.toggle('active', this.view.showGrid)
    $('checker').classList.toggle('active', this.view.showChecker)
    $('see-shade').classList.toggle('active', this.view.seeShade)
    $('background-swatch').style.background = ed.background ?? ''

    for (const el of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
      el.classList.toggle('active', el.dataset.tool === ed.tool)
    }
    this.renderCard()

    // The selection bar: with Select, and while copies are linked (whatever the tool), as it
    // says so and ends it.
    const bar = $('selbar')
    const link = ed.link
    bar.hidden = !sprite || (ed.tool !== 'select' && !link)
    for (const el of bar.querySelectorAll<HTMLElement>('[data-mode]')) el.hidden = (el.dataset.mode === 'link') !== !!link
    for (const el of bar.querySelectorAll<HTMLButtonElement>('[data-needs]')) {
      el.disabled = el.dataset.needs === 'sel' ? !ed.selection && !link : !ed.clipboard
    }
    if (link) {
      const on = link.copies.filter((c) => c.on)
      const images = new Set(on.map((c) => c.name)).size
      const count = on.length === link.copies.length ? `${on.length} copies` : `${on.length} of ${link.copies.length} copies`
      $('sel-linked').textContent = `${count} linked · ${images} ${images === 1 ? 'image' : 'images'}`
    } else if (!bar.hidden) {
      const { copies, why } = ed.copiesOfSelection()
      const el = $('sel-copies')
      el.textContent = why ? 'Copies' : `Copies ${copies.length}`
      el.title = why ?? 'Link them: what is drawn in one is drawn in all (F)'
      el.classList.toggle('unavailable', !!why)
    }

    this.palette.mark()
    this.list.mark()
    this.frames.render()
  }

  private renderStatus(s: SaveStatus) {
    showSaveStatus($('save-status'), s)
  }
}
