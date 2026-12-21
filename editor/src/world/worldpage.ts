// The world editor's page (#world): the whole world, every map at its place.
//
// - Over the maps, the tools (Select, pencil, eraser, fill, rectangle, eyedropper, Map), always the
//   same; the bar of what the pencil holds, on top; the view's buttons, bottom left; and,
//   while actors or sprites are selected, their card, bottom right: the actors' values, the
//   sprites' turns (duplicate, delete and deselect are keys: ⌘D, Delete, Esc).
// - On the right, the palette: Tiles, Sprites and Actors, what the pencil puts down and the
//   eraser takes away (see world.ts). The Tiles tab is painting: the actors and sprites fade.
//   The Tiles tab shows one tileset at a time, at the panel's width.
// - Under it, the maps, each with its actors folded under it: a click on a row selects that
//   map or actor (an actor that draws nothing, a spawner, is found there), its ⋮ renames,
//   freezes, duplicates or deletes it, + makes a map. A map frozen says so in its row.

import { fullPiece } from '../../../runtime/autotiles'
import type { App } from '../pixels/app'
import type { Session } from '../session'
import { renderOnChange } from '../model'
import { sameValue, staleNames } from '../actors'
import { isPlace } from '../../../runtime/values'
import { Autosave, showSaveStatus, type SaveStatus } from '../autosave'
import { Inspector, type Row } from './inspector'
import { askName, confirmDialog, h, openDialog, textField, toast } from '../dialog'
import { sheet } from '../sheet'
import { icon } from '../icons'
import { dockNew } from '../listnew'
import { attachInput } from '../pixels/input'
import { newMap, repairIds, type Placement, type SpritePlacement } from '../map'
import { mapStack, type SourceMap } from '../code/code'
import { openCode } from '../code/codelinks'
import { createActionsMenu, createEditorSwitch, createMenu, currentPage, goTo, onPage } from '../menu'
import { mapBase, type Project } from '../project'
import { TILESET_COLUMNS, isFont, isStill, isTileset, tilesetKey, tilesetName, type TileLayer } from '../sprite'
import { makeThumb } from '../thumbs'
import { nameError, uniqueName } from '../../../server/names.mjs'
import { actorThumb, loadActorKinds, placedPicture, type ActorKind, type ActorKinds, type ActorPicture } from './actortypes'
import { TABS, World, type Thing, type WorldTab, type WorldTool } from './world'
import { drawTurned } from '../../../runtime/canvas'
import type { Bitmap } from '../bitmap'
import { toImageData } from '../png'
import { markLayer } from '../viewport'
import { WorldView } from './worldview'

const TAB_LABELS: Record<WorldTab, { label: string; key: string }> = {
  tiles: { label: 'Tiles', key: '1' },
  objects: { label: 'Objects', key: '2' },
}
const TOOLS: Record<WorldTool, { label: string; key: string; icon: string }> = {
  select: { label: 'Select', key: 'V', icon: 'pointer' },
  pencil: { label: 'Pencil', key: 'B', icon: 'pencil' },
  eraser: { label: 'Eraser', key: 'E', icon: 'eraser' },
  fill: { label: 'Fill: what the pencil holds, over the cells joined that hold the same on its layer', key: 'G', icon: 'fill' },
  rect: { label: 'Rectangle: what the pencil holds, over the cells dragged across', key: 'R', icon: 'rect' },
  picker: { label: 'Eyedropper', key: 'I', icon: 'picker' },
  map: { label: 'Map: move it, its corners resize it', key: 'M', icon: 'move' },
}
/** Where the page keeps the palette's tab it showed (for this browser). */
const TAB_KEY = 'lucarne.world.tab'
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
  private readonly tilesPanel: HTMLElement
  private readonly objectsPanel: HTMLElement
  private readonly spriteList: HTMLElement
  private readonly actorList: HTMLElement
  private readonly objectSearch: HTMLInputElement
  /** The actors and sprites selected, over the maps at the bottom right. */
  private readonly card: HTMLElement
  private readonly cardTitle: HTMLElement
  private readonly cardInfo: HTMLElement
  /** Opens the selected actors' file on the Code page (Mac only). */
  private readonly codeButton: HTMLButtonElement
  private readonly cardCounts: HTMLElement
  private readonly cardTurns: HTMLElement
  /**
   * The maps opened in the list, their actors listed under them. Maps start folded, showing
   * how many actors they hold: a large game places thousands, one row each was slow to build.
   */
  private readonly opened = new Set<string>()
  /** What the list of maps shows, to build it again only when that changes. */
  private treeKey = ''
  /** The selection the tree last showed, and whether to scroll to it. */
  private selectedKey = ''
  private revealRow = false
  private readonly inspector = new Inspector()
  /** The game's actors, as its code was when last read. */
  private kinds: ActorKinds | null = null
  private byName = new Map<string, ActorKind>()
  /** The names of each actor's places (see `World.placeVariables`). */
  private places = new Map<string, string[]>()
  /** Each actor's links, and the actors each may lead to (see `World.linkVariables`). */
  private linkDecls = new Map<string, { name: string; targets: string[] }[]>()
  private pictures = new Map<string, ActorPicture | null>()
  /** Chooses the tileset shown in the Tiles tab. */
  private readonly tilesetSelect: HTMLSelectElement
  private readonly tilesetSwitch: HTMLLabelElement
  private readonly tilesetLabel: HTMLSpanElement
  /** The tileset shown in the Tiles tab (one at a time, so that it gets the panel's whole width). */
  private shown: string | null = null
  /** The sprites listed in the Sprites tab, to build the list again only when they change. */
  private spritesKey = ''
  /** Saves the maps, by name. */
  private readonly autosave: Autosave
  /**
   * The bar over the maps with the pencil: what it puts down, as it will land, and the
   * buttons that mirror and turn it. Buttons, not only keys: on a touch screen there is no
   * keyboard, and no pointer hovering the map to show the block before it lands.
   */
  private readonly stampBar: HTMLElement
  private readonly stampPreview: HTMLCanvasElement
  private readonly stampActor: HTMLElement
  private readonly stampTurns: HTMLElement
  /** The eraser's bar on the Tiles tab: the layer it takes tiles away from, or all of them. */
  private readonly eraseBar: HTMLElement
  /** What the preview shows: drawn again only when it changes. */
  private previewed: { brush: unknown; sheet: unknown; sprite?: string | null; bitmap?: Bitmap | null; actor?: string | null } = { brush: null, sheet: null }
  private framed = false
  private snapButton!: HTMLButtonElement
  private linksButton!: HTMLButtonElement

  constructor(
    private readonly project: Project,
    private readonly app: App,
    session: Session,
  ) {
    const canvas = h('canvas', { className: 'world-canvas' })
    this.status = h('span', { className: 'save-status', 'data-status': 'saved' }, 'Saved')
    this.mapList = h('div', { className: 'world-list world-tree' })
    this.pickers = h('div', { className: 'world-pickers' })
    this.stampPreview = h('canvas', { className: 'stamp-preview', hidden: true })
    new ResizeObserver(() => this.fitPickers()).observe(this.pickers)
    this.tilesetSelect = h('select', {
      className: 'world-tileset-select',
      'aria-label': 'Tileset shown',
      onchange: () => {
        this.shown = this.tilesetSelect.value
        this.renderPickers()
      },
    })
    // A quiet chip in the panel head: the native select lies invisible over it, so a click
    // still opens the system list (and keeps its 16px font, which stops iOS from zooming).
    this.tilesetLabel = h('span', { className: 'chip-select-label' })
    this.tilesetSwitch = h('label', { className: 'chip-select' },
      this.tilesetLabel, h('span', { className: 'chip-select-icon', html: icon('expand') }), this.tilesetSelect)
    const search = (label: string, filter: () => void) => {
      const input: HTMLInputElement = h('input', {
        type: 'search',
        className: 'world-search',
        placeholder: 'Search',
        'aria-label': label,
        autocapitalize: 'off',
        autocomplete: 'off',
        spellcheck: false,
        oninput: filter,
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'Escape') return
          input.value = ''
          filter()
          input.blur()
        },
      })
      return input
    }
    this.objectSearch = search('Search', () => this.filterObjects())
    const button = (title: string, name: string, run: () => void, extra: Record<string, unknown> = {}) =>
      h('button', { type: 'button', className: 'icon', title, 'aria-label': title, html: icon(name), onclick: run, ...extra })
    // The tools, docked down the left, as on every page.
    const tools = h('nav', { className: 'world-tools', 'aria-label': 'Tools' },
      ...(Object.keys(TOOLS) as WorldTool[]).map((id) => h('button', {
        type: 'button',
        className: 'tool',
        title: `${TOOLS[id].label} (${TOOLS[id].key})`,
        'aria-label': TOOLS[id].label,
        'data-world-tool': id,
        html: icon(TOOLS[id].icon),
        onclick: () => this.world.setTool(id),
      })))
    const turnButton = (title: string, name: string, run: () => void) =>
      h('button', { type: 'button', className: 'icon', title, 'aria-label': title, html: icon(name), onclick: run })
    // A sheet, as the image's card on the Pixels page: the name of what is selected, the code
    // button (<>) before it; what they are, when of several kinds; the sprites' turns; then the
    // actors' values, a row each (the inspector), or why there are none. Duplicate, delete and deselect are keys (⌘D, Delete, Esc) and the ⋮ of the maps
    // list: no buttons for them here.
    this.inspector.root.classList.add('card-section')
    const selection = sheet({ className: 'world-card', 'aria-label': 'Selection', hidden: true }, 'lucarne.world-card-folded',
      this.cardCounts = h('div', { className: 'card-section world-card-counts' }),
      h('div', { className: 'card-section card-props' },
        this.cardTurns = h('div', { className: 'card-prop' },
          h('span', { className: 'card-prop-name' }, 'Turn'),
          h('div', { className: 'card-prop-value' },
            turnButton('Flip horizontally (⇧H)', 'flipH', () => this.world.mirrorSprite(false)),
            turnButton('Flip vertically (⇧V)', 'flipV', () => this.world.mirrorSprite(true)),
            turnButton('Rotate 90° clockwise (⇧T)', 'rotate', () => this.world.turnSprite())))),
      this.cardInfo = h('p', { className: 'card-section card-note muted' }),
      this.inspector.root)
    this.card = selection.card
    this.cardTitle = selection.name
    // Mac only: the actor's file, on the Code page.
    this.codeButton = h('button', { type: 'button', className: 'card-toggle icon', title: 'Open its file on the Code page', 'aria-label': 'Open its file on the Code page', hidden: true, html: icon('code'), onclick: () => this.openActorCode() })
    selection.actions.append(this.codeButton)
    this.stampActor = h('span', { className: 'stamp-actor', hidden: true })
    this.stampTurns = h('span', { className: 'stamp-turns' },
      turnButton('Flip horizontally (⇧H)', 'flipH', () => this.mirror(false)),
      turnButton('Flip vertically (⇧V)', 'flipV', () => this.mirror(true)),
      turnButton('Rotate 90° clockwise (⇧T)', 'rotate', () => this.turn()))
    this.stampBar = h('div', { className: 'selbar world-stampbar', role: 'toolbar', 'aria-label': 'What the pencil puts down', hidden: true },
      this.stampPreview, this.stampActor, this.stampTurns)
    this.eraseBar = h('div', { className: 'selbar world-erasebar', role: 'toolbar', 'aria-label': 'What the eraser takes away', hidden: true })
    const newMap = h('button', { type: 'button', className: 'list-new', html: `${icon('add')}<span>New map</span>`, onclick: () => void this.newMap() })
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
          this.stampBar,
          this.eraseBar,
          this.card,
          h('div', { className: 'view-controls', role: 'toolbar', 'aria-label': 'View' },
            button('Show every map (0)', 'fit', () => this.view.fit()),
            this.snapButton = button('Snap actors and sprites to half tiles (off: by the pixel)', 'snap', () => this.toggleSnap(), { 'aria-pressed': 'true' }),
            this.linksButton = button('Show every link (off: the selected actors\' only)', 'links', () => this.toggleLinks(), { 'aria-pressed': 'false' }))),
        h('aside', { className: 'world-side world-palette', 'aria-label': 'Palette' },
          h('div', { className: 'palette-tabs', role: 'tablist', 'aria-label': 'What the pencil puts down' },
            ...TABS.map((id) => h('button', {
              type: 'button',
              role: 'tab',
              title: `${TAB_LABELS[id].label} (${TAB_LABELS[id].key})`,
              'data-world-tab': id,
              onclick: () => this.setTab(id),
            }, TAB_LABELS[id].label))),
          this.tilesPanel = h('section', { className: 'world-tilesets' },
            h('div', { className: 'panel-head' }, h('h2', {}, 'Tileset'), this.tilesetSwitch),
            this.pickers),
          // The actors, then the sprites placed by themselves (flagged on the board, in their
          // card): one list, one search.
          this.objectsPanel = h('section', { className: 'world-objects', hidden: true },
            this.objectSearch,
            h('div', { className: 'world-list' },
              h('h3', { className: 'world-list-head' }, 'Actors'),
              this.actorList = h('div', { className: 'world-group' }),
              h('h3', { className: 'world-list-head' }, 'Sprites'),
              this.spriteList = h('div', { className: 'world-group' }))),
          // The maps, at the bottom, as the other pages list their sprites, songs and sounds.
          h('section', { className: 'world-maps', 'aria-label': 'Maps' },
            h('div', { className: 'panel-head' }, h('h2', {}, 'Maps')),
            this.mapList,
            newMap))))
    document.body.append(this.root)
    dockNew(newMap, () => this.mapList)

    this.view = new WorldView(canvas, this.world, (name) => this.tilesetBitmap(name), () => this.app.view.boardColor, (actor, placement) => this.pictureOf(actor, placement), (name) => this.spriteBitmap(name))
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
    this.world.tileLayer = (name, col, row) => this.tileLayer(name, col, row)
    this.world.tilesetFormat = (name) => this.app.editor.sprites.get(tilesetKey(name))?.sprite.meta.format ?? null
    this.world.tilesetFrames = (name) => {
      const meta = this.app.editor.sprites.get(tilesetKey(name))?.sprite.meta
      return meta?.format ? meta.frames.length : 1
    }
    this.world.animationOf = (tileset, name) => this.app.editor.sprites.get(tilesetKey(tileset))?.sprite.meta.animations?.find((a) => a.name === name) ?? null
    this.world.actorLayer = (actor) => this.layerPlace(this.byName.get(actor)?.layer ?? undefined)
    this.world.spriteLayer = (name) => this.layerPlace(isStill(name) ? undefined : this.app.editor.sprites.get(name)?.sprite.meta.layer)
    this.takeLayers()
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
    this.world.linkVariables = (actor) => this.linkDecls.get(actor) ?? []
    this.inspector.sprites = () => this.spriteChoices()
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
    this.world.setTab(readTab())

    app.mapsUsing = (name) => (isTileset(name) ? this.world.mapsUsing(tilesetName(name)) : isFont(name) ? [] : this.world.mapsPlacing(name))
    app.onRenamed = async (from, to) => {
      if (isFont(from)) return
      const changed = isTileset(from) ? this.world.renameTileset(tilesetName(from), tilesetName(to)) : this.world.renameSprite(from, to)
      for (const name of changed) this.autosave.edited(name)
      await this.flush()
    }
    app.editor.animationUsers = (tileset, name) => this.world.mapsHolding(tileset, name)
    app.editor.onAnimationRenamed = (tileset, from, to) => {
      for (const name of this.world.renameAnimation(tileset, from, to)) this.autosave.edited(name)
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
    // Actors placed by hand (another app) get their ids now, as when the maps are first read.
    if (map && !(map instanceof Error)) for (const n of repairIds(this.world.maps.values())) this.autosave.edited(n)
    if (refused && !(map instanceof Error)) toast(`The map “${name}” changed on disk while you edited it: it is as on disk now. Undo (⌘Z) to bring your change back.`)
    this.renderMaps()
    return true
  }

  /** The selected actors' file, on the Code page. */
  private openActorCode() {
    const t = [...this.world.selection][0]
    if (t) openCode?.(`actors/${t.actor}.ts`)
  }

  /** Under a picture's error in the card: where it was thrown, a link to the Code page (Mac only). */
  private async linkError(stack: string | undefined) {
    if (!stack || !openCode || this.project.storage.kind !== 'server') return
    try {
      const res = await fetch('/__lucarne/build/map', { cache: 'no-store' })
      if (!res.ok) return
      const [p] = mapStack(stack, (await res.json()) as SourceMap)
      if (!p) return
      this.cardInfo.append(' ', h('a', { className: 'play-error-place', onclick: () => openCode?.(p.file, p.line, p.col) }, `${p.file}:${p.line}:${p.col}`))
    } catch {
      // No map: the message alone.
    }
  }

  /** An actor's file was renamed (the Code page): every map that places it follows, saved. */
  renameActorEverywhere(from: string, to: string) {
    for (const name of this.world.renameActor(from, to)) this.autosave.edited(name)
  }

  /** How many times an actor is placed on the maps. */
  placedCount(actor: string) {
    return this.world.placedCount(actor)
  }

  /** The game's sprites, for the inspector's sprite picker, each with its thumbnail. */
  private spriteChoices() {
    return [...this.app.editor.sprites.keys()]
      .filter((name) => !isTileset(name) && !isFont(name))
      .sort()
      .map((name) => ({
        name,
        thumb: () => {
          const frame = this.spriteBitmap(name)
          return frame ? makeThumb(frame) : h('span', { className: 'thumb' })
        },
      }))
  }

  /**
   * An actor's picture: undefined when the game has no such actor (or its code does not run);
   * for a placed actor that sets values of its own, drawn with them (an Error when its draw()
   * fails with them).
   */
  private pictureOf(actor: string, placement?: Placement): ActorPicture | null | undefined | Error {
    // Not read yet: no picture, but not missing either (a red frame would flash).
    if (!this.kinds) return null
    const kind = this.byName.get(actor)
    if (!kind) return undefined
    if (placement && Object.keys(placement.values).length) return placedPicture(kind, placement.values, placement.id)
    return this.pictures.get(actor) ?? null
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
  async readActors() {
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
      this.places = new Map([...this.byName].map(([name, k]) => [name, k.declarations.filter((v) => v.kind === 'place').map((v) => v.name)]))
      this.linkDecls = new Map([...this.byName].map(([name, k]) => [name, k.declarations.filter((v) => v.kind === 'link').map((v) => ({ name: v.name, targets: k.targets[v.name] ?? [] }))]))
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
      this.linkDecls = new Map()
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
    // Placed actors without an id (a map written by hand) get one, saved: links and saves need it.
    for (const name of repairIds(this.world.maps.values())) this.autosave.edited(name)
    this.renderMaps()
    onPage((page) => {
      if (page !== 'world') return
      // Settings, tilesets and sprites may have changed on the other pages.
      this.world.tileSize = this.project.settings.tileSize
      this.world.screen = { columns: this.project.settings.columns, rows: this.project.settings.rows }
      this.takeLayers()
      this.view.invalidate()
      this.spritesKey = ''
      this.renderPickers()
      this.world.actorsChanged()
      this.world.emit()
      void this.readActors()
      if (!this.framed) requestAnimationFrame(() => this.view.fit())
      this.framed = true
    })
  }

  /** Selects a map and brings it into view on this page, as the Community page's Show does with
   * what it added. */
  async showMap(name: string) {
    // Shown for the first time, the page would show every map instead.
    this.framed = true
    goTo('world')
    // Just written, it may not have been read yet: the page reads the maps another app writes
    // a moment later.
    if (!this.world.maps.has(name)) await this.reloadMap(name, true)
    this.world.selectMap(name)
    this.renderMaps()
    requestAnimationFrame(() => this.view.focus(name))
  }

  /**
   * Every line of text written on the maps and in the actors' headers (`text()`, `lines()`), with
   * the actors that say it: what the Languages page translates. What a placed actor sets
   * replaces its header's, which stays: another one may be spawned with it.
   */
  linesWritten(): Map<string, string[]> {
    const out = new Map<string, string[]>()
    const add = (value: unknown, actor: string) => {
      for (const line of Array.isArray(value) ? value : [value]) {
        if (typeof line !== 'string' || !line.trim()) continue
        const actors = out.get(line)
        if (!actors) out.set(line, [actor])
        else if (!actors.includes(actor)) actors.push(actor)
      }
    }
    const texts = new Map([...this.byName].map(([name, k]) => [name, k.declarations.filter((d) => d.kind === 'text' || d.kind === 'lines')]))
    for (const [name, declared] of texts) for (const d of declared) add(d.value, name)
    for (const map of this.world.maps.values()) {
      for (const t of map.actors) for (const d of texts.get(t.actor) ?? []) add(t.values[d.name], t.actor)
    }
    return out
  }

  /** Every map's size, in game pixels (the resolution cannot grow beyond the smallest). */
  get mapSizes() {
    return [...this.world.maps.values()].map((m) => ({ name: m.name, width: m.width, height: m.height }))
  }

  /** The game's layers, as game.json says now (they are named on the Pixels page). */
  private takeLayers() {
    const { layers, defaultLayer } = this.project.settings
    const w = this.world
    if (w.layers.join() === layers.join() && w.layers[w.defaultLayer] === defaultLayer) return
    const erasing = w.eraseLayer === null ? null : w.layers[w.eraseLayer]
    w.layers = [...layers]
    w.defaultLayer = Math.max(0, layers.indexOf(defaultLayer))
    // The eraser keeps its layer, wherever it moved; one gone leaves it on every layer.
    w.eraseLayer = erasing === null || !layers.includes(erasing) ? null : layers.indexOf(erasing)
    this.erasing = ''
  }

  /** A layer's place from the bottom, by its name: the default one for none (or one the game has not). */
  private layerPlace(name: string | undefined): number {
    const i = name === undefined ? -1 : this.world.layers.indexOf(name)
    return i >= 0 ? i : this.world.defaultLayer
  }

  /** Each tileset's tiles on a layer of their own, by its list on the board (made again when it changes). */
  private readonly tileLayers = new WeakMap<TileLayer[], Map<number, string>>()

  /** The layer of a tileset's tile, as the board says now (see `World.tileLayer`). */
  private tileLayer(name: string, col: number, row: number): number {
    const list = this.app.editor.sprites.get(tilesetKey(name))?.sprite.meta.layers
    if (!list) return this.world.defaultLayer
    let byTile = this.tileLayers.get(list)
    if (!byTile) this.tileLayers.set(list, (byTile = new Map(list.map((c) => [c.row * TILESET_COLUMNS + c.column, c.layer]))))
    return this.layerPlace(byTile.get(row * TILESET_COLUMNS + col))
  }

  /** What the eraser's bar was drawn for: drawn again only when it changes. */
  private erasing = ''

  /** Shows the eraser's bar on the Tiles tab: every layer, top first, after All; the one it
   * takes tiles away from lit. Nothing else chooses a layer: painting puts each tile on its own. */
  private renderEraseBar() {
    const w = this.world
    this.eraseBar.hidden = w.tool !== 'eraser' || w.tab !== 'tiles'
    if (this.eraseBar.hidden) return
    const key = JSON.stringify([w.layers, w.eraseLayer])
    if (key === this.erasing) return
    this.erasing = key
    const choice = (label: string, layer: number | null, title: string) =>
      h('button', { type: 'button', title, 'aria-pressed': String(w.eraseLayer === layer), className: w.eraseLayer === layer ? 'active' : '', onclick: () => w.setEraseLayer(layer) }, label)
    this.eraseBar.replaceChildren(
      choice('All layers', null, 'Erase every layer: the cells become empty'),
      ...w.layers.map((name, i) => ({ name, i })).reverse().map(({ name, i }) => choice(name, i, `Erase the tiles of ${name} only ([ and ] to go down and up)`)),
    )
  }

  /** Moves the eraser's layer one step up or down its bar (All is above the top layer). */
  private stepEraseLayer(up: boolean) {
    const w = this.world
    const top = w.layers.length - 1
    const now = w.eraseLayer ?? top + 1
    const next = Math.max(0, Math.min(top + 1, now + (up ? 1 : -1)))
    w.setEraseLayer(next > top ? null : next)
  }

  /** A tileset's pixels as drawn on the board now: an autotile's frame playing now, on the page's clock. */
  private tilesetBitmap(name: string) {
    const sprite = this.app.editor.sprites.get(tilesetKey(name))?.sprite
    if (!sprite) return null
    const durations = sprite.meta.format ? sprite.meta.frames.map((f) => f.duration) : []
    if (durations.length < 2) return sprite.frames[0] ?? null
    const total = durations.reduce((a, b) => a + b, 0)
    let left = total > 0 ? performance.now() % total : 0
    for (let f = 0; f < durations.length; f++) {
      left -= durations[f]
      if (left < 0) return sprite.frames[f] ?? null
    }
    return sprite.frames[0] ?? null
  }

  /** A sprite's first frame, as drawn on the board now: what a placed sprite shows. */
  private spriteBitmap(name: string) {
    return isStill(name) ? null : (this.app.editor.sprites.get(name)?.sprite.frames[0] ?? null)
  }

  /** The game's sprites (not its tilesets or fonts), by name. */
  /** The sprites placed on maps by themselves: those flagged so (`SpriteMeta.place`). */
  private spriteNames() {
    const sprites = this.app.editor.sprites
    return [...sprites.keys()].filter((n) => !isStill(n) && sprites.get(n)!.sprite.meta.place).sort()
  }

  // --- Saving ---------------------------------------------------------------

  private setStatus(s: SaveStatus) {
    showSaveStatus(this.status, s)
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
    const input = textField({ value: this.uniqueName('map') })
    const { w, h: hh } = this.world.minCells
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Name', input),
      h('p', { className: 'muted' }, `It starts one screen big (${w} × ${hh} tiles). Select it, then drag its corners to make it bigger.`))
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
    this.world.selectMap(name)
    this.renderMaps()
    this.view.focus(name)
  }

  private async renameMap(from: string) {
    const to = await askName('Rename map', from, 'Rename', (n) => this.nameError(n, from))
    if (to) await this.renameMapTo(from, to)
  }

  /** Renames a map, in the game folder too (an invalid name is said, and nothing changes). */
  private async renameMapTo(from: string, to: string) {
    if (to === from || !this.world.maps.has(from)) return
    const error = this.nameError(to, from)
    if (error) return toast(error)
    await this.flush()
    try {
      await this.project.saveMap({ ...this.world.maps.get(from)!, name: to })
      await this.project.copyLicense(mapBase(from), mapBase(to))
      await this.project.deleteMap(from)
    } catch (err) {
      return toast(`Could not rename: ${(err as Error).message}`)
    }
    if (this.opened.delete(from)) this.opened.add(to)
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
      await this.project.copyLicense(mapBase(from), mapBase(map.name))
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

  /** ⌘D or the card's Duplicate: the map selected (as from its menu), or the actors and sprites. */
  private duplicateSelection() {
    if (this.world.selectedMap) void this.duplicateMap(this.world.selectedMap)
    else this.world.duplicate()
  }

  /** The card's Delete, or the Delete key: the map selected (asked first: it is a file, as
   * from its menu), or the actors and sprites. */
  private deleteSelection() {
    if (this.world.selectedMap) void this.deleteMap(this.world.selectedMap)
    else this.world.deleteSelection()
  }

  // --- Interface ------------------------------------------------------------

  private bindKeys(input: { setSpace(down: boolean): void }) {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement
      if (currentPage() !== 'world' || document.body.dataset.playing === 'true' || target.closest('input, select, textarea, dialog')) return
      const k = e.key.toLowerCase()
      const w = this.world
      if (e.key === ' ') {
        input.setSpace(true)
        e.preventDefault()
        return
      }
      if (e.metaKey || e.ctrlKey) {
        if (k === 'c') w.copy()
        else if (k === 'x') {
          w.copy()
          w.deleteSelection()
        } else if (k === 'v') w.paste()
        else if (k === 'd') this.duplicateSelection()
        else if (k === 'a') w.selectAll()
        else if (k === 'z') e.shiftKey ? w.redo() : w.undo()
        else if (k === 'y') w.redo()
        else if (k === 's') void this.flush()
        else return
        e.preventDefault()
        return
      }
      if (e.key.startsWith('Arrow') && w.hasSelection && !e.altKey) {
        // The step they snap to, or a pixel with snapping off; with Shift, a whole tile.
        const d = e.shiftKey ? w.tileSize : w.snap ? w.actorStep : 1
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0
        w.nudge(dx, dy)
        e.preventDefault()
        return
      }
      if (e.shiftKey && !e.altKey && (k === 'h' || k === 'v' || k === 't')) {
        // The pixel editor's keys for the same thing on a selection.
        if (k === 't') this.turn()
        else this.mirror(k === 'v')
        e.preventDefault()
        return
      }
      if (e.altKey || e.shiftKey) return
      const tab = TABS.find((t) => TAB_LABELS[t].key === e.key)
      const tool = (Object.keys(TOOLS) as WorldTool[]).find((t) => TOOLS[t].key.toLowerCase() === k)
      if (tab) this.setTab(tab)
      else if (tool) w.setTool(tool)
      else if (e.key === 'Delete' || e.key === 'Backspace') this.deleteSelection()
      else if ((e.key === '[' || e.key === ']') && w.tool === 'eraser' && w.tab === 'tiles') this.stepEraseLayer(e.key === ']')
      else if (e.key === '0') this.view.fit()
      else if (e.key === 'Escape') {
        if (w.aiming) w.aim(null)
        else if (w.hasSelection || w.selectedMap) w.deselect()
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

  private toggleLinks() {
    this.world.showLinks = !this.world.showLinks
    saveFlag(LINKS_KEY, this.world.showLinks ? 'on' : null)
    toast(this.world.showLinks ? 'Every link shows' : "Only the selected actors' links show")
    this.world.emit()
  }

  private toggleSnap() {
    this.world.snap = !this.world.snap
    saveFlag(SNAP_KEY, this.world.snap ? null : 'off')
    toast(this.world.snap ? 'Actors and sprites snap to half tiles' : 'Actors and sprites go anywhere, by the pixel')
    this.world.emit()
  }

  private setTab(tab: WorldTab) {
    this.world.setTab(tab)
    saveFlag(TAB_KEY, tab)
  }

  private render() {
    const w = this.world
    // Snapping and links are about actors and sprites: not shown while painting.
    this.snapButton.hidden = w.painting
    this.snapButton.classList.toggle('active', w.snap)
    this.snapButton.setAttribute('aria-pressed', String(w.snap))
    this.linksButton.hidden = w.painting
    this.linksButton.classList.toggle('active', w.showLinks)
    this.linksButton.setAttribute('aria-pressed', String(w.showLinks))
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-world-tool]')) {
      el.classList.toggle('active', el.dataset.worldTool === w.tool)
    }
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-world-tab]')) {
      const on = el.dataset.worldTab === w.tab
      el.classList.toggle('active', on)
      el.setAttribute('aria-selected', String(on))
    }
    const panels: [HTMLElement, WorldTab][] = [[this.tilesPanel, 'tiles'], [this.objectsPanel, 'objects']]
    for (const [panel, tab] of panels) {
      if (panel.hidden !== (tab !== w.tab)) {
        panel.hidden = tab !== w.tab
        if (tab === 'tiles' && !panel.hidden) this.fitPickers()
      }
    }
    for (const el of this.actorList.querySelectorAll<HTMLElement>('.sprite-item')) {
      el.classList.toggle('active', el.dataset.name === w.placing)
    }
    for (const el of this.spriteList.querySelectorAll<HTMLElement>('[data-sprite]')) {
      el.classList.toggle('active', el.dataset.sprite === w.sprite)
    }
    const counts = w.counts()
    for (const el of this.actorList.querySelectorAll<HTMLElement>('[data-count]')) {
      const n = counts.get(el.dataset.count!) ?? 0
      el.textContent = n ? String(n) : ''
      el.hidden = n === 0
    }
    this.renderTree()
    this.renderCard()
    this.renderStampBar()
    this.renderEraseBar()
    if (w.tab === 'objects') this.renderSpriteList()
    // Tiles picked from another place (the eyedropper on the map): show their tileset.
    const want = w.brush?.tileset
    if (want && want !== this.shown && this.view.sheet(want)) {
      this.shown = want
      this.renderPickers()
      return
    }
    this.drawPickerSelections()
  }

  /** Turns what the pencil puts down a quarter turn clockwise: the tiles, or the sprite and
   * the sprites selected. */
  private turn() {
    if (this.world.painting) this.world.turnBrush()
    else this.world.turnSprite()
  }

  /** Mirrors what the pencil puts down: the tiles, or the sprite and the sprites selected. */
  private mirror(vertical: boolean) {
    if (this.world.painting) this.world.mirrorBrush(vertical)
    else this.world.mirrorSprite(vertical)
  }

  /** Shows the bar with the pencil: what it puts down, as it will land; on the Tiles tab,
   * its turn buttons, greyed out until tiles are picked. */
  private renderStampBar() {
    const w = this.world
    // Out of the Tiles tab, it has nothing to show until a sprite or an actor is picked.
    this.stampBar.hidden = w.tool !== 'pencil' || (w.tab === 'objects' && !w.sprite && !w.placing)
    if (this.stampBar.hidden) return
    // Only tiles turn here: a sprite put down is selected, and turns from its card.
    this.stampTurns.hidden = w.tab !== 'tiles'
    for (const el of this.stampTurns.querySelectorAll<HTMLButtonElement>('button')) el.disabled = !w.brush
    if (w.tab === 'objects' && w.placing) return this.renderActorPreview()
    this.stampActor.hidden = true
    if (w.tab === 'objects') return this.renderSpritePreview()
    const brush = w.brush
    const sheet = brush ? this.view.sheet(brush.tileset) : null
    const p = this.previewed
    if (brush === p.brush && sheet === p.sheet && p.sprite === undefined && p.actor === undefined) return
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
      // An animation shows its first frame, an autotile its full piece.
      const format = tile.auto ? w.tilesetFormat(tile.tileset) : null
      const at = format ? fullPiece(format) : tile.anim !== undefined ? w.animationOf(tile.tileset, tile.anim)?.frames[0] : { column: tile.col, row: tile.row }
      if (at) drawTurned(ctx, sheet, at.column * t, at.row * t, t, t, cell.x * t * k, cell.y * t * k, t * k, t * k, tile.turn ?? 0)
    }
  }

  /** The bar's picture of the pencil's sprite, turned as it will land. */
  private renderSpritePreview() {
    const w = this.world
    const bmp = w.sprite ? this.spriteBitmap(w.sprite) : null
    const key = bmp && `${w.sprite}:${w.spriteTurn}`
    // Drawn again when the sprite, its pixels or its turn change.
    if (this.previewed.sprite === key && this.previewed.bitmap === bmp) return
    this.previewed = { brush: null, sheet: null, sprite: key, bitmap: bmp }
    const canvas = this.stampPreview
    canvas.hidden = !bmp
    if (!bmp) return
    const quarter = w.spriteTurn & 1
    const [cols, rows] = quarter ? [bmp.height, bmp.width] : [bmp.width, bmp.height]
    const dpr = window.devicePixelRatio || 1
    const k = Math.max(1, Math.floor(Math.min(36 / rows, 108 / cols) * dpr))
    canvas.width = cols * k
    canvas.height = rows * k
    canvas.style.width = `${canvas.width / dpr}px`
    canvas.style.height = `${canvas.height / dpr}px`
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const image = h('canvas', { width: bmp.width, height: bmp.height })
    image.getContext('2d')!.putImageData(toImageData(bmp), 0, 0)
    const iw = bmp.width * k
    const ih = bmp.height * k
    drawTurned(ctx, image, 0, 0, bmp.width, bmp.height, (canvas.width - iw) / 2, (canvas.height - ih) / 2, iw, ih, w.spriteTurn)
  }

  /** The bar's picture of the actor the pencil places, and its name. */
  private renderActorPreview() {
    const name = this.world.placing
    this.stampPreview.hidden = true
    this.stampActor.hidden = !name
    const picture = name ? (this.pictures.get(name) ?? null) : null
    if (this.previewed.actor === name && this.previewed.bitmap === (picture as unknown)) return
    this.previewed = { brush: null, sheet: null, actor: name, bitmap: picture as unknown as Bitmap }
    this.stampActor.replaceChildren(...(name ? [actorThumb(picture), h('span', {}, name)] : []))
  }

  private renderMaps() {
    this.treeKey = ''
    this.render()
  }

  /**
   * The list of maps, each with its actors and sprites under it when it is opened, in the
   * order the game draws them. Built again only when what it lists changes; the selection is
   * marked on every render, and a new selection opens its maps and scrolls to it, wherever
   * it was made.
   */
  private renderTree() {
    const w = this.world
    const names = [...w.maps.keys()].sort()
    const placedIn = (name: string) => {
      const map = w.maps.get(name)!
      return map.actors.length + map.sprites.length
    }
    // A new selection: its maps open (the key below then sees them opened).
    const selected = this.selectedRows()
    if (selected !== this.selectedKey) {
      this.selectedKey = selected
      for (const [name, map] of w.maps) {
        if (map.actors.some((t) => w.selection.has(t)) || map.sprites.some((s) => w.spriteSelection.has(s))) this.opened.add(name)
      }
      this.revealRow = true
    }
    // A folded map lists only its count: the key looks at what the opened ones hold.
    const key = names.map((n) => {
      const map = w.maps.get(n)!
      // A map frozen shows it in its row: it makes another key.
      return (map.frozen ? '*' : '') + (this.opened.has(n)
        ? `${n}+:${map.actors.map((t) => t.actor).join(',')}/${map.sprites.map((s) => s.sprite).join(',')}`
        : `${n}-:${placedIn(n)}`)
    }).join('|')
    if (key !== this.treeKey) {
      this.treeKey = key
      this.mapList.replaceChildren()
      for (const name of names) {
        const map = w.maps.get(name)!
        const folded = !this.opened.has(name)
        const count = placedIn(name)
        this.mapList.append(
          h('div', { className: 'tree-row tree-map', 'data-map': name },
            h('button', {
              type: 'button',
              className: `tree-fold${folded ? ' folded' : ''}`,
              title: folded ? 'Show what is on it' : 'Hide what is on it',
              'aria-label': folded ? `Show what is on ${name}` : `Hide what is on ${name}`,
              'aria-expanded': String(!folded),
              hidden: !count,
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
              map.frozen ? h('span', { className: 'tree-count muted', title: 'Its actors start frozen in the game' }, 'frozen') : '',
              h('span', { className: 'tree-count muted' }, folded && count ? String(count) : '')),
            createActionsMenu(`Options for ${name}`, [
              { label: 'Rename', run: () => void this.renameMap(name) },
              map.frozen
                ? { label: 'Unfreeze its actors', run: () => w.setFrozen(name, false) }
                : { label: 'Freeze its actors', run: () => w.setFrozen(name, true) },
              { label: 'Duplicate', run: () => void this.duplicateMap(name) },
              { label: 'Delete', run: () => void this.deleteMap(name), danger: true },
            ]).el))
        if (folded) continue
        map.actors.forEach((t, i) => this.mapList.append(this.thingRow(name, 'actor', i, t.actor, actorThumb(this.pictures.get(t.actor) ?? null))))
        map.sprites.forEach((s, i) => {
          const frame = this.spriteBitmap(s.sprite)
          this.mapList.append(this.thingRow(name, 'sprite', i, s.sprite, frame ? makeThumb(frame) : h('span', { className: 'thumb' })))
        })
      }
      if (!w.maps.size) this.mapList.append(h('p', { className: 'muted' }, 'No maps yet: + makes one.'))
    }
    for (const el of this.mapList.querySelectorAll<HTMLElement>('.tree-map')) {
      el.classList.toggle('active', el.dataset.map === w.selectedMap)
    }
    for (const el of this.mapList.querySelectorAll<HTMLElement>('.tree-thing')) {
      el.classList.toggle('active', this.rowSelected(el))
    }
    if (this.revealRow) {
      this.revealRow = false
      this.mapList.querySelector('.tree-row.active')?.scrollIntoView({ block: 'nearest' })
    }
  }

  /** What is selected, as the rows that list it: to know when it changes. */
  private selectedRows() {
    const w = this.world
    const rows: string[] = w.selectedMap ? [`map:${w.selectedMap}`] : []
    for (const [name, map] of w.maps) {
      map.actors.forEach((t, i) => w.selection.has(t) && rows.push(`${name}:actor:${i}`))
      map.sprites.forEach((s, i) => w.spriteSelection.has(s) && rows.push(`${name}:sprite:${i}`))
    }
    return rows.join('|')
  }

  /** The actor or sprite a row of the tree lists. */
  private rowThing(el: HTMLElement): Thing | null {
    const map = this.world.maps.get(el.dataset.map!)
    const i = Number(el.dataset.index)
    if (!map) return null
    if (el.dataset.kind === 'actor') return map.actors[i] ? { actor: map.actors[i] } : null
    return map.sprites[i] ? { sprite: map.sprites[i] } : null
  }

  private rowSelected(el: HTMLElement) {
    const t = this.rowThing(el)
    return !!t && (t.actor ? this.world.selection.has(t.actor) : this.world.spriteSelection.has(t.sprite!))
  }

  /** A row for an actor or a sprite under its map: a click selects it (Shift adds or
   * removes it), Select taking over to drag it; its ⋮ duplicates or deletes it. */
  private thingRow(map: string, kind: 'actor' | 'sprite', index: number, label: string, thumb: HTMLElement) {
    const w = this.world
    const row: HTMLElement = h('div', { className: `tree-row tree-thing tree-${kind}`, 'data-map': map, 'data-kind': kind, 'data-index': String(index) })
    const take = (alone: boolean) => {
      const t = this.rowThing(row)
      if (!t) return false
      const actors = alone ? new Set<Placement>() : new Set(w.selection)
      const sprites = alone ? new Set<SpritePlacement>() : new Set(w.spriteSelection)
      if (t.actor) actors.has(t.actor) ? actors.delete(t.actor) : actors.add(t.actor)
      else sprites.has(t.sprite!) ? sprites.delete(t.sprite!) : sprites.add(t.sprite!)
      w.setTool('select')
      w.select(actors, sprites)
      w.active = map
      return true
    }
    row.append(
      h('button', {
        type: 'button',
        className: 'tree-item',
        onclick: () => {
          if (take(!w.shift)) this.view.reveal(map)
        },
      }, thumb, h('span', { className: 'tree-label' }, label)),
      createActionsMenu(`Options for this ${label}`, [
        { label: 'Duplicate', run: () => take(true) && w.duplicate() },
        { label: 'Delete', run: () => take(true) && w.deleteSelection(), danger: true },
      ]).el)
    return row
  }

  /**
   * The card of the actors and sprites selected, over the maps. The actors' variables show
   * as the game will see them, each set here for these actors alone, when they are all of
   * one kind; a value they do not share shows as differing. The sprites selected turn from
   * it. A map selected has none: it has nothing to set (it is renamed from its menu in the
   * list, moved and resized on the canvas).
   */
  private renderCard() {
    const w = this.world
    const actors = [...w.selection]
    const sprites = [...w.spriteSelection]
    this.card.hidden = !actors.length && !sprites.length
    if (this.card.hidden) return
    this.cardTurns.hidden = !sprites.length
    const kinds = new Set(actors.map((t) => t.actor))
    const all = actors.length + sprites.length
    const one = (names: string[]) => (new Set(names).size === 1 ? names[0] : null)
    this.cardTitle.textContent = !sprites.length
      ? (actors.length > 1 ? `${actors.length} ${kinds.size > 1 ? 'actors' : `${actors[0].actor}s`}` : actors[0].actor)
      : !actors.length
        ? (sprites.length > 1 ? `${sprites.length} ${one(sprites.map((s) => s.sprite)) ? `${sprites[0].sprite}s` : 'sprites'}` : sprites[0].sprite)
        : `${all} selected`
    // Several of mixed kinds: what they are, by name.
    this.cardCounts.replaceChildren(...(kinds.size + new Set(sprites.map((s) => s.sprite)).size > 1
      ? countRows([...tally(actors.map((t) => t.actor)), ...tally(sprites.map((s) => s.sprite)).map(([n, c]) => [`${n} (sprite)`, c] as [string, number])])
      : []))
    const info = (text: string) => {
      this.cardInfo.textContent = text
      this.inspector.show([])
    }
    this.codeButton.hidden = !openCode || kinds.size !== 1 || sprites.length > 0
    if (!actors.length) return info('')
    const name = actors[0].actor
    const kind = this.byName.get(name)
    if (kinds.size > 1 || sprites.length) return info('Select actors of one kind to set their values.')
    if (!kind) return info(`The game has no actors/${name}.ts.`)
    // A picture that failed with this actor's own values says so, with where.
    const own = actors.length === 1 && Object.keys(actors[0].values).length ? placedPicture(kind, actors[0].values, actors[0].id) : null
    if (kind.error || own instanceof Error) {
      info(kind.error ?? (own as Error).message)
      return void this.linkError(kind.errorStack ?? (own as Error).stack)
    }
    const declarations = kind.declarations
    const stale = [...new Set(actors.flatMap((t) => staleNames(t.values, kind.declarations)))].sort()
    if (!declarations.length && !stale.length) return info('Nothing declared to set')
    this.cardInfo.textContent = ''
    this.inspector.aiming = w.aiming
    this.inspector.show(declarations.map((variable): Row => {
      const each = actors.map((t) => (variable.name in t.values ? t.values[variable.name] : variable.value))
      const target = variable.kind === 'link' ? w.linkTarget(each[0]) : undefined
      return {
        variable,
        value: each[0],
        target,
        own: actors.some((t) => variable.name in t.values),
        mixed: each.some((v) => !sameValue(v, each[0])),
        problem: variable.kind === 'place' && isPlace(each[0]) ? w.placeProblem(each[0])
          : variable.kind === 'link' && each[0] !== null && !target ? `It links to ${String(each[0])}, an actor deleted since: pick another, or clear it.`
          : variable.kind === 'link' && target && !kind.targets[variable.name]?.includes(target.actor) ? `It links to a ${target.actor}: pick another.`
          : variable.kind === 'sprite' && typeof each[0] === 'string' && !this.spriteBitmap(each[0]) ? `There is no sprite “${each[0]}”: pick another.`
          : null,
      }
    }), stale)
  }

  /** The game's actors, to pick the one the pencil places. */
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
            title: kind.error ? `${kind.name}: ${kind.error}` : `Place ${kind.name} (B)`,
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
    this.filterObjects()
    this.render()
  }

  /** The game's sprites, each with its first frame, to pick the one the pencil places. Built
   * again only when the sprites change. */
  private renderSpriteList() {
    const names = this.spriteNames()
    const key = names.join('|')
    if (key === this.spritesKey) return
    this.spritesKey = key
    this.spriteList.replaceChildren()
    if (!names.length) {
      this.spriteList.append(h('p', { className: 'muted' }, 'A sprite that stands on the maps by itself (a table, a tree) shows here once its card on the Pixels board says Place on maps.'))
      return
    }
    for (const name of names) {
      const frame = this.spriteBitmap(name)
      this.spriteList.append(
        h('div', { className: 'sprite-row', 'data-row': name },
          h('button', {
            className: `sprite-item${this.world.sprite === name ? ' active' : ''}`,
            'data-sprite': name,
            title: `Place ${name} (B)`,
            onclick: () => this.world.setSprite(name),
          }, ...(frame ? [makeThumb(frame)] : []), h('span', { className: 'sprite-label' }, name))))
    }
    this.filterObjects()
  }

  /** Shows the actors and sprites whose name has what the search field holds. */
  private filterObjects() {
    filterRows(this.actorList, this.objectSearch.value)
    filterRows(this.spriteList, this.objectSearch.value)
  }

  /** The picture of the tileset shown, at the panel's width, to pick tiles from, and the list
   * to switch to another one. */
  private renderPickers() {
    this.pickers.replaceChildren()
    const names = [...this.app.editor.sprites.keys()].filter(isTileset).map(tilesetName).sort()
    this.tilesetSelect.replaceChildren(...names.map((n) => h('option', { value: n }, n)))
    if (this.world.tab === 'objects') this.renderSpriteList()
    // The one shown stays shown; otherwise the brush's, otherwise the first.
    const brush = this.world.brush?.tileset
    const name = this.shown && names.includes(this.shown) ? this.shown : brush && names.includes(brush) ? brush : (names[0] ?? null)
    this.shown = name
    this.tilesetSwitch.hidden = !name
    if (!name) {
      this.pickers.append(h('p', { className: 'muted' }, 'No tilesets yet. Make one on the Pixels page, in the Tilesets tab of its list.'))
      return
    }
    this.tilesetSelect.value = name
    this.tilesetLabel.textContent = name
    const sheet = this.view.sheet(name)
    if (!sheet) return
    const t = this.world.tileSize
    // An autotile is taken whole: the map picks its pieces. A Lines piece may also be placed by
    // hand, from the grid under it (it then never changes); a Dual grid piece never is, being
    // half a tile off the cells.
    const format = this.world.tilesetFormat(name)
    if (format) {
      const full = fullPiece(format)
      const view = h('canvas', { width: 32, height: 32, className: 'world-anim-view' })
      const c = view.getContext('2d')!
      c.imageSmoothingEnabled = false
      c.drawImage(sheet, full.column * t, full.row * t, t, t, 0, 0, 32, 32)
      const b = this.world.brush
      this.pickers.append(h('div', { className: 'world-anims' }, h('button', {
        type: 'button',
        className: `world-anim${b?.auto && b.tileset === name ? ' active' : ''}`,
        title: format === 'dual' ? `Paint ${name}: the cells painted are ${name}, its edges drawn by themselves` : `Paint ${name}: each cell joins its neighbours`,
        onclick: () => this.world.setBrush({ tileset: name, col: 0, row: 0, w: 1, h: 1, turn: 0, auto: true }),
      }, view, h('span', {}, `${name} (${format === 'dual' ? 'dual grid' : 'lines'})`))))
      if (format === 'dual') return
    }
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
    this.renderAnimationPicks(name)
    this.fitPickers()
  }

  /** The palette's animations playing (see `renderAnimationPicks`), stopped when they are drawn anew. */
  private animationTimer = 0

  /**
   * A tileset's animations, under its tiles in the palette: each playing, with its name. A
   * click takes it, and the pencil puts it down, one cell; its tiles stay in the grid above,
   * to place one by one.
   */
  private renderAnimationPicks(tileset: string) {
    clearInterval(this.animationTimer)
    const list = this.app.editor.sprites.get(tilesetKey(tileset))?.sprite.meta.animations?.filter((a) => a.frames.length) ?? []
    if (!list.length) return
    const sheet = this.view.sheet(tileset)
    if (!sheet) return
    const t = this.world.tileSize
    const size = 32
    const swatches = list.map((a) => {
      const canvas = h('canvas', { width: size, height: size, className: 'world-anim-view' })
      const button = h('button', {
        type: 'button',
        className: 'world-anim',
        title: `${a.name}: ${a.frames.length} frames at ${a.fps} per second`,
        onclick: () => this.world.setBrush({ tileset, col: 0, row: 0, w: 1, h: 1, turn: 0, anim: a.name }),
      }, canvas, h('span', {}, a.name))
      return { a, canvas, button }
    })
    let last = ''
    const draw = () => {
      if (!this.pickers.isConnected) return
      const b = this.world.brush
      const now = performance.now()
      const key = swatches.map(({ a }) => Math.floor((now * a.fps) / 1000) % a.frames.length).join() + (b?.anim ?? '')
      if (key === last) return
      last = key
      for (const { a, canvas, button } of swatches) {
        const f = a.frames[Math.floor((now * a.fps) / 1000) % a.frames.length]
        const ctx = canvas.getContext('2d')!
        ctx.imageSmoothingEnabled = false
        ctx.clearRect(0, 0, size, size)
        ctx.drawImage(sheet, f.column * t, f.row * t, t, t, 0, 0, size, size)
        button.classList.toggle('active', b?.tileset === tileset && b.anim === a.name)
      }
    }
    draw()
    this.animationTimer = window.setInterval(draw, 1000 / 30)
    this.pickers.append(h('div', { className: 'world-anims', role: 'list', 'aria-label': 'Animations' }, ...swatches.map((s) => s.button)))
  }

  /** Sizes the tileset pictures to the panel's whole width, then redraws them. The canvas
   *  is backed by exactly one pixel per screen pixel and drawn without smoothing, so the
   *  pixels stay crisp at any scale: some are one screen pixel wider than others, which
   *  only shows at very small scales, where a whole-number scale would leave a wide gap. */
  private fitPickers() {
    const dpr = window.devicePixelRatio || 1
    const width = Math.floor(this.pickers.clientWidth * dpr)
    if (!width) return // Page or tab hidden: fitted when it shows (the panel is observed).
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
      // The tiles on a layer of their own are marked with its place from the bottom: painted,
      // they go on it, over or under the other layers' tiles of the cell.
      for (const c of this.app.editor.sprites.get(tilesetKey(name))?.sprite.meta.layers ?? []) {
        const layer = this.world.layers.indexOf(c.layer)
        if (layer < 0 || layer === this.world.defaultLayer) continue
        markLayer(ctx, px(c.column * t), px(c.row * t), px((c.column + 1) * t) - px(c.column * t), lw, layer + 1, false)
      }
      if (b && b.tileset === name && b.anim === undefined && !b.auto) {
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

/** Shows the rows of a list whose name holds what is typed in its search field. */
function filterRows(list: HTMLElement, query: string) {
  const q = query.trim().toLowerCase()
  for (const row of list.querySelectorAll<HTMLElement>('[data-row]')) row.hidden = !row.dataset.row!.includes(q)
}

/** How many times each name comes, in the order they first come. */
function tally(names: string[]): [string, number][] {
  const out = new Map<string, number>()
  for (const n of names) out.set(n, (out.get(n) ?? 0) + 1)
  return [...out]
}

/** One row per name, its count at the right. */
function countRows(list: [string, number][]) {
  return list.map(([name, n]) => h('div', { className: 'world-card-count' }, h('span', {}, name), h('span', { className: 'muted' }, String(n))))
}

/** The palette's tab last shown (Tiles the first time, or without storage). */
function readTab(): WorldTab {
  try {
    const t = localStorage.getItem(TAB_KEY)
    if (t && (TABS as string[]).includes(t)) return t as WorldTab
  } catch {
    // Private window, or storage blocked: the default tab.
  }
  return 'tiles'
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

/** Remembers a choice of this browser (null forgets it: the default). */
function saveFlag(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Not remembered, which is fine.
  }
}
