// The world editor's page (#world): the whole world, every map at its place, and two
// modes, chosen with the switch on top of the tools: Maps (arrange the world) and Tiles
// (stamp tiles, picked in the tilesets: they are drawn on the board, with the pixel
// editor; and place sprites, the scenery with no code). The mode sets both the tools and
// the panel; the page remembers it. The Tiles panel shows one tileset at a time, or the
// sprites: the switch in its head picks which, and the tools work on what it shows.
//
// The Maps panel reads from the top down, like the Tiles one: what can be added (the
// game's actors, to place), what is there (each map, its actors listed under it, an actor
// that draws nothing too), and what is selected (its values). A click on a row selects
// that map or actor whatever the tool: the tool only says what a click on the maps does.

import type { App } from './app'
import type { Session } from './session'
import { renderOnChange } from './model'
import { sameValue, staleNames } from './actors'
import { isPlace } from '../../runtime/values'
import { Autosave, type SaveStatus } from './autosave'
import { Inspector, type Row } from './inspector'
import { confirmDialog, h, openDialog, toast } from './dialog'
import { icon } from './icons'
import { attachInput } from './input'
import { newMap } from './map'
import { createActionsMenu, createEditorSwitch, createMenu, currentPage, goTo, onPage } from './menu'
import type { Project } from './project'
import { TILESET_COLUMNS, isFont, isStill, isTileset, tilesetKey, tilesetName, type TileCell } from './sprite'
import { makeThumb } from './thumbs'
import { nameError, uniqueName } from '../../server/names.mjs'
import { actorThumb, loadActorKinds, type ActorKind, type ActorKinds, type ActorPicture } from './actortypes'
import { MODE_TOOLS, World, modeOf, type Brush, type WorldMode, type WorldTool } from './world'
import { drawTurned } from '../../runtime/screen'
import { markAbove } from './viewport'
import { WorldView } from './worldview'

const MODES: { id: WorldMode; label: string; key: string; icon: string }[] = [
  { id: 'maps', label: 'Maps', key: '1', icon: 'map' },
  { id: 'tiles', label: 'Tiles', key: '2', icon: 'grid' },
]
const TOOLS: Record<WorldTool, { label: string; key: string; icon: string }> = {
  tile: { label: 'Tile', key: 'B', icon: 'pencil' },
  eraser: { label: 'Eraser', key: 'E', icon: 'eraser' },
  picker: { label: 'Eyedropper', key: 'I', icon: 'picker' },
  select: { label: 'Select', key: 'V', icon: 'pointer' },
  place: { label: 'Place', key: 'P', icon: 'add' },
  remove: { label: 'Eraser', key: 'E', icon: 'eraser' },
  move: { label: 'Move map', key: 'M', icon: 'move' },
}
/** The panel switch's choice for the sprites, beside the tilesets: no tileset's name holds a slash. */
const SPRITES = '/'
/** Where the page keeps the mode it was in (for this browser). */
const MODE_KEY = 'lucarne.world.mode'
/** Whether actors snap to half tiles: remembered by this browser, on until turned off. */
const SNAP_KEY = 'lucarne.world.snap'
/** Whether every link shows, not only the selected actors': remembered by this browser. */
const LINKS_KEY = 'lucarne.world.links'

export class WorldPage {
  readonly world = new World()
  private readonly view: WorldView
  private readonly root: HTMLElement
  private readonly status: HTMLElement
  private readonly mapList: HTMLElement
  private readonly pickers: HTMLElement
  private readonly tilesetsPanel: HTMLElement
  private readonly actorsPanel: HTMLElement
  private readonly mapsPanel: HTMLElement
  private readonly actorList: HTMLElement
  private readonly actorSearch: HTMLInputElement
  /** The actors selected on the maps: what they are, and their values. */
  private readonly selectedPanel: HTMLElement
  private readonly selectedTitle: HTMLElement
  private readonly selectedInfo: HTMLElement
  /**
   * The maps opened in the list, their actors listed under them. Maps start folded, showing
   * how many actors they hold: a large game places thousands, one row each was slow to build.
   */
  private readonly opened = new Set<string>()
  /** What the list of maps shows, to build it again only when that changes. */
  private treeKey = ''
  private readonly inspector = new Inspector()
  /** The game's actors, as its code was when last read. */
  private kinds: ActorKinds | null = null
  private byName = new Map<string, ActorKind>()
  /** The names of each actor's place variables: its links (see `World.placeVariables`). */
  private places = new Map<string, string[]>()
  private pictures = new Map<string, ActorPicture | null>()
  /** Chooses the tileset shown in the panel, or the sprites. */
  private readonly tilesetSelect: HTMLSelectElement
  private readonly tilesetsTitle: HTMLElement
  /** What is typed in the sprites' search field: kept while the panel is built again. */
  private spriteQuery = ''
  private readonly tilesetSwitch: HTMLLabelElement
  private readonly tilesetLabel: HTMLSpanElement
  /** The tileset shown in the panel (one at a time, so that it gets the panel's whole
   * width), or SPRITES. */
  private shown: string | null = null
  /** Saves the maps, by name. */
  private readonly autosave: Autosave
  /**
   * The stamp bar, over the maps with the Tile tool: the block of tiles as it will be
   * stamped, and the buttons that mirror and turn it. Buttons, not only keys: on an iPad
   * there is no keyboard, and no pointer hovering the map to show the block before it lands.
   */
  private readonly stampBar: HTMLElement
  private readonly stampPreview: HTMLCanvasElement
  /** What the preview shows: drawn again only when it changes. */
  private previewed: { brush: Brush | null; sheet: HTMLCanvasElement | null } = { brush: null, sheet: null }
  private framed = false

  constructor(
    private readonly project: Project,
    private readonly app: App,
    session: Session,
  ) {
    const canvas = h('canvas', { className: 'world-canvas' })
    this.status = h('span', { className: 'save-status', 'data-status': 'saved' }, 'Saved')
    this.mapList = h('div', { className: 'world-list' })
    this.pickers = h('div', { className: 'world-pickers' })
    this.stampPreview = h('canvas', { className: 'stamp-preview', title: 'The tiles as they will be stamped', hidden: true })
    new ResizeObserver(() => this.fitPickers()).observe(this.pickers)
    this.tilesetSelect = h('select', {
      className: 'world-tileset-select',
      'aria-label': 'Tileset shown',
      onchange: () => {
        this.shown = this.tilesetSelect.value
        this.world.showSprites(this.shown === SPRITES)
        this.renderPickers()
      },
    })
    // A quiet chip in the panel head: the native select lies invisible over it, so a click
    // still opens the system list (and keeps its 16px font, which stops iOS from zooming).
    this.tilesetLabel = h('span', { className: 'chip-select-label' })
    this.tilesetSwitch = h('label', { className: 'chip-select' },
      this.tilesetLabel, h('span', { className: 'chip-select-icon', html: icon('expand') }), this.tilesetSelect)
    this.actorSearch = h('input', {
      type: 'search',
      className: 'world-search',
      placeholder: 'Search',
      'aria-label': 'Search actors',
      autocapitalize: 'off',
      autocomplete: 'off',
      spellcheck: false,
      oninput: () => this.filterActors(),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return
        this.actorSearch.value = ''
        this.filterActors()
        this.actorSearch.blur()
      },
    })
    const tools = h('nav', { className: 'world-tools', 'aria-label': 'Tools' },
      // The mode first: it says what the tools below work on.
      h('div', { className: 'mode-switch', role: 'radiogroup', 'aria-label': 'Mode' },
        ...MODES.map((m) => h('button', {
          type: 'button',
          role: 'radio',
          title: `${m.label} (${m.key})`,
          'aria-label': m.label,
          'data-world-mode': m.id,
          html: icon(m.icon),
          onclick: () => this.setMode(m.id),
        }))),
      ...(Object.keys(TOOLS) as WorldTool[]).map((id) => h('button', {
        className: 'tool',
        title: `${TOOLS[id].label} (${TOOLS[id].key})`,
        'aria-label': TOOLS[id].label,
        'data-world-tool': id,
        html: icon(TOOLS[id].icon),
        onclick: () => this.world.setTool(id),
      })))
    const button = (title: string, name: string, run: () => void, extra: Record<string, unknown> = {}) =>
      h('button', { type: 'button', className: 'icon', title, 'aria-label': title, html: icon(name), onclick: run, ...extra })
    this.root = h('div', { id: 'world-page' },
      h('header', { className: 'page-bar' },
        createMenu(),
        createEditorSwitch(),
        h('span', { className: 'spacer' }),
        this.status,
        ...session.barEnd()),
      h('div', { className: 'world-body' },
        tools,
        h('main', { className: 'world-stage' }, canvas,
          this.stampBar = this.buildStampBar(),
          h('div', { className: 'view-controls', role: 'toolbar', 'aria-label': 'View' },
            button('Show every map (0)', 'fit', () => this.view.fit()),
            this.snapButton = button('Snap actors and sprites to half tiles (off: by the pixel)', 'snap', () => this.toggleSnap(), { 'aria-pressed': 'true' }),
            this.linksButton = button('Show every link (off: the selected actors\' only)', 'links', () => this.toggleLinks(), { 'aria-pressed': 'false' }))),
        h('aside', { className: 'world-side' },
          // One panel per mode: what that mode's tools take from, with the whole height.
          this.tilesetsPanel = h('section', { className: 'world-tilesets' },
            h('div', { className: 'panel-head' }, this.tilesetsTitle = h('h2', {}, 'Tilesets'), this.tilesetSwitch),
            this.pickers),
          this.actorsPanel = h('section', { className: 'world-actors', hidden: true },
            h('div', { className: 'panel-head' }, h('h2', {}, 'Actors')),
            this.actorSearch,
            this.actorList = h('div', { className: 'world-list' })),
          this.mapsPanel = h('section', { className: 'world-maps', hidden: true },
            h('div', { className: 'panel-head' }, h('h2', {}, 'Maps'),
              h('button', { type: 'button', className: 'small icon-btn', title: 'New map', 'aria-label': 'New map', html: icon('add'), onclick: () => void this.newMap() })),
            this.mapList),
          this.selectedPanel = h('section', { className: 'world-selected', hidden: true },
            h('div', { className: 'panel-head' }, this.selectedTitle = h('h2', {})),
            this.selectedInfo = h('p', { className: 'muted actors-info' }),
            this.inspector.root))))
    document.body.append(this.root)

    this.view = new WorldView(canvas, this.world, (name) => this.tilesetBitmap(name), () => this.app.view.boardColor, (actor) => this.pictureOf(actor), (name) => this.spriteBitmap(name))
    this.world.spriteFrame = (name) => {
      const meta = isStill(name) ? null : this.app.editor.sprites.get(name)?.sprite.meta
      if (!meta) return null
      const o = meta.origin ?? { x: 0, y: 0 }
      return { x: -o.x, y: -o.y, w: meta.frameWidth, h: meta.frameHeight }
    }
    this.world.actorBounds = (actor) => {
      const p = this.pictures.get(actor)
      return p ? { x: p.x, y: p.y, w: p.w, h: p.h } : null
    }
    this.world.actorFrame = (actor) => this.pictures.get(actor)?.frame ?? null
    this.world.aboveTiles = (name) => this.aboveTiles(name)
    this.inspector.onSet = (name, value) => this.world.setValue(name, value)
    this.inspector.onPick = (name) => {
      this.world.aim(this.world.aiming === name ? null : name)
      if (this.world.aiming) toast('Click where it leads: on the maps, or on an actor (Esc: cancel)')
    }
    this.inspector.onGo = (place) => {
      const p = this.world.pointOf(place)
      if (p) this.view.centerAt(p)
    }
    this.world.placeVariables = (actor) => this.places.get(actor) ?? []
    this.autosave = new Autosave({
      save: (name) => () => {
        const map = this.world.maps.get(name)
        return map ? this.project.saveMap(map) : Promise.resolve()
      },
      reload: (name, refused) => this.reloadMap(name, refused),
      status: (s) => this.setStatus(s),
    })
    this.world.onEdit = (name) => this.autosave.edited(name)
    this.world.onMessage = toast
    renderOnChange(this.world, () => this.render())
    this.bindKeys(attachInput(canvas, this.view, this.world))
    this.world.snap = readSnap()
    this.world.showLinks = readLinks()
    this.world.setMode(readMode())

    app.mapsUsing = (name) => (isTileset(name) ? this.world.mapsUsing(tilesetName(name)) : isFont(name) ? [] : this.world.mapsPlacing(name))
    app.onRenamed = async (from, to) => {
      if (isFont(from)) return
      const changed = isTileset(from) ? this.world.renameTileset(tilesetName(from), tilesetName(to)) : this.world.renameSprite(from, to)
      for (const name of changed) this.autosave.edited(name)
      await this.flush()
    }
    session.onSave(() => this.flush())
    // Another app changed the game folder (an AI, git): its maps are read again.
    project.onChange((path) => {
      const file = project.kindOf(path)
      if (file?.kind === 'map') this.autosave.changed(file.name)
    })
    // The actors are drawn again when what the code runs with changed (its code, a sprite,
    // a sound…), by this editor or another app: shown at once, or when the page opens.
    project.onCodeChange(() => {
      if (currentPage() === 'world') void this.readActors()
    })
  }

  /** Saves the maps changed, right away. */
  flush() {
    return this.autosave.flush()
  }

  /** Reads a map again (see `Saving.reload`): it may have come, gone, or changed. */
  private async reloadMap(name: string, refused: boolean) {
    const loaded = await this.project.loadMap(name)
    if (this.world.dragging || (!refused && this.autosave.waiting(name))) return false
    if (loaded.same) return true
    const map = loaded.value
    const shown = this.world.maps.has(name)
    // A file that cannot be read keeps the editor's version, which its next save writes.
    if (map instanceof Error) toast(`${map.message} The editor keeps its version.`)
    else if (map === null) {
      if (shown) this.world.removeMap(name)
    } else if (shown) this.world.reloadMap(map)
    else {
      this.world.maps.set(name, map)
      this.world.actorsChanged()
      this.world.emit()
    }
    loaded.hold()
    if (refused && !(map instanceof Error)) toast(`The map “${name}” changed on disk while you edited it: it is as on disk now. Undo (⌘Z) to bring your change back.`)
    this.renderMaps()
    return true
  }

  /** An actor's picture: undefined when the game has no such actor (or its code does not run). */
  private pictureOf(actor: string) {
    // Not read yet: no picture, but not missing either (a red frame would flash).
    if (!this.kinds) return null
    return this.pictures.has(actor) ? this.pictures.get(actor)! : undefined
  }

  private reading = false
  /** The code or sprites changed while they were being read: read once more after. */
  private readAgain = false
  /** The `codeRevision` the actors were read at: they are read again only once it moves. */
  private readAt = -1

  /**
   * Runs the game's code to know its actors and draw them, if what it runs with changed
   * since the last time. It takes a second in a large game (every sprite, map and sound
   * loaded, the code run): opening the page, or coming back to the window, must not.
   */
  private async readActors() {
    if (this.reading) {
      this.readAgain = true
      return
    }
    this.reading = true
    try {
      // The sprites edited on the Pixels page are saved first: saving moves the revision.
      await this.app.saveSprites()
      const revision = this.project.codeRevision
      if (revision === this.readAt) return
      const kinds = await loadActorKinds(this.project)
      // A game is playing: read when the page shows again.
      if (!kinds) return
      this.readAt = revision
      this.kinds = kinds
      this.byName = new Map('kinds' in kinds ? kinds.kinds.map((k) => [k.name, k]) : [])
      this.pictures = new Map([...this.byName].map(([name, k]) => [name, k.picture]))
      this.places = new Map([...this.byName].map(([name, k]) => [name, k.variables.filter((v) => v.kind === 'place').map((v) => v.name)]))
      // The list of maps shows their pictures: built again with them.
      this.treeKey = ''
      this.renderActors()
      this.world.actorsChanged()
      this.world.emit()
    } catch (err) {
      // An error stays the answer until something changes (the sprites could not be saved).
      this.readAt = this.project.codeRevision
      this.kinds = { error: (err as Error).message }
      this.byName = new Map()
      this.places = new Map()
      this.renderActors()
    } finally {
      this.reading = false
      if (this.readAgain) {
        this.readAgain = false
        void this.readActors()
      }
    }
  }

  /** Loads every map of the game, then follows the page. */
  async load() {
    for (const [name, map] of await this.project.loadMaps()) {
      if (map.value instanceof Error) toast(map.value.message)
      else {
        this.world.maps.set(name, map.value)
        this.world.actorsChanged()
        map.hold()
      }
    }
    this.autosave.start()
    this.renderMaps()
    onPage((page) => {
      if (page !== 'world') return
      // Settings and tilesets may have changed on the other pages.
      this.world.tileSize = this.project.settings.tileSize
      this.world.screen = { columns: this.project.settings.columns, rows: this.project.settings.rows }
      this.view.invalidate()
      this.renderPickers()
      this.world.emit()
      void this.readActors()
      if (!this.framed) requestAnimationFrame(() => this.view.fit())
      this.framed = true
    })
  }

  /** Every map's size, in game pixels (the resolution cannot grow beyond the smallest). */
  get mapSizes() {
    return [...this.world.maps.values()].map((m) => ({ name: m.name, width: m.width, height: m.height }))
  }

  /** Each tileset's tiles drawn above the actors, by its list on the board (made again when it changes). */
  private readonly aboves = new WeakMap<TileCell[], Set<number>>()

  /** A tileset's tiles drawn above the actors, as the board says now (see `World.aboveTiles`). */
  private aboveTiles(name: string): ReadonlySet<number> | null {
    const list = this.app.editor.sprites.get(tilesetKey(name))?.sprite.meta.above
    if (!list) return null
    let set = this.aboves.get(list)
    if (!set) this.aboves.set(list, (set = new Set(list.map((c) => c.row * TILESET_COLUMNS + c.column))))
    return set
  }

  private tilesetBitmap(name: string) {
    return this.app.editor.sprites.get(tilesetKey(name))?.sprite.frames[0] ?? null
  }

  /** A sprite's first frame, as drawn on the board now: what a placed sprite shows. */
  private spriteBitmap(name: string) {
    return isStill(name) ? null : (this.app.editor.sprites.get(name)?.sprite.frames[0] ?? null)
  }

  /** The game's sprites (not its tilesets or fonts), by name. */
  private spriteNames() {
    return [...this.app.editor.sprites.keys()].filter((n) => !isStill(n)).sort()
  }

  // --- Saving ---------------------------------------------------------------

  private setStatus(s: SaveStatus) {
    this.status.dataset.status = s
    this.status.textContent = { saved: 'Saved', pending: 'Edited', saving: 'Saving…', error: 'Error' }[s]
  }

  // --- Maps -----------------------------------------------------------------

  private nameError(name: string, current?: string) {
    return nameError(name, 'map', 'town', (n) => this.world.maps.has(n), current)
  }

  private uniqueName(base: string) {
    return uniqueName(base, (n) => this.world.maps.has(n))
  }

  /** A new map, one screen big, in free space near the middle of the view. */
  async newMap() {
    const input = h('input', { type: 'text', value: this.uniqueName('map'), autocapitalize: 'off', autocomplete: 'off', spellcheck: false })
    const { w, h: hh } = this.world.minCells
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Name', input),
      h('p', { className: 'muted' }, `It starts one screen big (${w} × ${hh} tiles). Drag its corners in the Maps mode (1) to make it bigger.`))
    queueMicrotask(() => input.select())
    const res = await openDialog('New map', body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Create', value: 'ok', kind: 'primary' },
    ], () => this.nameError(input.value.trim()))
    if (res !== 'ok') return
    const name = input.value.trim()
    const spot = this.world.freeSpot(w, hh, this.view.center())
    const map = newMap(name, spot.x, spot.y, w, hh)
    try {
      await this.project.saveMap(map)
    } catch (err) {
      return toast(`Could not create: ${(err as Error).message}`)
    }
    this.world.addMap(map)
    this.renderMaps()
    this.view.focus(name)
  }

  private async renameMap(from: string) {
    const input = h('input', { type: 'text', value: from, autocapitalize: 'off', autocomplete: 'off', spellcheck: false })
    queueMicrotask(() => input.select())
    const res = await openDialog('Rename map', h('div', { className: 'fields' }, h('label', {}, 'Name', input)), [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Rename', value: 'ok', kind: 'primary' },
    ], () => this.nameError(input.value.trim(), from))
    if (res === 'ok') await this.renameMapTo(from, input.value.trim())
  }

  /** Renames a map, in the game folder too (an invalid name is said, and nothing changes). */
  private async renameMapTo(from: string, to: string) {
    if (to === from || !this.world.maps.has(from)) return
    const error = this.nameError(to, from)
    if (error) return toast(error)
    await this.flush()
    try {
      await this.project.saveMap({ ...this.world.maps.get(from)!, name: to })
      await this.project.deleteMap(from)
    } catch (err) {
      return toast(`Could not rename: ${(err as Error).message}`)
    }
    // The maps with places leading into it follow it, and are saved.
    for (const name of this.world.renameMap(from, to)) this.autosave.edited(name)
    this.renderMaps()
  }

  /** Copies a map under a new name, beside it (see `World.mapCopy`), and selects the copy. */
  private async duplicateMap(from: string) {
    await this.flush()
    const map = this.world.mapCopy(from, this.uniqueName(`${from}-copy`))
    if (!map) return
    try {
      await this.project.saveMap(map)
    } catch (err) {
      return toast(`Could not duplicate: ${(err as Error).message}`)
    }
    this.world.addMap(map)
    this.renderMaps()
    this.world.selectMap(map.name)
    this.view.reveal(map.name)
  }

  private async deleteMap(name: string) {
    const ok = await confirmDialog('Delete map', `“${name}” (maps/${name}.json) will be deleted from the game folder. Git keeps the history of versions already committed.`, 'Delete', true)
    if (!ok || !this.world.maps.has(name)) return
    this.autosave.drop(name)
    try {
      await this.project.deleteMap(name)
    } catch (err) {
      return toast(`Could not delete: ${(err as Error).message}`)
    }
    this.world.removeMap(name)
    this.renderMaps()
  }

  // --- Interface ------------------------------------------------------------

  private bindKeys(input: { setSpace(down: boolean): void }) {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement
      if (currentPage() !== 'world' || document.body.dataset.playing === 'true' || target.closest('input, select, textarea, dialog')) return
      const k = e.key.toLowerCase()
      if (e.key === ' ') {
        input.setSpace(true)
        e.preventDefault()
        return
      }
      if (e.metaKey || e.ctrlKey) {
        const actors = this.world.mode === 'maps'
        if (actors && k === 'c') this.world.copy()
        else if (actors && k === 'x') {
          this.world.copy()
          this.world.deleteSelection()
        } else if (actors && k === 'v') this.world.paste()
        else if (actors && k === 'd') {
          // A map selected is duplicated as from its menu, else the actors selected.
          if (this.world.selectedMap) void this.duplicateMap(this.world.selectedMap)
          else this.world.duplicate()
        }
        else if (actors && k === 'a') this.world.selectAll()
        else if (k === 'z') e.shiftKey ? this.world.redo() : this.world.undo()
        else if (k === 'y') this.world.redo()
        else if (k === 's') void this.flush()
        else return
        e.preventDefault()
        return
      }
      const w = this.world
      if (e.key.startsWith('Arrow') && w.mode === 'maps' && w.selection.size && !e.altKey && !e.metaKey && !e.ctrlKey) {
        // The step they snap to, or a pixel with snapping off; with Shift, a whole tile.
        const d = e.shiftKey ? w.tileSize : w.snap ? w.actorStep : 1
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0
        w.nudge(dx, dy)
        e.preventDefault()
        return
      }
      if (e.shiftKey && !e.altKey && w.mode === 'tiles' && w.tool === 'tile' && (k === 'h' || k === 'v' || k === 't')) {
        // The pixel editor's keys for the same thing on a selection.
        if (k === 't') w.turnBrush()
        else w.mirrorBrush(k === 'v')
        e.preventDefault()
        return
      }
      if (e.altKey || e.shiftKey) return
      const mode = MODES.find((m) => m.key === e.key)
      const tool = (MODE_TOOLS[w.mode] as WorldTool[]).find((t) => TOOLS[t].key.toLowerCase() === k)
        // A key of another mode's tool (B for the pencil) goes there; V means this mode's,
        // and E, this mode's eraser (the tiles' one from the Maps mode).
        ?? (Object.keys(TOOLS) as WorldTool[]).find((t) => TOOLS[t].key.toLowerCase() === k && k !== 'v')
      if (mode) this.setMode(mode.id)
      else if (tool) this.setTool(tool)
      else if ((e.key === 'Delete' || e.key === 'Backspace') && w.mode === 'maps') {
        // A map selected is deleted as from its menu: asked first, it is a file.
        if (w.selectedMap) void this.deleteMap(w.selectedMap)
        else w.deleteSelection()
      }
      else if (e.key === '0') this.view.fit()
      else if (e.key === 'Escape') {
        if (w.aiming) w.aim(null)
        else if (w.mode === 'maps' && w.tool !== 'select') w.setTool('select')
        else if (w.mode === 'maps' && (w.selection.size || w.selectedMap)) w.deselect()
        else goTo('editor')
      } else return
      e.preventDefault()
    })
    window.addEventListener('keyup', (e) => {
      if (e.key === ' ') input.setSpace(false)
      this.world.shift = e.shiftKey
    })
    // Shift adds to the selection: known at the moment of the click.
    window.addEventListener('keydown', (e) => (this.world.shift = e.shiftKey), true)
    window.addEventListener('pointerdown', (e) => (this.world.shift = e.shiftKey), true)
    window.addEventListener('blur', () => (this.world.shift = false))
  }

  private snapButton!: HTMLButtonElement
  private linksButton!: HTMLButtonElement

  private toggleLinks() {
    this.world.showLinks = !this.world.showLinks
    saveLinks(this.world.showLinks)
    toast(this.world.showLinks ? 'Every link shows' : "Only the selected actors' links show")
    this.world.emit()
  }

  private toggleSnap() {
    this.world.snap = !this.world.snap
    saveSnap(this.world.snap)
    toast(this.world.snap ? 'Actors and sprites snap to half tiles' : 'Actors and sprites go anywhere, by the pixel')
    this.world.emit()
  }

  private render() {
    // Actors and sprites snap: the toggle shows in Maps mode, and in Tiles mode on sprites.
    this.snapButton.hidden = this.world.mode !== 'maps' && !this.world.onSprites
    this.snapButton.classList.toggle('active', this.world.snap)
    this.snapButton.setAttribute('aria-pressed', String(this.world.snap))
    this.linksButton.hidden = this.world.mode !== 'maps'
    this.linksButton.classList.toggle('active', this.world.showLinks)
    this.linksButton.setAttribute('aria-pressed', String(this.world.showLinks))
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-world-tool]')) {
      el.classList.toggle('active', el.dataset.worldTool === this.world.tool)
    }
    const mode = this.world.mode
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-world-tool]')) {
      el.hidden = modeOf(el.dataset.worldTool as WorldTool) !== mode
    }
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-world-mode]')) {
      const on = el.dataset.worldMode === mode
      el.classList.toggle('active', on)
      el.setAttribute('aria-checked', String(on))
    }
    const panels: [HTMLElement, WorldMode][] = [[this.tilesetsPanel, 'tiles'], [this.actorsPanel, 'maps'], [this.mapsPanel, 'maps']]
    for (const [panel, m] of panels) {
      if (panel.hidden !== (m !== mode)) {
        panel.hidden = m !== mode
        if (m === 'tiles' && m === mode) this.fitPickers()
      }
    }
    for (const el of this.actorList.querySelectorAll<HTMLElement>('.sprite-item')) {
      el.classList.toggle('active', mode === 'maps' && this.world.tool === 'place' && el.dataset.name === this.world.placing)
    }
    const counts = this.world.counts()
    for (const el of this.actorList.querySelectorAll<HTMLElement>('[data-count]')) {
      const n = counts.get(el.dataset.count!) ?? 0
      el.textContent = n ? String(n) : ''
      el.hidden = n === 0
    }
    this.renderTree()
    this.renderSelected()
    this.renderStampBar()
    // A sprite or tiles picked from another place (the eyedropper on the map): show it.
    const want = this.world.onSprites ? SPRITES : this.world.brush?.tileset
    if (want && want !== this.shown && (want === SPRITES || this.view.sheet(want))) {
      this.shown = want
      this.renderPickers()
      return
    }
    for (const el of this.pickers.querySelectorAll<HTMLElement>('[data-sprite]')) {
      el.classList.toggle('active', this.world.onSprites && el.dataset.sprite === this.world.sprite)
    }
    this.drawPickerSelections()
  }

  private buildStampBar() {
    const button = (title: string, name: string, run: () => void) =>
      h('button', { type: 'button', title, 'aria-label': title, html: icon(name), 'data-needs': 'brush', onclick: run })
    return h('div', { className: 'selbar world-stampbar', role: 'toolbar', 'aria-label': 'Tiles to stamp', hidden: true },
      this.stampPreview,
      button('Flip horizontally (⇧H)', 'flipH', () => this.world.mirrorBrush(false)),
      button('Flip vertically (⇧V)', 'flipV', () => this.world.mirrorBrush(true)),
      button('Rotate 90° clockwise (⇧T)', 'rotate', () => this.world.turnBrush()))
  }

  /** Shows the stamp bar with the Tile tool, its buttons greyed out until tiles are picked. */
  private renderStampBar() {
    const w = this.world
    this.stampBar.hidden = w.mode !== 'tiles' || w.tool !== 'tile' || w.onSprites
    if (this.stampBar.hidden) return
    for (const el of this.stampBar.querySelectorAll<HTMLButtonElement>('[data-needs]')) el.disabled = !w.brush
    const brush = w.brush
    const sheet = brush ? this.view.sheet(brush.tileset) : null
    if (brush === this.previewed.brush && sheet === this.previewed.sheet) return
    this.previewed = { brush, sheet }
    const canvas = this.stampPreview
    canvas.hidden = !brush || !sheet
    if (!brush || !sheet) return
    // As big as the bar's buttons are high (a wide block, three times as wide), in whole
    // screen pixels per tile pixel.
    const t = w.tileSize
    const { w: cols, h: rows } = w.brushSize
    const dpr = window.devicePixelRatio || 1
    const k = Math.max(1, Math.floor(Math.min(36 / (rows * t), 108 / (cols * t)) * dpr))
    canvas.width = cols * t * k
    canvas.height = rows * t * k
    canvas.style.width = `${canvas.width / dpr}px`
    canvas.style.height = `${canvas.height / dpr}px`
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    for (const [cell, tile] of w.stampAt({ x: 0, y: 0 })) {
      drawTurned(ctx, sheet, tile.col * t, tile.row * t, t, t, cell.x * t * k, cell.y * t * k, t * k, t * k, tile.turn ?? 0)
    }
  }

  private renderMaps() {
    this.treeKey = ''
    this.render()
  }

  /**
   * The list of maps, each with its actors under it when it is opened, in the order the game
   * draws them. Built again only when what it lists changes; the selection is marked on
   * every render.
   */
  private renderTree() {
    const w = this.world
    const names = [...w.maps.keys()].sort()
    // A folded map lists only its count: the key looks at the actors of the opened ones.
    const key = names.map((n) => {
      const actors = w.maps.get(n)!.actors
      return this.opened.has(n) ? `${n}+:${actors.map((t) => t.actor).join(',')}` : `${n}-:${actors.length}`
    }).join('|')
    if (key !== this.treeKey) {
      this.treeKey = key
      this.mapList.replaceChildren()
      for (const name of names) {
        const map = w.maps.get(name)!
        const folded = !this.opened.has(name)
        const menu = createActionsMenu(`Options for ${name}`, [
          { label: 'Rename', run: () => void this.renameMap(name) },
          { label: 'Duplicate', run: () => void this.duplicateMap(name) },
          { label: 'Delete', run: () => void this.deleteMap(name), danger: true },
        ])
        this.mapList.append(
          h('div', { className: 'tree-row tree-map', 'data-map': name },
            h('button', {
              type: 'button',
              className: `tree-fold${folded ? ' folded' : ''}`,
              title: folded ? 'Show its actors' : 'Hide its actors',
              'aria-label': folded ? `Show the actors of ${name}` : `Hide the actors of ${name}`,
              'aria-expanded': String(!folded),
              hidden: !map.actors.length,
              html: icon('expand'),
              onclick: () => {
                if (folded) this.opened.add(name)
                else this.opened.delete(name)
                this.render()
              },
            }),
            h('button', {
              type: 'button',
              className: 'tree-item',
              onclick: () => {
                w.selectMap(name)
                this.view.reveal(name)
              },
            }, h('span', { className: 'tree-label' }, name),
              h('span', { className: 'tree-count muted' }, folded && map.actors.length ? String(map.actors.length) : '')),
            menu.el))
        if (folded) continue
        map.actors.forEach((t, i) => {
          this.mapList.append(
            h('button', {
              type: 'button',
              className: 'tree-row tree-item tree-actor',
              'data-map': name,
              'data-index': String(i),
              onclick: () => {
                const placement = w.maps.get(name)?.actors[i]
                if (!placement) return
                // Shift adds to the selection, as on the maps.
                const base = w.shift ? [...w.selection] : []
                w.select(base.includes(placement) ? base.filter((x) => x !== placement) : [...base, placement])
                w.active = name
                this.view.reveal(name)
              },
            }, actorThumb(this.pictures.get(t.actor) ?? null), h('span', { className: 'tree-label' }, t.actor)))
        })
      }
      if (!w.maps.size) this.mapList.append(h('p', { className: 'muted' }, 'No maps yet: + makes one.'))
    }
    for (const el of this.mapList.querySelectorAll<HTMLElement>('.tree-map')) {
      el.classList.toggle('active', el.dataset.map === w.selectedMap)
    }
    for (const el of this.mapList.querySelectorAll<HTMLElement>('.tree-actor')) {
      const t = w.maps.get(el.dataset.map!)?.actors[Number(el.dataset.index)]
      el.classList.toggle('active', !!t && w.selection.has(t))
    }
  }

  /**
   * The inspector of the actors selected: their variables, as the game will see them, each
   * set here for these actors alone. Several actors are edited together when they are of the
   * same kind; a value they do not share shows as differing.
   */
  private renderSelected() {
    const w = this.world
    const placed = [...w.selection]
    // Only actors: a map has nothing to set here (it is renamed from its menu in the list,
    // resized by its corners), so selecting one shows no panel.
    this.selectedPanel.hidden = w.mode !== 'maps' || !placed.length
    if (this.selectedPanel.hidden) return
    const names = new Set(placed.map((t) => t.actor))
    const name = placed[0].actor
    const kind = this.byName.get(name)
    const count = placed.length > 1 ? `${placed.length} ${names.size > 1 ? 'actors' : `${name}s`}` : name
    this.selectedTitle.textContent = count
    this.selectedTitle.title = `A value set here is for ${placed.length > 1 ? 'these alone' : 'this one alone'}; the others are the code's, in actors/${name}.ts.`
    const info = (text: string) => {
      this.selectedInfo.textContent = text
      this.inspector.show([])
    }
    if (names.size > 1) return info('Of several kinds: select one kind to set values.')
    if (!kind) return info(`The game has no actors/${name}.ts.`)
    if (kind.error) return info(kind.error)
    const variables = kind.variables
    const stale = [...new Set(placed.flatMap((t) => staleNames(t.values, kind.variables)))].sort()
    if (!variables.length && !stale.length) return info('No variables')
    this.selectedInfo.textContent = ''
    this.inspector.aiming = w.aiming
    this.inspector.show(variables.map((variable): Row => {
      const each = placed.map((t) => (variable.name in t.values ? t.values[variable.name] : variable.value))
      return {
        variable,
        value: each[0],
        own: placed.some((t) => variable.name in t.values),
        mixed: each.some((v) => !sameValue(v, each[0])),
        problem: variable.kind === 'place' && isPlace(each[0]) ? w.placeProblem(each[0]) : null,
      }
    }), stale)
  }

  /** Shows the actors whose name holds what is typed in the search field. */
  private filterActors() {
    const q = this.actorSearch.value.trim().toLowerCase()
    for (const row of this.actorList.querySelectorAll<HTMLElement>('[data-row]')) row.hidden = !row.dataset.row!.includes(q)
  }

  private setMode(mode: WorldMode) {
    this.world.setMode(mode)
    saveMode(mode)
  }

  private setTool(tool: WorldTool) {
    this.world.setTool(tool)
    saveMode(this.world.mode)
  }

  /** The game's actors, to pick the one to place. */
  private renderActors() {
    const k = this.kinds
    const note = (...text: (string | Node)[]) => h('p', { className: 'muted' }, ...text)
    this.actorList.replaceChildren()
    if (!k) return
    if ('missing' in k) {
      this.actorList.append(note('The game has no actors yet. Write ', h('code', {}, 'actors/hero.ts'), ', a class that extends Actor as its default export: it appears here.'))
      return
    }
    if ('error' in k) {
      this.actorList.append(note("The game's code does not run, so its actors cannot be shown:"), h('pre', { className: 'world-error' }, k.error))
      return
    }
    if (!k.kinds.length) {
      this.actorList.append(note('Write ', h('code', {}, 'actors/hero.ts'), ', a class that extends Actor as its default export, to place it on the maps.'))
      return
    }
    for (const kind of k.kinds) {
      const thumb = actorThumb(kind.picture)
      this.actorList.append(
        h('div', { className: 'sprite-row', 'data-row': kind.name },
          h('button', {
            className: 'sprite-item',
            'data-name': kind.name,
            title: kind.error ? `${kind.name}: ${kind.error}` : `Place ${kind.name} (P)`,
            onclick: () => this.world.setPlacing(kind.name),
          }, thumb, h('span', { className: 'sprite-label' }, kind.name)),
          // How many are placed: a click selects them all, to find them or move them.
          h('button', {
            type: 'button',
            className: 'actor-count',
            'data-count': kind.name,
            title: `Select every ${kind.name}`,
            onclick: () => this.world.selectAllOf(kind.name),
          })),
      )
    }
    this.filterActors()
    this.render()
  }

  /** The picture of the tileset shown, at the panel's width, to pick tiles from (or the
   *  sprites, to pick the one to place), and the list to switch to another one. */
  private renderPickers() {
    this.pickers.replaceChildren()
    const names = [...this.app.editor.sprites.keys()].filter(isTileset).map(tilesetName).sort()
    this.tilesetSelect.replaceChildren(...names.map((n) => h('option', { value: n }, n)), h('option', { value: SPRITES }, 'Sprites'))
    // The one shown stays shown; otherwise the brush's, otherwise the first (the sprites
    // when there is no tileset).
    const brush = this.world.brush?.tileset
    const name = this.shown === SPRITES || (this.shown && names.includes(this.shown)) ? this.shown : brush && names.includes(brush) ? brush : (names[0] ?? SPRITES)
    this.shown = name
    this.world.showSprites(name === SPRITES)
    this.tilesetSelect.value = name
    this.tilesetLabel.textContent = name === SPRITES ? 'Sprites' : name
    this.tilesetsTitle.textContent = name === SPRITES ? 'Place' : 'Tilesets'
    if (name === SPRITES) return this.renderSpritePicker()
    const sheet = this.view.sheet(name)
    if (!sheet) return
    const t = this.world.tileSize
    const canvas = h('canvas', { className: 'world-picker', 'data-tileset': name })
    let start: { col: number; row: number } | null = null
    const cellOf = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect()
      const cols = Math.floor(sheet.width / t)
      const rows = Math.floor(sheet.height / t)
      return {
        col: Math.max(0, Math.min(cols - 1, Math.floor(((e.clientX - r.left) / r.width) * cols))),
        row: Math.max(0, Math.min(rows - 1, Math.floor(((e.clientY - r.top) / r.height) * rows))),
      }
    }
    const pick = (a: { col: number; row: number }, b: { col: number; row: number }) =>
      this.world.setBrush({ tileset: name, col: Math.min(a.col, b.col), row: Math.min(a.row, b.row), w: Math.abs(a.col - b.col) + 1, h: Math.abs(a.row - b.row) + 1, turn: 0 })
    canvas.addEventListener('pointerdown', (e) => {
      start = cellOf(e)
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {
        // Pointer already released: not important.
      }
      pick(start, start)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (start) pick(start, cellOf(e))
    })
    const end = () => (start = null)
    canvas.addEventListener('pointerup', end)
    canvas.addEventListener('pointercancel', end)
    this.pickers.append(canvas)
    this.fitPickers()
  }

  /** The game's sprites, each with its first frame, to pick the one the pencil places. */
  private renderSpritePicker() {
    const names = this.spriteNames()
    if (!names.length) {
      this.pickers.append(h('p', { className: 'muted' }, 'No sprites yet. Draw one on the board, in the Sprites panel.'))
      return
    }
    const list = h('div', { className: 'world-list' })
    const filter = () => {
      const q = this.spriteQuery.trim().toLowerCase()
      for (const row of list.querySelectorAll<HTMLElement>('[data-row]')) row.hidden = !row.dataset.row!.includes(q)
    }
    const search: HTMLInputElement = h('input', {
      type: 'search',
      className: 'world-search',
      placeholder: 'Search',
      'aria-label': 'Search sprites',
      value: this.spriteQuery,
      autocapitalize: 'off',
      autocomplete: 'off',
      spellcheck: false,
      oninput: () => {
        this.spriteQuery = search.value
        filter()
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return
        search.value = this.spriteQuery = ''
        filter()
        search.blur()
      },
    })
    for (const name of names) {
      const frame = this.spriteBitmap(name)
      list.append(
        h('div', { className: 'sprite-row', 'data-row': name },
          h('button', {
            className: `sprite-item${this.world.onSprites && this.world.sprite === name ? ' active' : ''}`,
            'data-sprite': name,
            title: `Place ${name} (B)`,
            onclick: () => this.world.setSprite(name),
          }, ...(frame ? [makeThumb(frame)] : []), h('span', { className: 'sprite-label' }, name))))
    }
    filter()
    this.pickers.append(search, list)
  }

  /** Sizes the tileset pictures to the panel's whole width, then redraws them. The canvas
   *  is backed by exactly one pixel per screen pixel and drawn without smoothing, so the
   *  pixels stay crisp at any scale: some are one screen pixel wider than others, which
   *  only shows at very small scales, where a whole-number scale would leave a wide gap. */
  private fitPickers() {
    const dpr = window.devicePixelRatio || 1
    const width = Math.floor(this.pickers.clientWidth * dpr)
    if (!width) return // Page hidden: fitted when it shows (the panel is observed).
    for (const canvas of this.pickers.querySelectorAll<HTMLCanvasElement>('canvas.world-picker')) {
      const sheet = this.view.sheet(canvas.dataset.tileset!)
      if (!sheet) continue
      canvas.width = width
      canvas.height = Math.round((sheet.height * width) / sheet.width)
      canvas.style.width = `${canvas.width / dpr}px`
      canvas.style.height = `${canvas.height / dpr}px`
    }
    this.drawPickerSelections()
  }

  /** Redraws the tileset pictures, with their grid and the tiles picked. */
  private drawPickerSelections() {
    const t = this.world.tileSize
    const b = this.world.brush
    for (const canvas of this.pickers.querySelectorAll<HTMLCanvasElement>('canvas.world-picker')) {
      const name = canvas.dataset.tileset!
      const sheet = this.view.sheet(name)
      if (!sheet) continue
      const ctx = canvas.getContext('2d')!
      const k = canvas.width / sheet.width
      const px = (v: number) => Math.round(v * k)
      ctx.imageSmoothingEnabled = false
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(sheet, 0, 0, canvas.width, canvas.height)
      const lw = Math.max(1, Math.round(window.devicePixelRatio || 1))
      ctx.fillStyle = 'rgba(255, 255, 255, 0.15)'
      for (let x = t; x < sheet.width; x += t) ctx.fillRect(px(x), 0, lw, canvas.height)
      for (let y = t; y < sheet.height; y += t) ctx.fillRect(0, px(y), canvas.width, lw)
      // The tiles drawn above the actors are marked: painted, they go over the cell's tile.
      for (const c of this.app.editor.sprites.get(tilesetKey(name))?.sprite.meta.above ?? []) {
        markAbove(ctx, px(c.column * t), px(c.row * t), px((c.column + 1) * t) - px(c.column * t), lw, false)
      }
      if (b && b.tileset === name) {
        for (const [color, inset] of [['#000', 0], ['#fff', lw]] as const) {
          ctx.strokeStyle = color
          ctx.lineWidth = lw
          const x0 = px(b.col * t), y0 = px(b.row * t)
          const x1 = px((b.col + b.w) * t), y1 = px((b.row + b.h) * t)
          ctx.strokeRect(x0 + lw / 2 + inset, y0 + lw / 2 + inset, x1 - x0 - lw - 2 * inset, y1 - y0 - lw - 2 * inset)
        }
      }
    }
  }
}

/** The mode the page was last in (Tiles the first time, or without storage). */
function readMode(): WorldMode {
  try {
    const m = localStorage.getItem(MODE_KEY)
    // The Actors mode is part of Maps now.
    if (m === 'actors') return 'maps'
    if (m && MODES.some((x) => x.id === m)) return m as WorldMode
  } catch {
    // Private window, or storage blocked: the default mode.
  }
  return 'tiles'
}

function saveMode(mode: WorldMode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    // Not remembered, which is fine.
  }
}

function readSnap(): boolean {
  try {
    return localStorage.getItem(SNAP_KEY) !== 'off'
  } catch {
    return true
  }
}

function readLinks(): boolean {
  try {
    return localStorage.getItem(LINKS_KEY) === 'on'
  } catch {
    return false
  }
}

function saveLinks(on: boolean) {
  try {
    if (on) localStorage.setItem(LINKS_KEY, 'on')
    else localStorage.removeItem(LINKS_KEY)
  } catch {
    // Not remembered, which is fine.
  }
}

function saveSnap(on: boolean) {
  try {
    if (on) localStorage.removeItem(SNAP_KEY)
    else localStorage.setItem(SNAP_KEY, 'off')
  } catch {
    // Not remembered, which is fine.
  }
}
