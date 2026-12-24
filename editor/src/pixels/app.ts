// The Pixels page: the board of sprites, its tools and shortcuts, and saving it. Its panels
// are their own modules: the palette (palettepanel.ts), the lists of sprites, tilesets and
// fonts (spritelist.ts), the animation (frames.ts).

import { BOARD_GAP, shelfLayout } from '../board'
import { BRUSH_SIZES, brushOffsets } from '../bitmap'
import { BOARD_FILE, ICON_SPRITE, PALETTE_FILE, SETTINGS_FILE } from '../../../server/layout.mjs'
import { colorToCss, hexToColor, isHex } from '../color'
import { h, openDialog, textField, toast } from '../dialog'
import { Editor, type Shading, type ToolId } from './editor'
import { Autosave, showSaveStatus, type SaveStatus } from '../autosave'
import { FramesPanel } from './frames'
import { icon } from '../icons'
import { createEditorSwitch, createMenu, currentPage, goTo, openWhenThere } from '../menu'
import { attachInput } from './input'
import { PalettePanel } from './palettepanel'
import { HALF_BLACK, normalizeHex, type Project } from '../project'
import { ChangedOnDisk } from '../storage'
import { isPlaying } from '../play/play'
import type { Session } from '../session'
import { isFont, isTileset, newSprite, shownName } from '../sprite'
import { SpriteList } from './spritelist'
import { sheet } from '../sheet'
import { tagColor } from '../tagcolors'
import { View } from './view'
import { renderOnChange } from '../model'

/** The side of a new icon, in pixels (see drawIcon). */
const ICON_SIDE = 32

const TOOLS: { id: ToolId; label: string; key: string }[] = [
  { id: 'pencil', label: 'Pencil', key: 'B' },
  { id: 'eraser', label: 'Eraser', key: 'E' },
  { id: 'fill', label: 'Fill', key: 'G' },
  { id: 'picker', label: 'Eyedropper', key: 'I' },
  { id: 'line', label: 'Line', key: 'L' },
  { id: 'rect', label: 'Rectangle', key: 'R' },
  { id: 'ellipse', label: 'Ellipse', key: 'C' },
  { id: 'select', label: 'Select', key: 'M' },
  { id: 'move', label: 'Move, or draw a group on the empty board', key: 'V' },
]

/** The brush tools' sizes and onion skin, kept by this browser between sessions: how one
 * draws, not what the game is. Symmetry is not: it is for a sprite at a time, and found on
 * the next day it would draw where it is not wanted. */
const BRUSH_KEY = 'lucarne.brush'

/** What the pencil can put down, in its dropdown. */
const SHADINGS: { value: Shading; label: string; title: string }[] = [
  { value: null, label: 'Color', title: 'Puts the color down' },
  { value: 'darker', label: 'Darker', title: 'Each color gone over takes its shadow (⌥: lighter, for a stroke)' },
  { value: 'lighter', label: 'Lighter', title: 'Each color gone over takes the color it is the shadow of (⌥: darker, for a stroke)' },
]
/** The swatch of the color the pencil puts down, before the word Color. */
const SWATCH = '<span class="shading-swatch" aria-hidden="true"></span>'
const ONION_KEY = 'lucarne.onion'

/** A brush size's button picture: the pixels it covers, at their size in a 4-pixel square. */
function brushIcon(size: number): string {
  const offsets = brushOffsets(size)
  const lo = offsets.reduce((m, o) => Math.min(m, o.x), 0)
  const shift = 2 - (lo + (size - 1) / 2) - 0.5
  const cells = offsets.map((o) => `<rect x="${o.x + shift + 0.07}" y="${o.y + shift + 0.07}" width="0.86" height="0.86" rx="0.12"/>`).join('')
  return `<svg viewBox="-0.4 -0.4 4.8 4.8" width="22" height="22" fill="currentColor" aria-hidden="true">${cells}</svg>`
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

/** The autosave's keys besides the board's items (by board name): those names cannot be one. */
/** What the page saves, by file (see autosave.ts). */
const BOARD_KEY = BOARD_FILE
const PALETTE_KEY = PALETTE_FILE
const SETTINGS_KEY = SETTINGS_FILE

// ---------------------------------------------------------------------------

/**
 * The mark a row of the image card starts with, as the board marks what it places: a point a
 * grey dot, a layer a blue square (the default one a figure: the actors
 * are on it), a box a square in its tag's color (`box` alone: a new one, its tag not named yet).
 */
type Marker = 'point' | 'layer' | 'default' | 'anim' | 'box' | string

function marker(m: Marker) {
  const known = ['point', 'layer', 'default', 'anim', 'box'].includes(m)
  return h('span', {
    className: `card-mark card-mark-${known ? m : 'box'}`,
    ...(known ? {} : { style: `--mark: ${m}` }),
    'aria-hidden': 'true',
  })
}

/**
 * A list of the image card (its points, its boxes): a title and its button, and the rows. The
 * button is + unless said otherwise (the layers': where they are made).
 */
function cardList(kind: string, title: string, buttonTitle: string, run: () => void, button?: { icon: string; label: string }) {
  const singular = kind.replace(/e?s$/, '')
  return h('div', { id: `image-card-${kind}`, className: 'card-section card-points' },
    h('div', { className: 'card-points-head' },
      h('span', {}, title),
      h('button', {
        type: 'button',
        className: 'icon',
        title: buttonTitle,
        'aria-label': button?.label ?? `Add ${/^[aeiou]/.test(singular) ? 'an' : 'a'} ${singular}`,
        html: icon(button?.icon ?? 'add'),
        onclick: run,
      })),
    h('div', { id: `image-card-${singular}-list`, className: 'card-point-list' }))
}

/**
 * A row of a list of the image card: one button that chooses what it places (and the tool
 * with it), lit while chosen, then its trash.
 */
function cardRow(r: {
  id: string
  marker: Marker
  name: string
  /** What it is, quiet, at its end: the default layer, an animation's frames. */
  value?: string
  on: boolean
  title: string
  choose: () => void
  rename?: () => void
  deleteTitle?: string
  remove?: () => void
  /** More buttons while chosen, before the trash: an icon, its title, what it does. */
  actions?: { icon: string; title: string; run: () => void }[]
}) {
  return h('div', { className: `card-point${r.on ? ' active' : ''}`, 'data-id': r.id },
    h('button', {
      type: 'button',
      className: 'card-point-name',
      title: r.title,
      onclick: r.choose,
      ...(r.rename ? { ondblclick: r.rename } : {}),
    }, marker(r.marker), h('span', {}, r.name), ...(r.value ? [h('span', { className: 'card-point-value' }, r.value)] : [])),
    ...(r.on ? (r.actions ?? []).map((a) => h('button', { type: 'button', className: 'icon', title: a.title, 'aria-label': a.title, html: icon(a.icon), onclick: a.run })) : []),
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
  readonly list: SpriteList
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
    this.editor.layers = [...project.settings.layers]
    this.editor.defaultLayer = project.settings.defaultLayer
    this.view = new View($<HTMLCanvasElement>('canvas'), this.editor)
    try {
      this.onion = localStorage.getItem(ONION_KEY) === '1'
      const brush = JSON.parse(localStorage.getItem(BRUSH_KEY) ?? 'null') as Record<string, unknown> | null
      for (const t of ['pencil', 'eraser'] as const) {
        const size = brush?.[t]
        if (typeof size === 'number' && (BRUSH_SIZES as readonly number[]).includes(size)) this.editor.brush[t] = size
      }
    } catch {}
    this.saver = new Autosave({
      save: (key) => {
        // Taken now: the editor's frames go on changing while it is written.
        if (key === BOARD_KEY) {
          const board = this.editor.boardFile()
          const groups = this.editor.toFile()
          // Who is in a group is said by the folders: the files go where the board shows them.
          return async () => {
            await this.project.moveToGroups(groups)
            this.editor.filed(groups)
            await this.project.saveBoard(board)
          }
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
    this.palette = new PalettePanel(project, this.editor)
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
      void this.saveSettings()
    }
    // Layers are the game's (game.json) too, made on the Settings page (see settings.ts).
    this.editor.onLayers = ({ layers, defaultLayer }) => {
      this.project.settings = { ...this.project.settings, layers: [...layers], defaultLayer }
      void this.saveSettings()
    }
    project.onChange((path) => {
      const file = project.kindOf(path)
      if (file?.kind === 'item') this.saver.changed(file.name)
      else if (file?.kind === 'board') this.saver.changed(BOARD_KEY)
      else if (file?.kind === 'palette') this.saver.changed(PALETTE_KEY)
      else if (file?.kind === 'settings') this.saver.changed(SETTINGS_KEY)
    })
    this.editor.onReveal = (name) => this.view.reveal(name)
    this.editor.onDraft = (frame) => this.list.newGroup(frame)
    this.editor.onMessage = toast
  }

  /** Writes game.json. Changed on disk meanwhile, the file wins, as everywhere: it is read
   * again (its change heard), and this change is not kept. */
  private async saveSettings() {
    try {
      await this.project.saveSettings(this.project.settings)
    } catch (err) {
      if (err instanceof ChangedOnDisk) toast('game.json changed on disk while you changed it: it is as on disk now. Make your change again.')
      else toast(`game.json could not be saved: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async start() {
    this.buildTopbar()
    this.buildTools()
    this.buildToolOptions()
    this.buildSelectionBar()
    this.buildCard()
    this.bindKeys()
    renderOnChange(this.editor, () => this.render())

    this.palette.render()
    await this.loadBoard()
    await this.keepHalfBlack()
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
    const { placements, groups, background, paletteRows } = board.value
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
    this.editor.placeAll(new Map(), groups)
    const arranged = this.editor.adoptGroups((name) => this.project.groupOf(name))
    if (unplaced.length || stale || arranged) this.saver.edited(BOARD_KEY)
    // Layers the art names that game.json lacks (an older tileset's tiles above the actors)
    // become the game's.
    this.editor.adoptLayers()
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
      this.adoptGroup(name)
      this.list.scheduleThumb(name)
    } else {
      // Where board.json places it (git brings both), or where a new sprite goes.
      const placed = this.editor.unread.get(name)
      this.editor.unread.delete(name)
      const { width: w, height: hh } = sprite.frames[0]
      const spot = placed ?? this.list.freeSpot(w, hh)
      this.editor.addSprite(sprite, spot.x, spot.y)
      if (!placed || this.editor.untangle()) this.saver.edited(BOARD_KEY)
      this.adoptGroup(name, true)
    }
    loaded.hold()
    if (refused && sprite && !(sprite instanceof Error)) toast(`“${shownName(name)}” changed on disk while you edited it: it is as on disk now. Undo (⌘Z) to bring your change back.`)
    if (!shown || sprite === null) this.list.refresh()
    return true
  }

  /** The board follows a file another app moved to a group's folder, out of one, or made there. */
  private adoptGroup(name: string, isNew = false) {
    if (this.editor.adoptGroup(name, this.project.groupOf(name), isNew)) this.saver.edited(BOARD_KEY)
  }

  /** Reads board.json again (see `Saving.reload`): where the sprites are, the board's color. */
  private async reloadBoard(refused: boolean) {
    const loaded = await this.project.loadBoard()
    if (loaded.same) return true
    if (this.editor.dragging || (!refused && this.saver.waiting(BOARD_KEY))) return false
    const { placements, groups, background, paletteRows } = loaded.value
    this.editor.placeAll(placements, groups)
    this.editor.background = background
    this.editor.paletteRows = paletteRows
    loaded.hold()
    if (this.editor.adoptGroups((name) => this.project.groupOf(name))) this.saver.edited(BOARD_KEY)
    if (refused) toast('The board changed on disk while you moved sprites: they are where it says now.')
    this.palette.render()
    this.render()
    return true
  }

  /** Art drawn with the shade ink the editor once had keeps its color in the palette (see `HALF_BLACK`). */
  private async keepHalfBlack() {
    if (this.project.palette.includes(HALF_BLACK) || !this.editor.uses(hexToColor(HALF_BLACK))) return
    try {
      if (!(await this.project.addHalfBlack())) return
    } catch (err) {
      toast(`Palette not saved: ${(err as Error).message}`)
      return
    }
    this.editor.setPalette(this.project.palette, this.project.shadows)
    this.palette.render()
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
    this.editor.loadLayers(loaded.value)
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

  /** Makes a sprite, a tileset or a font active and brings it into view on this page, as the
   * Community page's Show does with what it added (`name` as the board has it). */
  showSprite(name: string) {
    goTo('editor')
    openWhenThere(() => this.editor.sprites.has(name), () => this.list.focusSprite(name))
  }

  /**
   * Opens the game's icon (the sprite ICON_SPRITE, which its apps take, see server/icon.mjs) to
   * draw, made first when the game has none: 32 × 32, the size Windows shows an icon at most
   * often, which the larger ones are a whole number of times (64, 256; Android's 416).
   */
  async drawIcon() {
    goTo('editor')
    if (this.editor.unread.has(ICON_SPRITE)) return toast(`The sprite “${ICON_SPRITE}” could not be read: fix or delete its files first.`)
    if (!this.editor.sprites.has(ICON_SPRITE)) await this.list.create(newSprite(ICON_SPRITE, ICON_SIDE, ICON_SIDE))
    openWhenThere(() => this.editor.sprites.has(ICON_SPRITE), () => this.list.focusSprite(ICON_SPRITE))
  }

  /** The game's icon, its first frame as the board holds it now (saved or not), or null. */
  iconFrame() {
    return this.editor.sprites.get(ICON_SPRITE)?.sprite.frames[0] ?? null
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
    $('grid').addEventListener('click', () => this.toggleGrid())
    $('background').addEventListener('click', () => void this.editBackground())
  }

  /** The editor's own board color, used when the game sets none. */
  private get defaultBackground() {
    return getComputedStyle(document.documentElement).getPropertyValue('--stage-bg').trim() || '#202028'
  }

  private async editBackground() {
    const initial = this.editor.background ?? this.defaultBackground
    const picker = h('input', { type: 'color', value: initial })
    const hex = textField({ value: initial })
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
   * The tool options, floating at the top of the canvas, beside the tools: only what the tool
   * in hand can be set to, so most tools show nothing. Each says what it does by its picture or
   * its word, as a pen or a finger has no hover to show a title:
   * - the pencil and the eraser: their size (each its own), drawn as the pixels it covers,
   *   and symmetry;
   * - the pencil: what it puts down, the color (until another is chosen) or shading;
   * - the rectangle and the ellipse: outline or filled.
   * What is chosen now and then, not looked at, is a dropdown: one button showing the choice,
   * which opens the others under it (the size, what the pencil puts down). What is turned on
   * and off as one draws is a button of its own (symmetry, filled).
   * Onion skin is not a tool's: it is in the animation panel (see `renderOnion`).
   */
  private buildToolOptions() {
    const bar = $('tool-options')
    const ed = this.editor
    const button = (props: Record<string, unknown>, ...text: (string | HTMLElement)[]) => h('button', { type: 'button', 'aria-pressed': 'false', ...props }, ...text)
    const group = (name: string, label: string, ...buttons: HTMLElement[]) =>
      h('div', { className: 'tool-options-group', 'data-group': name, role: 'group', 'aria-label': label }, ...buttons)
    /** A dropdown: its button (drawn by `renderToolOptions`) and its choices, a pick closing it. */
    const dropdown = (name: string, label: string, layout: 'row' | 'column', choices: { value: string; title: string; label: string; html: string; pick: () => void }[]) =>
      group(name, label,
        button({
          className: 'dropdown',
          'data-dropdown': name,
          'aria-haspopup': 'true',
          'aria-expanded': 'false',
          onclick: () => this.openMenu(this.menuOpen === name ? null : name),
        }),
        h('div', { className: `tool-options-menu ${layout}`, 'data-menu': name, role: 'menu', 'aria-label': label, hidden: true },
          ...choices.map((c) => button({
            role: 'menuitemradio',
            'data-value': c.value,
            title: c.title,
            'aria-label': c.label,
            html: c.html,
            onclick: () => {
              c.pick()
              this.openMenu(null)
            },
          }))))
    bar.append(
      dropdown('size', 'Brush size', 'row', BRUSH_SIZES.map((size) => ({
        value: String(size),
        title: `${size} pixel${size > 1 ? 's' : ''} across`,
        label: `${size} pixel${size > 1 ? 's' : ''}`,
        html: brushIcon(size),
        pick: () => ed.setBrushSize(size),
      }))),
      group('symmetry', 'Symmetry', button({
        'data-option': 'symmetry',
        title: 'Symmetry: draws mirrored across the middle, of each tile on a tileset (Y)',
        'aria-label': 'Symmetry',
        html: icon('symmetry'),
        onclick: () => ed.setSymmetry(!ed.symmetry),
      })),
      // What the pencil puts down: the color, or shading, at the pencil's size and mirrored
      // with symmetry. The color until shading is chosen, and again once a color is picked.
      dropdown('shading', 'What the pencil puts down', 'column', SHADINGS.map((c) => ({
        value: c.value ?? '',
        title: c.title,
        label: c.label,
        html: c.value ? c.label : `${SWATCH}${c.label}`,
        pick: () => ed.setShading(c.value),
      }))),
      group('shape', 'Outline or filled',
        button({ 'data-filled': 'false', onclick: () => ed.setFilled(false) }),
        button({ 'data-filled': 'true', onclick: () => ed.setFilled(true) })),
    )
    // A dropdown closes on a press anywhere else (the canvas included: the press still
    // draws), and on Esc, before Esc does anything else.
    document.addEventListener('pointerdown', (e) => {
      const open = this.menuOpen && bar.querySelector(`[data-group="${this.menuOpen}"]`)
      if (open && !open.contains(e.target as Node)) this.openMenu(null)
    }, true)
    window.addEventListener('keydown', (e) => {
      if (!this.menuOpen || e.key !== 'Escape') return
      this.openMenu(null)
      e.preventDefault()
      e.stopImmediatePropagation()
    }, true)
    $('onion').innerHTML = icon('onion')
    $('onion').addEventListener('click', () => this.toggleOnion())
  }

  /** The dropdown of the tool options open, by its group's name: one at a time. */
  private menuOpen: string | null = null

  private openMenu(name: string | null) {
    if (name === this.menuOpen) return
    this.menuOpen = name
    for (const menu of $('tool-options').querySelectorAll<HTMLElement>('[data-menu]')) {
      const open = menu.dataset.menu === name
      menu.hidden = !open
      const b = $('tool-options').querySelector(`[data-dropdown="${menu.dataset.menu}"]`)!
      b.setAttribute('aria-expanded', String(open))
      b.classList.toggle('open', open)
    }
  }

  /**
   * Onion skin, chosen in the animation panel: the frame before shows, faint, under the frame
   * drawn, while the panel is open. It is how the frames are seen while drawing them one after
   * the other, so it goes with the panel: closed, the image is drawn as it is.
   */
  private onion = false

  private toggleOnion() {
    this.onion = !this.onion
    try {
      localStorage.setItem(ONION_KEY, this.onion ? '1' : '')
    } catch {}
    // N with the panel closed: it opens, as onion skin shows only there.
    if (this.onion && !this.frames.opened) this.frames.toggle()
    this.render()
  }

  /** The onion skin button, and whether the board shows it. */
  private renderOnion() {
    const sprite = this.editor.sprite
    const shown = this.frames.showsFrames
    const button = $<HTMLButtonElement>('onion')
    button.hidden = !shown
    // Onion skin needs a frame before: a sprite with one frame has none.
    button.disabled = !sprite || sprite.frames.length < 2
    button.classList.toggle('active', this.onion)
    button.setAttribute('aria-pressed', String(this.onion))
    const on = this.onion && shown
    if (this.view.onion !== on) {
      this.view.onion = on
      this.view.requestRender()
    }
  }

  /** The brush sizes last kept, to keep them again only when they change. */
  private keptBrush = ''

  private renderToolOptions() {
    const ed = this.editor
    const bar = $('tool-options')
    const tool = ed.tool
    const sprite = ed.sprite
    const press = (el: Element, on: boolean) => {
      el.classList.toggle('active', on)
      el.setAttribute('aria-pressed', String(on))
    }
    const show = (name: string, on: boolean) => {
      const g = bar.querySelector<HTMLElement>(`[data-group="${name}"]`)!
      g.hidden = !on
      return g
    }
    /** Shows a dropdown's choice on its button (with its arrow), and marks it in its menu. */
    const choose = (g: HTMLElement, value: string, html: string, label: string) => {
      const b = g.querySelector<HTMLElement>('[data-dropdown]')!
      if (b.dataset.shown !== html) {
        b.dataset.shown = html
        b.innerHTML = html + icon('expand')
      }
      b.title = label
      b.setAttribute('aria-label', label)
      for (const c of g.querySelectorAll<HTMLElement>('[data-value]')) {
        const on = c.dataset.value === value
        c.classList.toggle('active', on)
        c.setAttribute('aria-checked', String(on))
      }
    }
    const brush = ed.brushTool
    const size = show('size', !!sprite && brush !== null)
    const n = ed.brushSize
    choose(size, String(n), brushIcon(n), `Brush size: ${n} pixel${n > 1 ? 's' : ''} across ([ and ])`)
    press(show('symmetry', !!sprite && brush !== null).querySelector('button')!, ed.symmetry)
    const shading = show('shading', !!sprite && tool === 'pencil')
    const now = SHADINGS.find((c) => c.value === ed.shading)!
    // The swatch is the color the pencil puts down: drawn again when it changes.
    const swatch = SWATCH.replace('>', ` style="--c: ${colorToCss(ed.color)}">`)
    choose(shading, now.value ?? '', now.value ? now.label : swatch + now.label, `${now.title} (D)`)
    const colorChoice = shading.querySelector<HTMLElement>('[data-menu] [data-value=""]')!
    if (colorChoice.dataset.shown !== swatch) {
      colorChoice.dataset.shown = swatch
      colorChoice.innerHTML = swatch + 'Color'
    }
    const shape = show('shape', !!sprite && (tool === 'rect' || tool === 'ellipse'))
    if (!shape.hidden) {
      const key = tool === 'rect' ? 'R' : 'C'
      for (const b of shape.querySelectorAll<HTMLElement>('[data-filled]')) {
        const filled = b.dataset.filled === 'true'
        const picture = `${tool}${filled ? 'Fill' : ''}`
        if (b.dataset.icon !== picture) {
          b.dataset.icon = picture
          b.innerHTML = icon(picture)
          b.title = filled ? `Filled (⇧${key})` : `Outline (${key})`
          b.setAttribute('aria-label', filled ? 'Filled' : 'Outline')
        }
        press(b, filled === ed.filled)
      }
    }
    // A dropdown whose group is gone (another tool) closes.
    if (this.menuOpen && bar.querySelector<HTMLElement>(`[data-group="${this.menuOpen}"]`)!.hidden) this.openMenu(null)
    bar.hidden = ![...bar.children].some((g) => !(g as HTMLElement).hidden)

    const kept = JSON.stringify(ed.brush)
    if (kept !== this.keptBrush) {
      this.keptBrush = kept
      try {
        localStorage.setItem(BRUSH_KEY, kept)
      } catch {}
    }
  }

  /**
   * The card of the image being drawn, docked under the palette, as a sheet: its
   * name and size; then its own settings, one a row, its name at the left and what sets it
   * at the right (its frames, its origin, whether it is placed on maps); then what is placed
   * on it, a list each (points, layers, animations, boxes). A font has none.
   */
  private buildCard() {
    const ed = this.editor
    // Each kind of control says what it does: a switch is a yes or no of the image (placed on
    // maps); a toggle button shows something or uses a tool, lit while it does; a field is a
    // number to type.
    const place = h('input', {
      type: 'checkbox',
      className: 'switch',
      'aria-labelledby': 'image-card-place',
      onchange: () => ed.setPlaceable(place.checked),
    })
    // How the sprite is shown, not what it is: the panel of its frames under the canvas. It
    // says how many frames there are, which is what the panel shows.
    const frames = h('button', {
      type: 'button',
      id: 'anim-toggle',
      className: 'card-toggle',
      title: 'Show its frames and their speed, under the canvas (A)',
      'aria-pressed': 'false',
      'aria-labelledby': 'image-card-frames anim-toggle-count',
      onclick: () => this.toggleFrames(),
    }, h('span', { html: icon('frames') }), h('span', { id: 'anim-toggle-count' }))
    // The origin, where it is (shown, not typed: it is set by clicking the sprite), and the
    // Origin tool to click it there.
    const coordinate = (axis: 'x' | 'y') =>
      h('span', { className: 'card-coordinate' },
        h('span', { 'aria-hidden': 'true' }, axis.toUpperCase()),
        h('output', { id: `image-card-origin-${axis}`, 'aria-label': `Origin ${axis.toUpperCase()}` }))
    const pick = h('button', {
      type: 'button',
      id: 'origin-pick',
      className: 'card-toggle icon',
      title: 'Click it on the sprite (O)',
      'aria-label': 'Click the origin on the sprite',
      'aria-pressed': 'false',
      html: icon('origin'),
      onclick: () => ed.setTool(ed.tool === 'origin' ? 'pencil' : 'origin'),
    })
    // One layer, of the game's: a choice among them, as a select. For a sprite placed on maps
    // (an actor's layer is its header's), and an autotile, whose tiles are all on one.
    const layer = h('select', {
      id: 'image-card-layer-select',
      className: 'card-select',
      'aria-labelledby': 'image-card-layer',
      onchange: () => ed.chooseLayer(layer.value),
    })
    const prop = (id: string, label: string, title: string, ...controls: HTMLElement[]) =>
      h('div', { id: `${id}-row`, className: 'card-prop', title },
        h('span', { id, className: 'card-prop-name' }, label),
        h('div', { className: 'card-prop-value' }, ...controls))
    const { card, name, aside } = sheet({ id: 'image-card', 'aria-label': 'Image', hidden: true }, null,
      h('div', { className: 'card-section card-props' },
        prop('image-card-frames', 'Animation', '', frames),
        prop('image-card-origin', 'Origin', 'The pixel it is anchored by in the game: its top left until it is moved', coordinate('x'), coordinate('y'), pick),
        h('label', {
          id: 'image-card-place-row',
          className: 'card-prop',
          title: 'Listed with the actors in the World editor, to place on the maps as it is: a table, a tree',
        }, h('span', { id: 'image-card-place', className: 'card-prop-name' }, 'Place on maps'), place),
        prop('image-card-layer', 'Layer', 'The layer it is drawn on, on the maps (layers are made in Settings)', layer)),
      this.buildPoints(),
      this.buildLayers(),
      this.buildAnimations(),
      this.buildBoxes())
    name.id = 'image-card-name'
    aside.id = 'image-card-size'
    $('side').append(card)
  }

  /** The keys the points, layers and boxes lists were last drawn for: drawn again only when they change. */
  private pointsKey = ''
  private layersKey = ''
  private animationsKey = ''

  /**
   * A tileset's animations, in its card: a torch, water, each its own thing, made of any of its
   * tiles in any order and played at its own speed. A row chooses its animation and the
   * Animation tool with it: a click on a tile adds it as the next frame, and the frames panel
   * shows them (to reorder, repeat, delete) and the speed. + names a new one. The chosen row has
   * its trash; a double click on its name renames it, on every map.
   */
  private buildAnimations() {
    return cardList('animations', 'Animations', 'Add an animation: tiles played in turn (a torch, water)', () => this.nameAnimation(null))
  }

  private renderAnimations() {
    const ed = this.editor
    // Animations are a plain tileset's: an autotile has frames instead.
    const tileset = !!ed.sprite && isTileset(ed.sprite.name) && !ed.sprite.meta.format
    $('image-card-animations').hidden = !tileset
    if (!tileset) return
    const list = $('image-card-animation-list')
    const chosen = ed.tool === 'animation' ? ed.animation : null
    const key = JSON.stringify([ed.active, ed.tileAnimations.map((a) => [a.name, a.frames.length]), chosen])
    if (key === this.animationsKey || isTyping(list)) return
    this.animationsKey = key
    list.replaceChildren(...ed.tileAnimations.map((a) => cardRow({
      id: a.name,
      marker: 'anim',
      name: a.name,
      value: `${a.frames.length} frame${a.frames.length === 1 ? '' : 's'}`,
      on: a.name === chosen,
      title: a.name === chosen ? 'Double-click to rename it, on every map' : `Add frames to ${a.name}: click tiles, in turn`,
      choose: () => {
        ed.chooseAnimation(a.name)
        this.render()
      },
      rename: () => this.nameAnimation(a.name),
      deleteTitle: `Delete ${a.name} (its tiles stay)`,
      remove: () => {
        const why = ed.deleteAnimation(a.name)
        if (why) toast(why)
      },
    })))
  }

  /** A field in the list to name a new animation (`from` null) or rename one. */
  private nameAnimation(from: string | null) {
    nameField({
      list: $('image-card-animation-list'),
      id: from,
      marker: 'anim',
      value: from ?? '',
      placeholder: 'torch, water…',
      label: from === null ? 'New animation' : `Rename ${from}`,
      done: (name) => {
        this.animationsKey = ''
        const why = name ? (from === null ? this.editor.addAnimation(name) : this.editor.renameAnimation(from, name)) : null
        if (why) toast(why)
        this.render()
      },
    })
  }
  private boxesKey = ''

  /**
   * The game's layers (see runtime/layers.ts), in a tileset's card, top first: a row chooses
   * its layer and the Layer tool with it, a click on a tile puts it there. Layers are made,
   * renamed, ordered and deleted on the Settings page, the one place for them: the list's
   * button goes there.
   */
  private buildLayers() {
    return cardList('layers', 'Layers', "Make, rename and order the game's layers, in Settings", () => goTo('settings'), { icon: 'goto', label: "Edit the game's layers, in Settings" })
  }

  private renderLayers() {
    const ed = this.editor
    // An autotile is on one layer, all of its tiles: its card's Layer, not this list.
    const tileset = !!ed.sprite && isTileset(ed.sprite.name) && !ed.sprite.meta.format
    $('image-card-layers').hidden = !tileset
    if (!tileset) return
    const list = $('image-card-layer-list')
    const chosen = ed.tool === 'layer' ? ed.layer : null
    const key = JSON.stringify([ed.active, ed.layers, ed.defaultLayer, chosen])
    if (key === this.layersKey) return
    this.layersKey = key
    list.replaceChildren(...[...ed.layers].reverse().map((name) => {
      const isDefault = name === ed.defaultLayer
      return cardRow({
        id: name,
        marker: isDefault ? 'default' : 'layer',
        name,
        value: isDefault ? 'default' : undefined,
        on: name === chosen,
        title: `Put tiles on ${name}: click a tile, or drag over tiles (U)`,
        choose: () => ed.chooseLayer(name),
      })
    }))
  }

  /** A sprite placed on maps, or an autotile: the one layer it is on, picked from the game's, top first. */
  private renderSpriteLayer() {
    const ed = this.editor
    const sprite = ed.sprite
    const shown = !!sprite && (isTileset(sprite.name) ? !!sprite.meta.format : ed.placeable)
    $('image-card-layer-row').hidden = !shown
    if (!shown) return
    const select = $<HTMLSelectElement>('image-card-layer-select')
    const key = JSON.stringify([ed.layers, ed.defaultLayer])
    if (select.dataset.key !== key) {
      select.dataset.key = key
      select.replaceChildren(...[...ed.layers].reverse().map((name) => h('option', { value: name }, name)))
    }
    if (document.activeElement !== select) select.value = ed.spriteLayer
  }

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
    $('image-card-name').textContent = shownName(sprite.name)
    const { frameWidth: w, frameHeight: hgt } = sprite.meta
    const ts = ed.tileSize
    const format = sprite.meta.format
    $('image-card-size').textContent = format ? `${format === 'dual' ? 'Dual grid' : 'Lines'} · ${w / ts} × ${hgt / ts} tiles` : tileset ? `${w} × ${hgt} · ${w / ts} × ${hgt / ts} tiles` : `${w} × ${hgt}`
    const frames = sprite.meta.frames.length
    // An autotile has frames, played in step; a plain tileset is one image (its animations are its own).
    $('image-card-frames-row').hidden = tileset && !format
    const toggle = $('anim-toggle')
    toggle.classList.toggle('active', this.frames.opened)
    toggle.setAttribute('aria-pressed', String(this.frames.opened))
    $('anim-toggle-count').textContent = `${frames} frame${frames > 1 ? 's' : ''}`
    $('image-card-place-row').hidden = tileset
    card.querySelector<HTMLInputElement>('#image-card-place-row input')!.checked = ed.placeable
    $('image-card-points').hidden = tileset
    if (!tileset) this.renderPoints()
    // A sprite's origin: always one, its top left until it is moved.
    $('image-card-origin-row').hidden = tileset
    const origin = ed.origin
    const picking = ed.tool === 'origin'
    const pick = $('origin-pick')
    pick.classList.toggle('active', picking)
    pick.setAttribute('aria-pressed', String(picking))
    if (origin) for (const axis of ['x', 'y'] as const) $(`image-card-origin-${axis}`).textContent = String(origin[axis])
    this.renderSpriteLayer()
    this.renderLayers()
    this.renderAnimations()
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
    const input = attachInput(this.view.canvas, this.view, this.editor, (x, y) => this.view.groupNamed(x, y))
    const toolKeys: Record<string, ToolId> = { b: 'pencil', e: 'eraser', g: 'fill', i: 'picker', l: 'line', r: 'rect', c: 'ellipse', m: 'select', o: 'origin', v: 'move', u: 'layer' }

    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement
      // Taken by the list, when the keyboard is there (tree.ts).
      if (e.defaultPrevented) return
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
      // R and C: the rectangle and the ellipse, their outline; with ⇧, filled.
      if ((k === 'r' || k === 'c') && toolKeys[k]) {
        ed.setFilled(e.shiftKey)
        ed.setTool(toolKeys[k])
      }
      // D: the pencil shading (darker), or putting the color down again.
      else if (k === 'd' && !e.shiftKey) ed.setShading(ed.tool === 'pencil' && ed.shading ? null : 'darker')
      else if (k === 'h' && e.shiftKey) ed.flip('h')
      else if (k === 'v' && e.shiftKey) ed.flip('v')
      else if (k === 't' && e.shiftKey) ed.rotate()
      else if (!e.shiftKey && toolKeys[k]) {
        // The Layer tool with no layer chosen yet starts on the default one.
        if (toolKeys[k] === 'layer' && ed.layer === null) ed.layer = ed.defaultLayer
        if (ed.toolApplies(toolKeys[k])) ed.setTool(toolKeys[k])
        else toast(ed.whyNot(toolKeys[k]))
      }
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        // The pixels selected; with none, the sprites selected in the list. Not on a key held: it cleared pixels first.
        if (ed.selection || ed.floating || ed.link) ed.deleteSelection()
        else if (!e.repeat && !ed.dragging) void this.list.deletePicked()
      }
      else if (k === 'a' && !e.shiftKey) this.toggleFrames()
      else if (k === 'f' && !e.shiftKey) ed.link ? ed.unlink() : ed.linkCopies()
      else if (e.key === 'Enter' && !ed.selection && !ed.floating && !ed.link) ed.playing ? ed.stop() : ed.play()
      else if (k === ',' || k === '<') e.shiftKey ? ed.moveFrame(-1) : ed.setFrameIndex(ed.frame - 1)
      else if (k === '.' || k === '>') e.shiftKey ? ed.moveFrame(1) : ed.setFrameIndex(ed.frame + 1)
      else if (e.key === 'Escape' || e.key === 'Enter') ed.deselect()
      else if (e.key === '[' || e.key === ']') ed.stepBrushSize(e.key === ']' ? 1 : -1)
      else if (k === 'y' && !e.shiftKey) ed.setSymmetry(!ed.symmetry)
      else if (k === 'n' && !e.shiftKey) this.toggleOnion()
      else if (e.key === '#') this.toggleGrid()
      else if (e.key === '+' || e.key === '=') this.zoomStep(1)
      else if (e.key === '-') this.zoomStep(-1)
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
    $('background-swatch').style.background = ed.background ?? ''

    for (const el of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
      el.classList.toggle('active', el.dataset.tool === ed.tool)
    }
    this.renderCard()
    this.renderToolOptions()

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
    this.renderOnion()
  }

  private renderStatus(s: SaveStatus) {
    showSaveStatus($('save-status'), s)
  }
}
