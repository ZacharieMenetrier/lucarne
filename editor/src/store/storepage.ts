// The Community page (#store), the store's: things made by others for their games, each item a card with what it
// holds, its art shown in the game's own colors, and Add, which copies it into the game (store.ts,
// decisions/store.md). Submit sends the game's own there (submit.ts). The store is the one online (`STORE`), or the one `lucarne dev --local-store`
// says in the page (server/store.mjs).

import { Autosave } from '../autosave'
import { h, openDialog, textField, toast } from '../dialog'
import { icon } from '../icons'
import { createEditorSwitch, createMenu, onPage } from '../menu'
import { isBuiltIn } from '../music/instruments'
import type { MusicPage } from '../music/musicpage'
import { MusicPlayer } from '../music/musicplayer'
import type { Project } from '../project'
import type { Session } from '../session'
import type { SoundsPage } from '../sounds/sfxpage'
import { isFont, isTileset, shownName, type Sprite } from '../sprite'
import { makeThumb } from '../thumbs'
import { decodeWav, instrument, parseInstrumentFile, type Instrument, type Song } from '../../../runtime/sound/sound'
import { INSTRUMENTS_DIR, SHADERS_DIR } from '../../../server/layout.mjs'
import { CODE_FOLDERS, KINDS, LICENSES, hasCode, kindsIn } from '../../../server/storeformat.mjs'
import { mapPicture } from './mapart'
import { ball, releaseShaders, shaderPicture, type ShaderPicture } from './shaderart'
import { filesIn, fitItem, isFound, matchColors, parseIndex, readItem, recolored, type ItemContents, type StoreItem } from './store'
import { submitToStore } from './submit'

export function buildStorePage(url: string, project: Project, session: Session, music: MusicPage, sounds: SoundsPage) {
  const read = async (path: string) => {
    const res = await fetch(`${url}/${path}`, { cache: 'no-store' })
    if (!res.ok) throw new Error((await res.text()) || `error ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  }

  const list = h('div', { className: 'store-items' })
  const none = h('p', { className: 'muted store-none', hidden: true }, 'Nothing found.')
  /** The cards shown, with their items: the search and the filter hide some. */
  let cards: { item: StoreItem; el: HTMLElement }[] = []
  const search = textField({ type: 'search', placeholder: 'Search', 'aria-label': 'Search the community', oninput: () => find() })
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
        h('label', { className: 'store-search', html: icon('search') }, search),
        h('div', { className: 'store-kinds', role: 'group', 'aria-label': 'Show' }, ...kinds.map((k) => k.button)),
        list, none))))

  /** Copies an item into the game, fitted to it, and gives the names of what was added. */
  const add = async (contents: ItemContents) => {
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
    await project.addFiles(new Map([...art.filter((f): f is [string, Uint8Array] => f[1] !== null), ...fitted.files]), fitted.settings)
    return fitted.names
  }

  // --- Playing a song -------------------------------------------------------------

  const player = new MusicPlayer()
  /** The button of what plays: pressed again, it stops. */
  let playing: HTMLButtonElement | null = null
  const stop = () => {
    player.stop()
    playing?.setAttribute('aria-pressed', 'false')
    playing = null
  }
  const songButton = (name: string, song: Song, own: ReadonlyMap<string, Instrument>) => {
    const button = h('button', { type: 'button', className: 'small', title: `Play ${name}`, 'aria-pressed': 'false', html: icon('play'), onclick: async () => {
      const again = playing === button
      stop()
      if (again) return
      playing = button
      button.setAttribute('aria-pressed', 'true')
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
      ...[...effects].map(([name, sound]) => h('button', { type: 'button', className: 'small', title: `Play ${name}`, html: icon('play'), onclick: () => {
        stop()
        sounds.listen(sound)
      } }, name)),
      ...filesIn(item, [SHADERS_DIR, ...CODE_FOLDERS]).map((f) => h('button', { type: 'button', className: 'small', title: `Read ${f}`, html: icon('code'), onclick: () =>
        void openDialog(f, h('pre', { className: 'store-code' }, new TextDecoder().decode(files.get(f))), [{ label: 'Close', value: 'ok' }], undefined, 'store-code-dialog'),
      }, f.replace(/^[^/]+\//, '').replace(/\.[^.]+$/, ''))),
    ]
    if (buttons.length) out.push(h('div', { className: 'store-sounds' }, ...buttons))
    return out
  }

  const card = (item: StoreItem) => {
    const body = h('div', { className: 'store-contents' })
    const button = h('button', { type: 'button', className: 'primary', disabled: true, 'aria-label': `Add ${item.title}` }, 'Add')
    const el = h('article', { className: 'store-item' },
      body,
      h('div', { className: 'store-about' },
        h('div', {},
          h('h2', {}, item.title),
          h('p', { className: 'muted' }, `${item.author} · `, h('a', { href: LICENSES[item.license].url, target: '_blank', rel: 'noreferrer' }, LICENSES[item.license].name))),
        button))
    readItem(item, project.settings.tileSize, read, (name, files) => project.spriteFrom(name, files)).then((contents) => {
      body.append(...preview(contents))
      button.disabled = false
      button.addEventListener('click', async () => {
        button.disabled = true
        try {
          toast(`Added: ${(await add(contents)).join(', ')}.`)
        } catch (err) {
          toast(`Could not add “${item.title}”: ${(err as Error).message}.`)
        }
        button.disabled = false
      })
    }).catch((err: Error) => body.replaceChildren(h('p', { className: 'muted' }, `This item cannot be added: ${err.message}.`)))
    return el
  }

  /** Counts the times the page opened: an answer to an older one is not shown. */
  let opened = 0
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
    cards = items.map((item) => ({ item, el: card(item) }))
    list.replaceChildren(...(cards.length ? cards.map((c) => c.el) : [h('p', { className: 'muted' }, message)]))
    find()
    requestAnimationFrame((t) => run(t, now))
  })
}
