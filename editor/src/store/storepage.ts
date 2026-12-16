// The Community page (#store), the store's: things made by others for their games, each item a card with what it
// holds, its art shown in the game's own colors, and Add, which copies it into the game (store.ts,
// decisions/store.md). Submit sends the game's own there (submit.ts). The store is the one online (`STORE`), or the one `lucarne dev --local-store`
// says in the page (server/store.mjs).

import { Autosave } from '../autosave'
import { openCode } from '../code/codelinks'
import { h, openDialog, textField, toast } from '../dialog'
import { icon } from '../icons'
import { createEditorSwitch, createMenu, onPage } from '../menu'
import { isBuiltIn } from '../music/instruments'
import type { MusicPage } from '../music/musicpage'
import { MusicPlayer } from '../music/musicplayer'
import type { App } from '../pixels/app'
import type { Project } from '../project'
import type { Session } from '../session'
import type { SoundsPage } from '../sounds/sfxpage'
import { isFont, isTileset, shownName, type Sprite } from '../sprite'
import { readText } from '../storage'
import { makeThumb } from '../thumbs'
import type { WorldPage } from '../world/worldpage'
import { serializeSettings, type GameSettings } from '../../../runtime/game'
import { decodeWav, instrument, parseInstrumentFile, type Instrument, type Song } from '../../../runtime/sound/sound'
import { FONTS_DIR, INSTRUMENTS_DIR, MAPS_DIR, SHADERS_DIR, SONGS_DIR, SOUNDS_DIR, SPRITES_DIR, TILES_DIR } from '../../../server/layout.mjs'
import { CODE_FOLDERS, KINDS, LICENSES, hasCode, kindsIn } from '../../../server/storeformat.mjs'
import { mapPicture } from './mapart'
import { ball, releaseShaders, shaderPicture, type ShaderPicture } from './shaderart'
import { SORTS, filesIn, filesOfBase, fitItem, isFound, mainFile, matchColors, parseIndex, readItem, recolored, sortItems, storeBases, storeLine, type FittedItem, type Sort, type ItemContents, type StoreItem } from './store'
import { submitToStore } from './submit'

/** The pages that show what an item added: Show, after Add. */
export interface StorePages {
  app: App
  world: WorldPage
  music: MusicPage
  sounds: SoundsPage
}

/** Of what an item adds, what Show opens: the first there is of these, the most to look at first. */
const SHOWN_FIRST = [MAPS_DIR, SPRITES_DIR, TILES_DIR, FONTS_DIR, SONGS_DIR, SOUNDS_DIR, ...CODE_FOLDERS, SHADERS_DIR]
/** Where a game keeps what may have come from a store, each saying so at its top (`cameFrom`). */
const FROM_STORE_DIRS = [SPRITES_DIR, TILES_DIR, FONTS_DIR, MAPS_DIR, SONGS_DIR, SOUNDS_DIR, INSTRUMENTS_DIR, SHADERS_DIR, ...CODE_FOLDERS]

export function buildStorePage(url: string, project: Project, session: Session, pages: StorePages) {
  const { music, sounds } = pages
  const read = async (path: string) => {
    const res = await fetch(`${url}/${path}`, { cache: 'no-store' })
    if (!res.ok) throw new Error((await res.text()) || `error ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  }

  const list = h('div', { className: 'store-items' })
  const none = h('p', { className: 'muted store-none', hidden: true }, 'Nothing found.')
  /** The cards shown, with their items: the search and the filter hide some. */
  let cards: ReturnType<typeof card>[] = []
  const search = textField({ type: 'search', placeholder: 'Search', 'aria-label': 'Search the community', oninput: () => find() })
  const sort = h('select', { className: 'card-select store-sort', 'aria-label': 'Order', onchange: () => {
    list.replaceChildren(...sortItems(cards, sort.value as Sort).map((c) => c.el))
  } }, ...Object.entries(SORTS).map(([value, label]) => h('option', { value }, label)))
  /** What is shown: everything, the packs (several kinds in one item), or a kind. A pack is
   *  under each of its kinds too. */
  const FILTERS: { label: string; folders: string[]; packs?: boolean }[] = [{ label: 'All', folders: [] }, { label: 'Packs', folders: [], packs: true }, ...KINDS]
  let filter = FILTERS[0]
  const isShown = (item: StoreItem, f: (typeof FILTERS)[number], query: string) => isFound(item, query, f.folders) && (!f.packs || kindsIn(item.files) >= 2)
  const kinds = FILTERS.map((f) => {
    const count = h('span', { className: 'store-count' })
    const button = h('button', {
      type: 'button',
      'aria-pressed': String(f === filter),
      onclick: () => {
        filter = f
        find()
      },
    }, f.label, count)
    return { f, button, count }
  })
  const find = () => {
    for (const { item, el } of cards) el.hidden = !isShown(item, filter, search.value)
    for (const { f, button, count } of kinds) {
      button.setAttribute('aria-pressed', String(f === filter))
      count.textContent = String(cards.filter(({ item }) => isShown(item, f, search.value)).length)
    }
    none.hidden = !cards.length || cards.some(({ el }) => !el.hidden)
  }
  // Laid out as a web page, not as an editor: what is here is others', to browse. Submit sends
  // one's own, so it is by the title, away from the search.
  document.body.append(h('div', { id: 'store-page' },
    h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('h1', {}, 'Community')),
    h('main', { className: 'page-body' },
      h('div', { className: 'store-column' },
        h('div', { className: 'store-head' },
          h('p', { className: 'muted' }, 'Things made by others for their games. Add one to yours, then change it as you like.'),
          h('button', { type: 'button', onclick: () => submitToStore() }, 'Submit your own…')),
        h('div', { className: 'store-find' }, h('label', { className: 'store-search', html: icon('search') }, search), sort),
        h('div', { className: 'store-kinds', role: 'group', 'aria-label': 'Show' }, ...kinds.map((k) => k.button)),
        list, none))))

  /** Copies an item into the game, fitted to it: gives what was added, the files written, and the
   * settings from before when it changed them, for Undo. */
  const add = async (contents: ItemContents): Promise<{ fitted: FittedItem; written: Map<string, Uint8Array>; before: GameSettings | null }> => {
    // Written over nothing: what the pages hold is saved first, and what is there is read now.
    await session.saveAll()
    if (Autosave.anyFailed()) throw new Error('some changes of the game could not be saved')
    if (hasCode(contents.item.files) && project.storage.kind !== 'server') throw new Error('it has scripts, which need `lucarne dev`')
    const dirs = [...new Set(contents.item.files.filter((f) => f.includes('/')).map((f) => f.slice(0, f.lastIndexOf('/'))))]
    const there = new Set((await Promise.all(dirs.map(async (dir) => (await project.storage.list(dir)).map((f) => `${dir}/${f.replace(/\..*$/, '')}`)))).flat())
    const maps = [...(await project.loadMaps()).values()].map((m) => {
      if (m.value instanceof Error) throw m.value
      return m.value
    })
    const fitted = fitItem(contents, {
      settings: project.settings,
      palette: project.palette,
      maps,
      taken: (base) => there.has(base) || (base.startsWith(`${INSTRUMENTS_DIR}/`) && isBuiltIn(base.slice(INSTRUMENTS_DIR.length + 1))),
    })
    const art = (await Promise.all(fitted.art.map((s) => project.filesOfSprite(s)))).flat()
    const written = new Map([...art.filter((f): f is [string, Uint8Array] => f[1] !== null), ...fitted.files])
    const before = fitted.settings && project.settings
    await project.addFiles(written, fitted.settings)
    return { fitted, written, before }
  }

  /** Takes out what an Add put in, unless something of it changed since: that would be lost. */
  const undo = async (item: StoreItem, { fitted, written, before }: Awaited<ReturnType<typeof add>>) => {
    try {
      await session.saveAll()
      if (Autosave.anyFailed()) throw new Error('some changes of the game could not be saved')
      for (const [path, data] of written) {
        const now = await project.storage.read(path)
        if (now && !sameBytes(now, data)) throw new Error(`${path} was changed since`)
      }
      if (fitted.settings && serializeSettings(project.settings) !== serializeSettings(fitted.settings)) throw new Error("the game's settings were changed since")
      await project.removeFiles(written.keys(), before)
      toast(`Took out “${item.title}”.`)
    } catch (err) {
      toast(`Could not take out “${item.title}”: ${(err as Error).message}.`)
    }
    await findOwn()
  }

  /** Opens the page of what an item added (`sprites/slime`…, see SHOWN_FIRST); false when no page shows it. */
  const show = (bases: readonly string[], really = true): boolean => {
    const base = SHOWN_FIRST.flatMap((dir) => bases.filter((b) => b.startsWith(`${dir}/`)))[0]
    if (!base) return false
    const dir = base.slice(0, base.indexOf('/'))
    const name = base.slice(dir.length + 1)
    if ((CODE_FOLDERS.includes(dir) || dir === SHADERS_DIR) && !openCode) return false
    if (!really) return true
    if (dir === MAPS_DIR) void pages.world.showMap(name)
    // On the board, a tileset and a font go by their path (tiles/meadow).
    else if (dir === SPRITES_DIR || dir === TILES_DIR || dir === FONTS_DIR) pages.app.showSprite(dir === SPRITES_DIR ? name : base)
    else if (dir === SONGS_DIR) music.showSong(name)
    else if (dir === SOUNDS_DIR) sounds.showSound(name)
    else openCode!(mainFile(base))
    return true
  }

  // --- What the game has already ------------------------------------------------

  /** What the game has of each item, by its `storeLine`, as its files say at their top. */
  let own = new Map<string, string[]>()
  const findOwn = async () => {
    const found: [string, string][] = []
    await Promise.all(FROM_STORE_DIRS.map(async (dir) => {
      const files = await project.storage.list(dir).catch(() => [] as string[])
      await Promise.all(files.filter((f) => /\.(license\.txt|ts|glsl)$/.test(f)).map(async (f) => {
        found.push([`${dir}/${f}`, (await readText(project.storage, `${dir}/${f}`)) ?? ''])
      }))
    }))
    own = storeBases(found)
    for (const c of cards) c.mark()
  }

  /** Deletes everything the game has of an item, every copy (slime, slime2): Undo writes it back. */
  const remove = async (item: StoreItem) => {
    try {
      await session.saveAll()
      if (Autosave.anyFailed()) throw new Error('some changes of the game could not be saved')
      const bases = own.get(storeLine(item)) ?? []
      const files = new Map<string, Uint8Array>()
      for (const path of bases.flatMap(filesOfBase)) {
        const data = await project.storage.read(path)
        if (data) files.set(path, data)
      }
      await project.removeFiles(files.keys(), null)
      await findOwn()
      const names = [...new Set(bases.map((b) => b.slice(b.indexOf('/') + 1)))]
      toast(`Removed “${item.title}”: ${names.join(', ')}.`, [{ label: 'Undo', run: () => void project.addFiles(files, null).then(findOwn, (err: Error) => toast(`Could not put back “${item.title}”: ${err.message}.`)) }])
    } catch (err) {
      toast(`Could not remove “${item.title}”: ${(err as Error).message}.`)
      await findOwn()
    }
  }

  // --- Playing a song -------------------------------------------------------------

  const player = new MusicPlayer()
  /** The button of what plays, a song or a sound: it shows stop, and pressed again, it stops. */
  let playing: HTMLButtonElement | null = null
  const showPlaying = (button: HTMLButtonElement, on: boolean) => {
    button.setAttribute('aria-pressed', String(on))
    button.querySelector('svg')!.outerHTML = icon(on ? 'stop' : 'play')
    button.title = `${on ? 'Stop' : 'Play'} ${button.textContent}`
  }
  const stop = () => {
    player.stop()
    sounds.silence()
    if (playing) showPlaying(playing, false)
    playing = null
  }
  const songButton = (name: string, song: Song, own: ReadonlyMap<string, Instrument>) => {
    const button = h('button', { type: 'button', className: 'small', title: `Play ${name}`, 'aria-pressed': 'false', html: icon('play'), onclick: async () => {
      const again = playing === button
      stop()
      if (again) return
      playing = button
      showPlaying(button, true)
      // Safari lets sound start only from the press itself, not after the wait.
      player.audio()
      await music.readInstruments()
      if (playing === button) player.play(song, (n) => own.get(n) ?? music.instruments.get(n), 0)
    } }, name)
    return button
  }

  // --- Shaders running ------------------------------------------------------------

  let running: ShaderPicture[] = []
  /** Draws those on the screen, until the page is left or opened again (`opening`). */
  const run = (ms: number, opening: number) => {
    if (opening !== opened || list.offsetParent === null) return
    for (const { canvas, draw } of running) {
      const { top, bottom, height } = canvas.getBoundingClientRect()
      if (height && bottom > 0 && top < innerHeight) draw(ms / 1000)
    }
    requestAnimationFrame((t) => run(t, opening))
  }

  // --- Cards ----------------------------------------------------------------------

  const pictures = (art: readonly Sprite[], size: number) => art.map((s) => {
    const thumb = makeThumb(s.frames[0], size)
    thumb.title = shownName(s.name)
    return thumb
  })

  /** What an item holds, on its card. */
  const preview = ({ item, files, art, maps, songs, sounds: effects, settings }: ItemContents): Node[] => {
    const out: Node[] = []
    const colors = matchColors(art, project.palette)
    const fitted = recolored(art, colors)
    const byName = new Map(fitted.map((s) => [s.name, s]))
    if (maps.length) out.push(h('div', { className: 'store-art' }, ...maps.map((m) => mapPicture(m, byName, project.settings.tileSize, settings, 220))))
    if (art.length) out.push(h('div', { className: 'store-art' }, ...pictures(fitted, 64)))
    if (colors.size) out.push(h('div', { className: 'store-drawn muted' }, 'As drawn', ...pictures(art.filter((s) => !isFont(s.name)), 24)))

    // On the item's own art, as it is likely made for it.
    const under = fitted.find((s) => !isFont(s.name) && !isTileset(s.name))?.frames[0]
    const shown = filesIn(item, [SHADERS_DIR]).flatMap((f) => shaderPicture(f.slice(SHADERS_DIR.length + 1, -'.glsl'.length), new TextDecoder().decode(files.get(f)), under ?? ball(), { colors: project.palette, shadows: project.shadows }) ?? [])
    if (shown.length) out.push(h('div', { className: 'store-art' }, ...shown.map((s) => s.canvas)))
    running.push(...shown)

    const own = new Map(filesIn(item, [INSTRUMENTS_DIR]).filter((f) => f.endsWith('.wav')).map((f) => {
      const json = files.get(f.replace(/wav$/, 'json'))
      const { note, volume } = json ? parseInstrumentFile(new TextDecoder().decode(json)) : { note: null, volume: undefined }
      return [f.slice(INSTRUMENTS_DIR.length + 1, -4), instrument(decodeWav(files.get(f)!).data, note, volume)] as const
    }))
    const buttons = [
      ...[...songs].map(([name, song]) => songButton(name, song, own)),
      // An instrument is heard on a note of its own, or a hit.
      ...[...own].map(([name, i]) => songButton(name, { tempo: 120, time: '4/4', instruments: [{ instrument: name, notes: [{ step: 0, pitch: i.note, length: 8 }] }] }, own)),
      ...[...effects].map(([name, sound]) => {
        const button = h('button', { type: 'button', className: 'small', title: `Play ${name}`, 'aria-pressed': 'false', html: icon('play'), onclick: () => {
          const again = playing === button
          stop()
          if (again) return
          playing = button
          showPlaying(button, true)
          sounds.listen(sound, () => {
            if (playing !== button) return
            showPlaying(button, false)
            playing = null
          })
        } }, name)
        return button
      }),
      ...filesIn(item, [SHADERS_DIR, ...CODE_FOLDERS]).map((f) => h('button', { type: 'button', className: 'small', title: `Read ${f}`, html: icon('code'), onclick: () =>
        void openDialog(f, h('pre', { className: 'store-code' }, new TextDecoder().decode(files.get(f))), [{ label: 'Close', value: 'ok' }], undefined, 'store-code-dialog'),
      }, f.replace(/^[^/]+\//, '').replace(/\.[^.]+$/, ''))),
    ]
    if (buttons.length) out.push(h('div', { className: 'store-sounds' }, ...buttons))
    return out
  }

  /** An item's card: what it holds is read when the card comes near the screen (`load`). */
  const card = (item: StoreItem) => {
    const body = h('div', { className: 'store-contents' })
    const button = h('button', { type: 'button', className: 'primary', disabled: true, 'aria-label': `Add “${item.title}”` }, 'Add')
    const has = h('span', { className: 'store-owned', hidden: true, html: `${icon('check')}In your game` })
    const removeButton = h('button', { type: 'button', hidden: true, 'aria-label': `Remove “${item.title}” from the game`, onclick: async () => {
      removeButton.disabled = true
      await remove(item)
      removeButton.disabled = false
    } }, 'Remove')
    const el = h('article', { className: 'store-item' },
      has,
      body,
      h('div', { className: 'store-about' },
        h('div', {},
          h('h2', {}, item.title),
          item.description ? h('p', { className: 'store-description' }, item.description) : '',
          h('p', { className: 'muted' }, `${item.author} · `, h('a', { href: LICENSES[item.license].url, target: '_blank', rel: 'noreferrer' }, LICENSES[item.license].name))),
        h('div', { className: 'store-actions' }, removeButton, button)))
    /** Says whether the game has it, and offers to remove it instead of adding it again: a
     *  second copy (slime2) is almost always a mistake. */
    const mark = () => {
      has.hidden = !own.has(storeLine(item))
      el.classList.toggle('owned', !has.hidden)
      removeButton.hidden = has.hidden
      button.hidden = !has.hidden
    }
    mark()
    let loading = false
    const load = () => {
      if (loading) return
      loading = true
      readItem(item, project.settings.tileSize, read, (name, files) => project.spriteFrom(name, files)).then((contents) => {
        body.append(...preview(contents))
        button.disabled = false
        button.addEventListener('click', async () => {
          button.disabled = true
          try {
            const added = await add(contents)
            own.set(storeLine(item), [...(own.get(storeLine(item)) ?? []), ...added.fitted.bases])
            for (const c of cards) c.mark()
            toast(`Added “${item.title}”: ${added.fitted.names.join(', ')}.`, [
              ...(show(added.fitted.bases, false) ? [{ label: 'Show', run: () => void show(added.fitted.bases) }] : []),
              { label: 'Undo', run: () => void undo(item, added) },
            ])
          } catch (err) {
            toast(`Could not add “${item.title}”: ${(err as Error).message}.`)
          }
          button.disabled = false
        })
      }).catch((err: Error) => body.replaceChildren(h('p', { className: 'muted' }, `This item cannot be added: ${err.message}.`)))
    }
    return { item, el, mark, load }
  }

  /** Counts the times the page opened: an answer to an older one is not shown. */
  let opened = 0
  /** Tells each card when it comes near the screen. */
  let seen: IntersectionObserver | null = null
  // Read again each time it opens: the store, and the palette its art is shown in, may have changed.
  onPage(async (page) => {
    stop()
    if (page !== 'store') return
    const now = ++opened
    let items: StoreItem[] = []
    let message = 'Nothing shared yet.'
    try {
      items = parseIndex(new TextDecoder().decode(await read('index.json')))
    } catch (err) {
      message = `The community page could not be read: ${(err as Error).message}`
    }
    if (now !== opened) return
    running = []
    releaseShaders()
    // A card reads its item when it comes near the screen: a store of hundreds opens at once,
    // and reads only what is looked at. One hidden by the search is never near.
    seen?.disconnect()
    seen = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        seen!.unobserve(e.target)
        cards.find((c) => c.el === e.target)?.load()
      }
    }, { rootMargin: '600px 0px' })
    cards = items.map(card)
    list.replaceChildren(...(cards.length ? sortItems(cards, sort.value as Sort).map((c) => c.el) : [h('p', { className: 'muted' }, message)]))
    for (const c of cards) seen.observe(c.el)
    find()
    void findOwn()
    requestAnimationFrame((t) => run(t, now))
  })
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((x, i) => x === b[i])
}
