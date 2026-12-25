// The world editor's page (#world): the whole world, every map at its place.
//
// - At its left edge, its three modes (see world.ts), an icon each, and beside them the panel of
//   the one shown. Maps: the maps (grouplist.ts), in their groups, each with its actors and
//   sprites under it: a click on a row selects that map or actor (an actor that draws nothing, a
//   spawner, is found there), and a map frozen says so. Tiles: one tileset at a time, at the
//   panel's width. Objects: the pictures of the actors, then of the sprites.
// - Over the maps, at their left, the mode's tools, and beside them the bar of what the pencil
//   holds, or of what the eraser takes away, as on the Pixels page; the view's buttons, bottom left.
// - On the right, what is selected on the maps, else the map last worked on: the actors' values, the sprites'
//   turns, a map's size (duplicate, delete and deselect are keys: ⌘D, Delete, Esc).

import { fullPiece } from '../../../runtime/autotiles'
import type { App } from '../pixels/app'
import type { Session } from '../session'
import { renderOnChange } from '../model'
import { sameValue, staleNames } from '../actors'
import { isPlace } from '../../../runtime/values'
import { Autosave, showSaveStatus, type SaveStatus } from '../autosave'
import { Inspector, type MapTexts, type Row } from './inspector'
import { h, toast } from '../dialog'
import { sheet } from '../sheet'
import { icon } from '../icons'
import { GroupList } from '../grouplist'
import { DELETE_KEY, type TreeItem } from '../tree'
import { attachInput } from '../pixels/input'
import { newMap, repairIds, type Placement } from '../map'
import { mapStack, type SourceMap } from '../code/code'
import { actorFolders, onActorFolders, openActor, openCode } from '../code/codelinks'
import { createEditorSwitch, createMenu, currentPage, goTo, onPage } from '../menu'
import { mapBase, type Project } from '../project'
import { TILESET_COLUMNS, isFont, isStill, isTileset, tilesetKey, tilesetName, type TileLayer } from '../sprite'
import { makeThumb } from '../thumbs'
import { actorThumb, loadActorKinds, pictureTexts, placedPicture, type ActorKind, type ActorKinds, type ActorPicture } from './actortypes'
import { sectionsOf, type Section } from './objects'
import { MODES, World, type Thing, type WorldMode, type WorldTool } from './world'
import { drawTurned } from '../../../runtime/canvas'
import type { Bitmap } from '../bitmap'
import { toImageData } from '../png'
import { markLayer } from '../viewport'
import { WorldView } from './worldview'

const MODE_LABELS: Record<WorldMode, { label: string; key: string; icon: string }> = {
  maps: { label: 'Maps', key: '1', icon: 'map' },
  tiles: { label: 'Tiles', key: '2', icon: 'grid' },
  objects: { label: 'Objects', key: '3', icon: 'cube' },
}
const TOOLS: Record<WorldTool, { label: string; key: string; icon: string }> = {
  select: { label: 'Select', key: 'V', icon: 'pointer' },
  pencil: { label: 'Pencil', key: 'B', icon: 'pencil' },
  eraser: { label: 'Eraser', key: 'E', icon: 'eraser' },
  fill: { label: 'Fill: what the pencil holds, over the cells joined that hold the same on its layer', key: 'G', icon: 'fill' },
  rect: { label: 'Rectangle: what the pencil holds, over the cells dragged across', key: 'R', icon: 'rect' },
  picker: { label: 'Eyedropper', key: 'I', icon: 'picker' },
}
const MODE_IDS = Object.keys(MODES) as WorldMode[]
const TOOL_IDS = Object.keys(TOOLS) as WorldTool[]
/** Where the page keeps the mode it was left in (for this browser). */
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
  private readonly mapList: GroupList
  private readonly pickers: HTMLElement
  /** Each mode's panel: only the one shown is not hidden. */
  private readonly panels: Record<WorldMode, HTMLElement>
  private readonly tools: HTMLElement
  private readonly spriteList: HTMLElement
  private readonly actorList: HTMLElement
  private readonly objectSearch: HTMLInputElement
  /** What holds the actors and the sprites, and scrolls. */
  private readonly objects: HTMLElement
  /** Over them, one line: the folder they are of, as they scroll. It opens the list of them all, to go to one. */
  private readonly folderLabel: HTMLElement
  private readonly folderSelect: HTMLSelectElement
  /** The sections shown, in the order of that list. */
  private sections: HTMLElement[] = []
  /** The folder last gone to, and where that scrolled: near the end, it cannot reach the top. */
  private jumped: { section: HTMLElement; top: number } | null = null
  /** The object the pencil holds, as last shown. */
  private heldObject: string | null = null
  /** What is selected on the maps, on the right. */
  private readonly card: HTMLElement
  private readonly cardTitle: HTMLElement
  private readonly cardInfo: HTMLElement
  /** Beside the name of the map shown while nothing is selected, its size. */
  private readonly cardSize: HTMLElement
  /** Brings the view to what is selected. */
  private readonly cardFocus: HTMLButtonElement
  /** The selected actors' script: a click opens it on the Code page (with the local server only). */
  private readonly cardScript: HTMLElement
  private readonly scriptName: HTMLElement
  private readonly cardCounts: HTMLElement
  private readonly cardTurns: HTMLElement
  /** What the list of maps shows, to build it again only when that changes. */
  private treeKey: string | null = null
  /** Counts the times the actors were drawn: their rows are made again. */
  private drawn = 0
  private readonly inspector = new Inspector()
  /** The game's actors, as its code was when last read. */
  private kinds: ActorKinds | null = null
  private byName = new Map<string, ActorKind>()
  /** The names of each actor's places (see `World.placeVariables`). */
  private places = new Map<string, string[]>()
  /** Each actor's links, and the actors each may lead to (see `World.linkVariables`). */
  private linkDecls = new Map<string, { name: string; targets: string[] }[]>()
  private pictures = new Map<string, ActorPicture | null>()
  /** Chooses the tileset shown in the Tiles panel. */
  private readonly tilesetSelect: HTMLSelectElement
  private readonly tilesetSwitch: HTMLLabelElement
  private readonly tilesetLabel: HTMLSpanElement
  /** The tileset shown in the Tiles panel (one at a time, so that it gets the panel's whole width). */
  private shown: string | null = null
  /** The sprites listed in the Objects panel, to build the list again only when they change. */
  private spritesKey: string | null = null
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
  /** The eraser's bar in the Tiles mode: the layer it takes tiles away from, or all of them. */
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
    this.mapList = new GroupList(h('aside', { className: 'side-list', 'aria-label': 'Maps' }), project, {
      title: 'Maps',
      kind: 'map',
      example: 'town',
      empty: 'No maps yet.',
      base: mapBase,
      names: () => this.world.maps.keys(),
      item: (name) => this.mapItem(name),
      open: (name) => {
        this.world.selectMap(name)
        this.view.focus(name)
      },
      make: (name) => this.newMap(name),
      rename: (from, to) => this.renameMap(from, to),
      duplicate: (from, to) => this.duplicateMap(from, to),
      remove: (name) => this.deleteMap(name),
      flush: () => this.flush(),
      actions: (name) => {
        const frozen = !!this.world.maps.get(name)?.frozen
        return [{ label: frozen ? 'Unfreeze its actors' : 'Freeze its actors', run: () => this.world.setFrozen(name, !frozen) }]
      },
      inner: {
        select: (keys, show) => this.selectThings(keys, show),
        menu: (keys) => [
          { label: 'Duplicate', run: () => this.selectThings(keys) && this.world.duplicate() },
          { label: keys.length > 1 ? `Delete ${keys.length} items` : 'Delete', key: DELETE_KEY, danger: true, run: () => this.selectThings(keys) && this.world.deleteSelection() },
        ],
        remove: (keys) => this.selectThings(keys) && this.world.deleteSelection(),
      },
    })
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
    this.objectSearch = search('Search', () => {
      this.filterObjects()
      // What is found is read from its start.
      this.objects.scrollTop = 0
    })
    const button = (title: string, name: string, run: () => void, extra: Record<string, unknown> = {}) =>
      h('button', { type: 'button', className: 'icon', title, 'aria-label': title, html: icon(name), onclick: run, ...extra })
    // The mode's tools, on the maps at their left, as on the Pixels page.
    this.tools = h('nav', { className: 'world-tools', 'aria-label': 'Tools' },
      ...TOOL_IDS.map((id) => h('button', {
        type: 'button',
        className: 'tool',
        title: `${TOOLS[id].label} (${TOOLS[id].key})`,
        'aria-label': TOOLS[id].label,
        'data-world-tool': id,
        html: icon(TOOLS[id].icon),
        onclick: () => this.world.setTool(id),
      })))
    const iconButton = (title: string, name: string, run: () => void) =>
      h('button', { type: 'button', className: 'icon', title, 'aria-label': title, html: icon(name), onclick: run })
    // A sheet docked on the right: the map and the name of what is selected on it, on one line, as
    // the objects' folders are, with the button that goes to it; what they are,
    // when of several kinds; the sprites' turns; then the actors' script and their values, a row
    // each (the inspector), or why there are none. Duplicate, delete and deselect are keys (⌘D,
    // Delete, Esc) and the ⋮ of the maps list: no buttons for them here.
    this.inspector.root.classList.add('card-section')
    const selection = sheet({ className: 'world-card', 'aria-label': 'Selection' }, null,
      this.cardCounts = h('div', { className: 'card-section world-card-counts' }),
      h('div', { className: 'card-section card-props' },
        this.cardTurns = h('div', { className: 'card-prop' },
          h('span', { className: 'card-prop-name' }, 'Turn'),
          h('div', { className: 'card-prop-value' },
            iconButton('Flip horizontally (⇧H)', 'flipH', () => this.world.mirrorSprite(false)),
            iconButton('Flip vertically (⇧V)', 'flipV', () => this.world.mirrorSprite(true)),
            iconButton('Rotate 90° clockwise (⇧T)', 'rotate', () => this.world.turnSprite()))),
        // As the values under it, but only read: which script it is is not chosen here.
        this.cardScript = h('div', { className: 'card-prop', hidden: true },
          h('span', { className: 'card-prop-name' }, 'Script'),
          h('button', { type: 'button', className: 'script-field', title: 'Open it on the Code page', onclick: () => this.openActorCode() },
            this.scriptName = h('span', { className: 'script-name' }),
            h('span', { className: 'script-go', html: icon('goto') })))),
      this.cardInfo = h('p', { className: 'card-section card-note muted' }),
      this.inspector.root)
    this.card = selection.card
    this.cardTitle = selection.name
    this.cardSize = selection.aside
    this.cardFocus = iconButton('Go to it on the maps', 'focus', () => {
      const r = this.world.selectionRect()
      if (r) this.view.focusRect(r)
    })
    this.card.querySelector('.sheet-head')!.append(this.cardFocus)
    this.stampActor = h('span', { className: 'stamp-actor', hidden: true })
    this.stampTurns = h('span', { className: 'tool-options-group stamp-turns' },
      iconButton('Flip horizontally (⇧H)', 'flipH', () => this.mirror(false)),
      iconButton('Flip vertically (⇧V)', 'flipV', () => this.mirror(true)),
      iconButton('Rotate 90° clockwise (⇧T)', 'rotate', () => this.turn()))
    this.stampBar = h('div', { className: 'tool-options', role: 'toolbar', 'aria-label': 'What the pencil puts down', hidden: true },
      this.stampPreview, this.stampActor, this.stampTurns)
    this.eraseBar = h('div', { className: 'tool-options world-erasebar', role: 'toolbar', 'aria-label': 'What the eraser takes away', hidden: true })
    this.panels = {
      maps: this.mapList.root,
      tiles: h('section', { className: 'world-tilesets' },
        h('div', { className: 'panel-head' }, h('h2', {}, 'Tileset'), this.tilesetSwitch),
        this.pickers),
      // The actors, then the sprites placed by themselves (flagged on the board, in their
      // card): one scroll and one search, as an emoji picker: a title per folder, and over them
      // the one of the pictures on top, which opens the list of the folders to go to one.
      objects: h('section', { className: 'world-objects' },
        this.objectSearch,
        h('label', { className: 'chip-select object-folder' },
          this.folderLabel = h('span', { className: 'chip-select-label' }),
          h('span', { className: 'chip-select-icon', html: icon('expand') }),
          this.folderSelect = h('select', {
            'aria-label': 'Folder shown',
            onchange: () => {
              this.goToSection(this.sections[+this.folderSelect.value])
              // The keyboard goes back to the tools.
              this.folderSelect.blur()
            },
          })),
        this.objects = h('div', { className: 'object-list', onscroll: () => this.nameSection() },
          this.actorList = h('div', {}),
          this.spriteList = h('div', {}))),
    }
    this.root = h('div', { id: 'world-page' },
      h('header', { className: 'page-bar' },
        createMenu(),
        createEditorSwitch(),
        h('span', { className: 'spacer' }),
        this.status,
        ...session.barEnd()),
      h('div', { className: 'world-body' },
        h('nav', { className: 'mode-rail', role: 'tablist', 'aria-label': 'What to work on', 'aria-orientation': 'vertical' },
          ...MODE_IDS.map((id) => h('button', {
            type: 'button',
            role: 'tab',
            title: `${MODE_LABELS[id].label} (${MODE_LABELS[id].key})`,
            'data-world-mode': id,
            onclick: () => this.setMode(id),
          }, h('span', { className: 'mode-icon', html: icon(MODE_LABELS[id].icon) }), MODE_LABELS[id].label))),
        h('aside', { className: 'mode-panel', 'aria-label': 'Panel' }, ...MODE_IDS.map((id) => this.panels[id])),
        h('main', { className: 'world-stage' }, canvas,
          this.tools,
          this.stampBar,
          this.eraseBar,
          h('div', { className: 'view-controls', role: 'toolbar', 'aria-label': 'View' },
            button('Show every map (0)', 'fit', () => this.view.fit()),
            this.snapButton = button('Snap actors and sprites to half tiles (off: by the pixel)', 'snap', () => this.toggleSnap(), { 'aria-pressed': 'true' }),
            this.linksButton = button('Show every link (off: the selected actors\' only)', 'links', () => this.toggleLinks(), { 'aria-pressed': 'false' }))),
        h('aside', { className: 'world-side', 'aria-label': 'Selection' }, this.card)))
    document.body.append(this.root)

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
    this.world.textVariables = (actor) => (this.byName.get(actor)?.declarations ?? []).filter((d) => d.kind === 'text').map((d) => d.name)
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
    onActorFolders(() => this.renderActors())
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
    if (t) openActor?.(t.actor)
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

  /** The Texts page's texts, which the actors on the maps say. */
  useTexts(texts: MapTexts) {
    this.inspector.texts = texts
    this.textsChanged()
  }

  /** The actors that draw what they say are drawn with the texts as they are now, saved or not. */
  textsChanged() {
    const { texts } = this.inspector
    if (!texts || currentPage() !== 'world' || !pictureTexts(texts.file())) return
    this.world.emit()
  }

  /** A text took another name: every actor that says it follows, saved. */
  renameText(from: string, to: string) {
    for (const name of this.world.renameText(from, to)) this.autosave.edited(name)
  }

  /** The maps where an actor says a text (it cannot be deleted then). */
  mapsSaying(text: string) {
    return this.world.mapsSaying(text)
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

  /** The reading of the actors going on, if any. */
  private reading: Promise<void> | null = null
  /** The code or sprites changed while they were being read: read once more after. */
  private readAgain = false
  /** The `codeRevision` the actors were read at: they are read again only once it moves. */
  private readAt = -1

  /**
   * Runs the game's code to know its actors and draw them, if what it runs with changed
   * since the last time. It takes a second in a large game (every sprite, map and sound
   * loaded, the code run): opening the page, or coming back to the window, must not.
   */
  readActors(): Promise<void> {
    if (this.reading) this.readAgain = true
    else this.reading = (async () => {
      try {
        do {
          this.readAgain = false
          await this.runActors()
        } while (this.readAgain)
      } finally {
        this.reading = null
      }
    })()
    return this.reading
  }

  private async runActors() {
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
      this.drawn++
      this.textsChanged()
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
    }
  }

  /** Every actor's picture, drawn by the game's code as it is now, for the search (⌘P). */
  async actorPictures(): Promise<ReadonlyMap<string, ActorPicture | null>> {
    await this.readActors()
    return this.pictures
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
    // A new game starts by making a map.
    if (!this.world.maps.size) this.world.setMode('maps')
    this.renderMaps()
    onPage((page) => {
      if (page !== 'world') return
      // Settings, tilesets and sprites may have changed on the other pages.
      this.world.tileSize = this.project.settings.tileSize
      this.world.screen = { columns: this.project.settings.columns, rows: this.project.settings.rows }
      this.takeLayers()
      this.view.invalidate()
      this.spritesKey = null
      this.textsChanged()
      this.renderPickers()
      this.world.actorsChanged()
      this.world.emit()
      void this.readActors()
      if (!this.framed) requestAnimationFrame(() => this.view.fit())
      this.framed = true
    })
  }

  /** Brings a map into view on this page (⌘P, the Community page's Show), selected in the Maps
   * mode; in the others, one goes on painting or placing there. */
  async showMap(name: string) {
    // Shown for the first time, the page would show every map instead.
    this.framed = true
    goTo('world')
    // Just written, it may not have been read yet: the page reads the maps another app writes
    // a moment later.
    if (!this.world.maps.has(name)) await this.reloadMap(name, true)
    if (this.world.mode === 'maps') this.world.selectMap(name)
    this.world.active = name
    this.renderMaps()
    requestAnimationFrame(() => this.view.focus(name))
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

  /** Shows the eraser's bar in the Tiles mode: every layer, top first, after All; the one it
   * takes tiles away from lit. Nothing else chooses a layer: painting puts each tile on its own. */
  private renderEraseBar() {
    const w = this.world
    this.eraseBar.hidden = w.tool !== 'eraser' || !w.painting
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

  /** A new map, one screen big, in free space near the middle of the view. */
  private async newMap(name: string) {
    const { w, h: hh } = this.world.minCells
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

  /** Renames a map, in the game folder too. */
  private async renameMap(from: string, to: string): Promise<boolean> {
    await this.flush()
    const map = this.world.maps.get(from)
    if (!map) return false
    try {
      await this.project.saveMap({ ...map, name: to })
      await this.project.copyLicense(mapBase(from), mapBase(to))
      await this.project.deleteMap(from)
    } catch (err) {
      toast(`Could not rename: ${(err as Error).message}`)
      return false
    }
    // The maps with places leading into it follow it, and are saved.
    for (const name of this.world.renameMap(from, to)) this.autosave.edited(name)
    this.renderMaps()
    return true
  }

  /** Copies a map under a new name, beside it (see `World.mapCopy`), and selects the copy. */
  private async duplicateMap(from: string, to: string): Promise<boolean> {
    await this.flush()
    const map = this.world.mapCopy(from, to)
    if (!map) return false
    try {
      await this.project.saveMap(map)
      await this.project.copyLicense(mapBase(from), mapBase(to))
    } catch (err) {
      toast(`Could not duplicate: ${(err as Error).message}`)
      return false
    }
    this.world.addMap(map)
    this.renderMaps()
    this.world.selectMap(to)
    this.view.reveal(to)
    return true
  }

  private async deleteMap(name: string): Promise<boolean> {
    this.autosave.drop(name)
    try {
      await this.project.deleteMap(name)
    } catch (err) {
      toast(`Could not delete: ${(err as Error).message}`)
      return false
    }
    this.world.removeMap(name)
    this.renderMaps()
    return true
  }

  /** ⌘D: the map selected (as from its menu), or the actors and sprites. */
  private duplicateSelection() {
    if (this.world.selectedMap) void this.mapList.duplicate(this.world.selectedMap)
    else this.world.duplicate()
  }

  /** The Delete key: the maps and groups selected in their list, the map selected (asked first:
   * they are files), or the actors and sprites. */
  private deleteSelection() {
    const held = this.world.mode === 'maps' ? this.mapList.held : []
    if (held.length) void this.mapList.remove(held)
    else if (this.world.selectedMap) void this.mapList.remove([this.world.selectedMap])
    else this.world.deleteSelection()
  }

  // --- Interface ------------------------------------------------------------

  private bindKeys(input: { setSpace(down: boolean): void }) {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement
      if (e.defaultPrevented || currentPage() !== 'world' || document.body.dataset.playing === 'true' || target.closest('input, select, textarea, dialog')) return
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
      const mode = MODE_IDS.find((m) => MODE_LABELS[m].key === e.key)
      const tool = TOOL_IDS.find((t) => TOOLS[t].key.toLowerCase() === k)
      if (mode) this.setMode(mode)
      else if (tool) w.setTool(tool)
      else if (e.key === 'Delete' || e.key === 'Backspace') this.deleteSelection()
      else if ((e.key === '[' || e.key === ']') && w.tool === 'eraser' && w.painting) this.stepEraseLayer(e.key === ']')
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

  private setMode(mode: WorldMode) {
    this.world.setMode(mode)
    saveFlag(MODE_KEY, mode)
  }

  private render() {
    const w = this.world
    // Snapping is about placing actors and sprites, links about seeing them.
    this.snapButton.hidden = w.mode !== 'objects'
    this.snapButton.classList.toggle('active', w.snap)
    this.snapButton.setAttribute('aria-pressed', String(w.snap))
    this.linksButton.hidden = w.painting
    this.linksButton.classList.toggle('active', w.showLinks)
    this.linksButton.setAttribute('aria-pressed', String(w.showLinks))
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-world-tool]')) {
      el.classList.toggle('active', el.dataset.worldTool === w.tool)
      el.hidden = !MODES[w.mode].includes(el.dataset.worldTool as WorldTool)
    }
    // The Maps mode is a tool by itself.
    this.tools.hidden = w.tool === null
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-world-mode]')) {
      const on = el.dataset.worldMode === w.mode
      el.classList.toggle('active', on)
      el.setAttribute('aria-selected', String(on))
    }
    for (const mode of MODE_IDS) {
      const panel = this.panels[mode]
      if (panel.hidden === (mode !== w.mode)) continue
      panel.hidden = mode !== w.mode
      if (panel.hidden) continue
      if (mode === 'tiles') this.fitPickers()
      // Hidden, nothing has a place to compare.
      if (mode === 'objects') this.nameSection()
    }
    for (const el of this.actorList.querySelectorAll<HTMLElement>('.object-pick')) {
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
    // Shown again, the list is as the maps are by then, what is selected in view.
    if (w.mode === 'maps') this.renderTree()
    this.renderCard()
    this.renderStampBar()
    this.renderEraseBar()
    if (w.mode === 'objects') {
      this.renderSpriteList()
      this.showHeld()
    }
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

  /** Shows the bar with the pencil: what it puts down, as it will land; in the Tiles mode,
   * with its turn buttons. */
  private renderStampBar() {
    const w = this.world
    // It has nothing to show until a tile, a sprite or an actor is picked.
    this.stampBar.hidden = w.tool !== 'pencil' || !(w.painting ? w.brush : w.sprite || w.placing)
    if (this.stampBar.hidden) return
    // Only tiles turn here: a sprite put down is selected, and turns from its card.
    this.stampTurns.hidden = !w.painting
    if (!w.painting && w.placing) return this.renderActorPreview()
    this.stampActor.hidden = true
    if (!w.painting) return this.renderSpritePreview()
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
    const k = Math.max(1, Math.floor(Math.min(28 / (rows * t), 84 / (cols * t)) * dpr))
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
    const k = Math.max(1, Math.floor(Math.min(28 / rows, 84 / cols) * dpr))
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
    this.treeKey = null
    this.render()
  }

  /**
   * The list of maps, each with its actors and sprites under it, in the order the game draws
   * them. Built again only when what it lists changes; a new selection opens its maps and scrolls
   * to it, wherever it was made.
   */
  private renderTree() {
    const w = this.world
    const key = [this.drawn, ...[...w.maps].map(([name, map]) =>
      `${name}${map.frozen ? '*' : ''}:${map.actors.map((t) => t.actor).join()}/${map.sprites.map((s) => s.sprite).join()}`)].join('|')
    if (key !== this.treeKey) {
      this.treeKey = key
      this.mapList.show()
    }
    this.mapList.mark(this.selectedRows())
  }

  /** A map's row, and those of what is on it. */
  private mapItem(name: string): Partial<TreeItem> {
    const map = this.world.maps.get(name)!
    return {
      whole: true,
      holds: [
        ...map.actors.map((t, i): TreeItem => ({
          key: `${name}:actor:${i}`,
          name: t.actor,
          picture: () => actorThumb(this.pictures.get(t.actor) ?? null),
          says: String(this.drawn),
          menu: true,
        })),
        ...map.sprites.map((s, i): TreeItem => ({
          key: `${name}:sprite:${i}`,
          name: s.sprite,
          picture: () => {
            const frame = this.spriteBitmap(s.sprite)
            return frame ? makeThumb(frame) : h('span', { className: 'thumb' })
          },
          says: String(this.drawn),
          menu: true,
        })),
      ],
      says: map.frozen ? 'frozen' : '',
      after: () => (map.frozen ? [h('span', { className: 'tree-count muted', title: 'Its actors start frozen in the game' }, 'frozen')] : []),
    }
  }

  /** What is selected, as the rows that list it. */
  private selectedRows(): string[] {
    const w = this.world
    if (w.selectedMap) return [w.selectedMap]
    if (!w.hasSelection) return []
    return [...w.maps].flatMap(([name, map]) => [
      ...map.actors.flatMap((t, i) => (w.selection.has(t) ? [`${name}:actor:${i}`] : [])),
      ...map.sprites.flatMap((s, i) => (w.spriteSelection.has(s) ? [`${name}:sprite:${i}`] : [])),
    ])
  }

  /** Selects what these rows list, its values shown at the right; `show`: with one screen of the game around it. */
  private selectThings(keys: string[], show = false): boolean {
    const w = this.world
    const things = keys.flatMap((key) => {
      const [name, kind, i] = key.split(':')
      const map = w.maps.get(name)
      const thing: Thing | null = !map ? null : kind === 'actor' ? map.actors[+i] && { actor: map.actors[+i] } : map.sprites[+i] && { sprite: map.sprites[+i] }
      return map && thing ? [{ map, thing }] : []
    })
    if (!things.length) return false
    w.select(things.flatMap(({ thing }) => thing.actor ?? []), things.flatMap(({ thing }) => thing.sprite ?? []))
    w.active = things[0].map.name
    if (show) this.view.fitRect(w.screenAround(things[0].map, things[0].thing))
    return true
  }

  /**
   * The card of what is selected, on the right; with nothing selected, of the map last worked on.
   * The map they are on is before their name. The actors' variables show as the game will see them, each set here for these actors alone, when they are all of
   * one kind; a value they do not share shows as differing. The sprites selected turn from
   * it. A map says its size: it has nothing to set (it is renamed from its menu in the
   * list, moved and resized on the canvas).
   */
  private renderCard() {
    const w = this.world
    const actors = [...w.selection]
    const sprites = [...w.spriteSelection]
    const map = w.hasSelection ? null : w.maps.get(w.selectedMap ?? w.active ?? '')
    const info = (text: string) => {
      this.cardInfo.textContent = text
      this.inspector.show([])
    }
    this.cardTurns.hidden = !sprites.length
    const on = [...new Set([...actors.map((t) => w.placed(t)?.map), ...sprites.map((s) => w.placedSprite(s)?.map)])].filter((n) => n !== undefined)
    const title = (name: string) => {
      const where = on.length > 1 ? `${on.length} maps` : on[0]
      this.cardTitle.replaceChildren(...(where ? [h('span', { className: 'object-path' }, where), h('span', { className: 'object-path' }, '/')] : []), h('span', { title: name }, name))
    }
    this.cardFocus.hidden = !w.hasSelection
    this.cardSize.textContent = map ? `${map.width} × ${map.height} tiles` : ''
    // Only until a map is worked on.
    this.card.classList.toggle('empty', !w.hasSelection && !map)
    if (!w.hasSelection) {
      title(map?.name ?? 'Nothing selected')
      this.cardCounts.replaceChildren()
      this.cardScript.hidden = true
      return info('')
    }
    const kinds = new Set(actors.map((t) => t.actor))
    const all = actors.length + sprites.length
    const one = (names: string[]) => (new Set(names).size === 1 ? names[0] : null)
    title(!sprites.length
      ? (actors.length > 1 ? `${actors.length} ${kinds.size > 1 ? 'actors' : `${actors[0].actor}s`}` : actors[0].actor)
      : !actors.length
        ? (sprites.length > 1 ? `${sprites.length} ${one(sprites.map((s) => s.sprite)) ? `${sprites[0].sprite}s` : 'sprites'}` : sprites[0].sprite)
        : `${all} selected`)
    // Several of mixed kinds: what they are, by name.
    this.cardCounts.replaceChildren(...(kinds.size + new Set(sprites.map((s) => s.sprite)).size > 1
      ? countRows([...tally(actors.map((t) => t.actor)), ...tally(sprites.map((s) => s.sprite)).map(([n, c]) => [`${n} (sprite)`, c] as [string, number])])
      : []))
    this.cardScript.hidden = !openCode || kinds.size !== 1 || sprites.length > 0
    this.scriptName.textContent = actors[0]?.actor ?? ''
    if (!actors.length) return info('')
    const name = actors[0].actor
    const kind = this.byName.get(name)
    if (kinds.size > 1 || sprites.length) return info('Select actors of one kind to set their values.')
    if (!kind) return info(`The game has no actors/${name}.ts.`)
    if (kind.error) {
      info(kind.error)
      return void this.linkError(kind.errorStack)
    }
    const declarations = kind.declarations
    const stale = [...new Set(actors.flatMap((t) => staleNames(t.values, kind.declarations)))].sort()
    // A picture that failed with this actor's own values says so, with where, over the values to fix.
    const own = actors.length === 1 && Object.keys(actors[0].values).length ? placedPicture(kind, actors[0].values, actors[0].id) : null
    this.cardInfo.textContent = own instanceof Error ? own.message : ''
    if (own instanceof Error) void this.linkError(own.stack)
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
          : variable.kind === 'text' && typeof each[0] === 'string' ? (this.inspector.texts?.problem(each[0]) ?? null)
          : null,
      }
    }), stale)
  }

  /** The game's actors, to pick the one the pencil places. */
  private renderActors() {
    const k = this.kinds
    const say = (...what: Node[]) => this.showObjects(this.actorList, 'Actors', [{ folder: '', names: [] }], () => [], what)
    const note = (...text: (string | Node)[]) => h('p', { className: 'muted' }, ...text)
    if (!k) return say()
    if ('missing' in k) {
      return say(note('The game has no actors yet. Write ', h('code', {}, 'actors/hero.ts'), ', a class that extends Actor as its default export: it appears here.'))
    }
    if ('error' in k) {
      return say(note("The game's code does not run, so its actors cannot be shown:"), h('pre', { className: 'world-error' }, k.error))
    }
    if (!k.kinds.length) {
      return say(note('Write ', h('code', {}, 'actors/hero.ts'), ', a class that extends Actor as its default export, to place it on the maps.'))
    }
    this.showObjects(this.actorList, 'Actors', sectionsOf(this.byName.keys(), (name) => actorFolders.get(name) ?? ''), (name) => {
      const kind = this.byName.get(name)!
      return [
        h('div', { className: 'object-cell', 'data-row': kind.name },
          h('button', {
            type: 'button',
            className: 'object-pick',
            'data-name': kind.name,
            title: kind.error ? `${kind.name}: ${kind.error}` : `Place ${kind.name} (B)`,
            onclick: () => {
              this.heldObject = `actor ${kind.name}`
              this.world.setPlacing(kind.name)
            },
          }, h('span', { className: 'object-view' }, actorThumb(kind.picture, OBJECT_SIZE)), h('span', { className: 'object-name' }, kind.name)),
          // How many are placed: a click selects them all, to find them or move them.
          h('button', {
            type: 'button',
            className: 'actor-count',
            'data-count': kind.name,
            title: `Select every ${kind.name}`,
            onclick: () => this.world.selectAllOf(kind.name),
          })),
      ]
    })
    this.render()
  }

  /** The game's sprites, each with its first frame, to pick the one the pencil places. Built
   * again only when the sprites change. */
  private renderSpriteList() {
    const names = this.spriteNames()
    const groupOf = (name: string) => this.app.editor.sprites.get(name)!.group
    const key = names.map((n) => `${groupOf(n)}/${n}`).join('|')
    if (key === this.spritesKey) return
    this.spritesKey = key
    if (!names.length) {
      return this.showObjects(this.spriteList, 'Sprites', [{ folder: '', names }], () => [], [h('p', { className: 'muted' }, 'A sprite that stands on the maps by itself (a table, a tree) shows here once its card on the Pixels board says Place on maps.')])
    }
    this.showObjects(this.spriteList, 'Sprites', sectionsOf(names, groupOf), (name) => {
      const frame = this.spriteBitmap(name)
      return [
        h('div', { className: 'object-cell', 'data-row': name },
          h('button', {
            type: 'button',
            className: `object-pick${this.world.sprite === name ? ' active' : ''}`,
            'data-sprite': name,
            title: `Place ${name} (B)`,
            onclick: () => {
              this.heldObject = `sprite ${name}`
              this.world.setSprite(name)
            },
          }, h('span', { className: 'object-view' }, ...(frame ? [makeThumb(frame, wholeSize(frame))] : [])), h('span', { className: 'object-name' }, name))),
      ]
    })
  }

  /** Lists the actors or the sprites, a section per folder; `notes`: why there are none. */
  private showObjects(list: HTMLElement, title: string, sections: Section[], cells: (name: string) => Node[], notes: Node[] = []) {
    // All of them in folders: none is of the actors or the sprites alone.
    const held = sections.filter((s) => s.folder || s.names.length || sections.length === 1)
    list.replaceChildren(...held.map(({ folder, names }) => h('div', { className: 'object-section', 'data-part': title, 'data-folder': folder },
      h('h3', { className: 'object-head' }, ...folderPath(title, folder)),
      h('div', { className: 'object-grid' }, ...names.flatMap(cells), ...notes))))
    this.filterObjects()
  }

  /** Its pictures on top, its title just over them: the line over the list says it. */
  private goToSection(section: HTMLElement) {
    this.objects.scrollTop = this.startOf(section)
    this.jumped = { section, top: this.objects.scrollTop }
    this.nameSection()
  }

  private startOf(section: HTMLElement) {
    return section.querySelector<HTMLElement>('.object-grid')!.offsetTop
  }

  /** Names over the list the folder of the pictures at its top, or the one gone to. */
  private nameSection() {
    const { scrollTop } = this.objects
    if (this.jumped?.top !== scrollTop || !this.sections.includes(this.jumped.section)) this.jumped = null
    const at = this.jumped?.section ?? this.sections.findLast((s) => this.startOf(s) <= scrollTop + 8) ?? this.sections[0]
    if (!at) return
    this.folderSelect.value = String(this.sections.indexOf(at))
    this.folderLabel.replaceChildren(...folderPath(at.dataset.part!, at.dataset.folder!))
  }

  /** Brings what the pencil holds into view when the eyedropper took it on a map: picked here, it is seen already. */
  private showHeld() {
    const { placing, sprite } = this.world
    const held = placing ? `actor ${placing}` : sprite ? `sprite ${sprite}` : null
    if (held === this.heldObject) return
    this.heldObject = held
    this.objects.querySelector('.object-pick.active')?.scrollIntoView({ block: 'nearest' })
  }

  /** Shows the actors and sprites whose name has what the search field holds. */
  private filterObjects() {
    filterRows(this.objects, this.objectSearch.value)
    // Searching, only the folders where something is found.
    const searching = this.objectSearch.value.trim() !== ''
    const all = [...this.objects.querySelectorAll<HTMLElement>('.object-section')]
    for (const section of all) section.hidden = searching && !section.querySelector('[data-row]:not([hidden])')
    this.sections = all.filter((s) => !s.hidden)
    // The line over the list says the first one's title.
    for (const section of all) section.classList.toggle('first', section === this.sections[0])
    // The actors, their folders under them; then the sprites.
    this.folderSelect.replaceChildren(...this.sections.flatMap((section, i) => {
      const { part, folder } = section.dataset
      const option = h('option', { value: String(i) }, folder ? `\u2003${folder.replaceAll('/', ' / ')}` : part!)
      const under = folder && this.sections[i - 1]?.dataset.part !== part
      return under ? [h('option', { disabled: true }, part!), option] : [option]
    }))
    this.folderSelect.parentElement!.hidden = !this.sections.length
    this.nameSection()
  }

  /** The picture of the tileset shown, at the panel's width, to pick tiles from, and the list
   * to switch to another one. */
  private renderPickers() {
    this.pickers.replaceChildren()
    const names = [...this.app.editor.sprites.keys()].filter(isTileset).map(tilesetName).sort()
    this.tilesetSelect.replaceChildren(...names.map((n) => h('option', { value: n }, n)))
    if (this.world.mode === 'objects') this.renderSpriteList()
    // The one shown stays shown; otherwise the brush's, otherwise the first.
    const brush = this.world.brush?.tileset
    const name = this.shown && names.includes(this.shown) ? this.shown : brush && names.includes(brush) ? brush : (names[0] ?? null)
    this.shown = name
    this.tilesetSwitch.hidden = !name
    if (!name) {
      this.pickers.append(h('p', { className: 'muted' }, 'No tilesets yet. Make one on the Pixels page, with New.'))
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

/** Where a folder is, its own name brighter: "Sprites / city", "Actors / enemies / flying"; what is in none, "Actors". */
function folderPath(part: string, folder: string): Node[] {
  const path = [part, ...folder.split('/').filter(Boolean)]
  const name = path.pop()!
  return [...(path.length ? [h('span', { className: 'object-path' }, `${path.join(' / ')} / `)] : []), h('span', {}, name)]
}

/** The side of an object's picture in the palette. */
const OBJECT_SIZE = 48

/** The longest side of an object's picture: whole pixels while it fits, else shrunk to fit. */
function wholeSize({ width, height }: Bitmap) {
  const side = Math.max(width, height)
  return side > OBJECT_SIZE ? OBJECT_SIZE : side * Math.floor(OBJECT_SIZE / side)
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

/** The mode the page was left in (Tiles the first time, or without storage). */
function readMode(): WorldMode {
  try {
    const m = localStorage.getItem(MODE_KEY)
    if (m && (MODE_IDS as string[]).includes(m)) return m as WorldMode
  } catch {
    // Private window, or storage blocked: the default mode.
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
