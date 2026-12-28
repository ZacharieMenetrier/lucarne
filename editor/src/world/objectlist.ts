// The Objects panel of the World page: the pictures of the game's actors, then of the sprites placed
// by themselves (flagged on the board, in their card), to pick what the pencil places. One scroll
// and one search, as an emoji picker: a title per folder, and over them the one of the pictures on
// top, which opens the list of the folders to go to one (objects.ts sorts them).

import type { Bitmap } from '../bitmap'
import { actorFolders } from '../code/codelinks'
import { h } from '../dialog'
import { icon } from '../icons'
import type { Placed } from '../pixels/editor'
import { isStill } from '../sprite'
import { makeThumb } from '../thumbs'
import { actorThumb, type ActorKinds } from './actortypes'
import { sectionsOf, type Section } from './objects'
import type { World } from './world'

export class ObjectList {
  readonly root: HTMLElement
  private readonly actors = h('div', {})
  private readonly sprites = h('div', {})
  /** What holds the actors and the sprites, and scrolls. */
  private readonly list = h('div', { className: 'object-list', onscroll: () => this.nameSection() }, this.actors, this.sprites)
  private readonly search: HTMLInputElement
  /** Over them, one line: the folder they are of, as they scroll. It opens the list of them all, to go to one. */
  private readonly label = h('span', { className: 'chip-select-label' })
  private readonly select: HTMLSelectElement
  /** The sections shown, in the order of that list. */
  private sections: HTMLElement[] = []
  /** The folder last gone to, and where that scrolled: near the end, it cannot reach the top. */
  private jumped: { section: HTMLElement; top: number } | null = null
  /** The object the pencil holds, as last shown. */
  private held: string | null = null
  /** The sprites listed, to build the list again only when they change. */
  private spritesKey: string | null = null
  /** The bar under the list: what the pencil holds, and how many of it the maps have. */
  private readonly where = h('span', { className: 'world-objects-where', 'aria-live': 'polite' })

  constructor(
    private readonly world: World,
    /** The sprites of the board, those placed on maps among them. */
    private readonly board: ReadonlyMap<string, Placed>,
  ) {
    const filter = () => {
      this.filter()
      // What is found is read from its start.
      this.list.scrollTop = 0
    }
    this.search = h('input', {
      type: 'search',
      className: 'world-search',
      placeholder: 'Search',
      'aria-label': 'Search',
      autocapitalize: 'off',
      autocomplete: 'off',
      spellcheck: false,
      oninput: filter,
      onkeydown: (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return
        this.search.value = ''
        filter()
        this.search.blur()
      },
    })
    this.select = h('select', {
      'aria-label': 'Folder shown',
      onchange: () => {
        this.goToSection(this.sections[+this.select.value])
        // The keyboard goes back to the tools.
        this.select.blur()
      },
    })
    // The head as the tiles' picker has it: a small label, and the folder in view as its strong line.
    this.root = h('section', { className: 'world-objects' },
      h('div', { className: 'panel-head world-objects-head' },
        h('h2', {}, 'Objects'),
        h('label', { className: 'chip-select object-folder' }, this.label, h('span', { className: 'chip-select-icon', html: icon('expand') }), this.select)),
      h('div', { className: 'world-objects-search' }, this.search),
      this.list,
      h('div', { className: 'world-objects-foot' }, this.where))
  }

  /** The sprites may have changed on the Pixels page: listed again the next time. */
  spritesChanged() {
    this.spritesKey = null
  }

  /** Lights what the pencil holds, and says how many of each actor the maps have. */
  mark() {
    const w = this.world
    for (const el of this.actors.querySelectorAll<HTMLElement>('.object-pick')) {
      el.classList.toggle('active', el.dataset.name === w.placing)
    }
    for (const el of this.sprites.querySelectorAll<HTMLElement>('[data-sprite]')) {
      el.classList.toggle('active', el.dataset.sprite === w.sprite)
    }
    const counts = w.counts()
    for (const el of this.actors.querySelectorAll<HTMLElement>('[data-count]')) {
      const n = counts.get(el.dataset.count!) ?? 0
      el.textContent = n ? String(n) : ''
      el.hidden = n === 0
    }
    if (w.placing) {
      const n = counts.get(w.placing) ?? 0
      this.where.textContent = `Placing ${w.placing} · ${n ? `${n} on the maps` : 'none on the maps yet'}`
    } else if (w.sprite) this.where.textContent = `Placing ${w.sprite}`
    else this.where.textContent = 'Pick an object to place it'
  }

  /** The game's actors, to pick the one the pencil places. */
  showActors(k: ActorKinds | null) {
    const say = (...what: Node[]) => this.fill(this.actors, 'Actors', [{ folder: '', names: [] }], () => [], what)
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
    const byName = new Map(k.kinds.map((kind) => [kind.name, kind]))
    this.fill(this.actors, 'Actors', sectionsOf(byName.keys(), (name) => actorFolders.get(name) ?? ''), (name) => {
      const kind = byName.get(name)!
      return [
        h('div', { className: 'object-cell', 'data-row': kind.name },
          h('button', {
            type: 'button',
            className: 'object-pick',
            'data-name': kind.name,
            title: kind.error ? `${kind.name}: ${kind.error.message}` : `Place ${kind.name} (B)`,
            onclick: () => {
              this.held = `actor ${kind.name}`
              this.world.setPlacing(kind.name)
            },
          }, h('span', { className: `object-view${kind.error ? ' failed' : kind.picture ? '' : ' blank'}` }, actorThumb(kind.picture, OBJECT_SIZE)), h('span', { className: 'object-name' }, kind.name)),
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
  }

  /** The game's sprites, each with its first frame, to pick the one the pencil places. Built
   * again only when the sprites change. */
  showSprites() {
    // Those that stand on the maps by themselves (`SpriteMeta.place`).
    const names = [...this.board.keys()].filter((n) => !isStill(n) && this.board.get(n)!.sprite.meta.place).sort()
    const groupOf = (name: string) => this.board.get(name)!.group
    const key = names.map((n) => `${groupOf(n)}/${n}`).join('|')
    if (key === this.spritesKey) return
    this.spritesKey = key
    if (!names.length) {
      return this.fill(this.sprites, 'Sprites', [{ folder: '', names }], () => [], [h('p', { className: 'muted' }, 'A sprite that stands on the maps by itself (a table, a tree) shows here once its card on the Pixels board says Place on maps.')])
    }
    this.fill(this.sprites, 'Sprites', sectionsOf(names, groupOf), (name) => {
      const frame = this.board.get(name)!.sprite.frames[0]
      return [
        h('div', { className: 'object-cell', 'data-row': name },
          h('button', {
            type: 'button',
            className: `object-pick${this.world.sprite === name ? ' active' : ''}`,
            'data-sprite': name,
            title: `Place ${name} (B)`,
            onclick: () => {
              this.held = `sprite ${name}`
              this.world.setSprite(name)
            },
          }, h('span', { className: 'object-view' }, ...(frame ? [makeThumb(frame, wholeSize(frame))] : [])), h('span', { className: 'object-name' }, name))),
      ]
    })
  }

  /** Lists the actors or the sprites, a section per folder; `notes`: why there are none. */
  private fill(list: HTMLElement, title: string, sections: Section[], cells: (name: string) => Node[], notes: Node[] = []) {
    // All of them in folders: none is of the actors or the sprites alone.
    const held = sections.filter((s) => s.folder || s.names.length || sections.length === 1)
    list.replaceChildren(...held.map(({ folder, names }) => h('div', { className: 'object-section', 'data-part': title, 'data-folder': folder },
      h('h3', { className: 'object-head' }, ...folderPath(title, folder)),
      h('div', { className: 'object-grid' }, ...names.flatMap(cells), ...notes))))
    this.filter()
  }

  /** Its pictures on top, its title just over them: the line over the list says it. */
  private goToSection(section: HTMLElement) {
    this.list.scrollTop = this.startOf(section)
    this.jumped = { section, top: this.list.scrollTop }
    this.nameSection()
  }

  private startOf(section: HTMLElement) {
    return section.querySelector<HTMLElement>('.object-grid')!.offsetTop
  }

  /** Names over the list the folder of the pictures at its top, or the one gone to. */
  nameSection() {
    const { scrollTop } = this.list
    if (this.jumped?.top !== scrollTop || !this.sections.includes(this.jumped.section)) this.jumped = null
    const at = this.jumped?.section ?? this.sections.findLast((s) => this.startOf(s) <= scrollTop + 8) ?? this.sections[0]
    if (!at) return
    this.select.value = String(this.sections.indexOf(at))
    this.label.replaceChildren(...folderPath(at.dataset.part!, at.dataset.folder!))
  }

  /** Brings what the pencil holds into view when the eyedropper took it on a map: picked here, it is seen already. */
  showHeld() {
    const { placing, sprite } = this.world
    const held = placing ? `actor ${placing}` : sprite ? `sprite ${sprite}` : null
    if (held === this.held) return
    this.held = held
    this.list.querySelector('.object-pick.active')?.scrollIntoView({ block: 'nearest' })
  }

  /** Shows the actors and sprites whose name has what the search field holds. */
  private filter() {
    filterRows(this.list, this.search.value)
    // Searching, only the folders where something is found.
    const searching = this.search.value.trim() !== ''
    const all = [...this.list.querySelectorAll<HTMLElement>('.object-section')]
    for (const section of all) section.hidden = searching && !section.querySelector('[data-row]:not([hidden])')
    this.sections = all.filter((s) => !s.hidden)
    // The line over the list says the first one's title.
    for (const section of all) section.classList.toggle('first', section === this.sections[0])
    // The actors, their folders under them; then the sprites.
    this.select.replaceChildren(...this.sections.flatMap((section, i) => {
      const { part, folder } = section.dataset
      const option = h('option', { value: String(i) }, folder ? `\u2003${folder.replaceAll('/', ' / ')}` : part!)
      const under = folder && this.sections[i - 1]?.dataset.part !== part
      return under ? [h('option', { disabled: true }, part!), option] : [option]
    }))
    this.select.parentElement!.hidden = !this.sections.length
    this.nameSection()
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
