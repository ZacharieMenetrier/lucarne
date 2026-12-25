// The Community page (#store): assets with details and downloads, and games made with Lucarne,
// each a picture and a link to where it is played. Submit sends the game's own things there
// (submit.ts). The store is online (`STORE`) or served by `lucarne dev --local-store` (server/store.mjs).

import { Autosave } from '../autosave'
import { openCode } from '../code/codelinks'
import { h, openDialog, textField, toast } from '../dialog'
import { icon } from '../icons'
import { fontSample } from '../font'
import { createEditorSwitch, createMenu, onPage } from '../menu'
import { isBuiltIn } from '../music/instruments'
import type { MusicPage } from '../music/musicpage'
import { MusicPlayer } from '../music/musicplayer'
import type { App } from '../pixels/app'
import type { Project } from '../project'
import type { Session } from '../session'
import type { SoundsPage } from '../sounds/sfxpage'
import { isFont, isTileset, shownName, type Sprite } from '../sprite'
import { makeThumb } from '../thumbs'
import { toImageData } from '../png'
import type { WorldPage } from '../world/worldpage'
import { serializeSettings, type GameSettings } from '../../../runtime/game'
import { RATE, decodeWav, instrument, parseInstrumentFile, renderNote, songSteps, stepSeconds, type Instrument, type InstrumentFile, type Song } from '../../../runtime/sound/sound'
import { drawnSeconds } from '../../../runtime/sound/sfx'
import { ACTORS_DIR, FONTS_DIR, INSTRUMENTS_DIR, MAPS_DIR, SERVICES_DIR, SHADERS_DIR, SONGS_DIR, SOUNDS_DIR, SPRITES_DIR, TEXT_EXTENSION, TILES_DIR, classFile, withoutGroup } from '../../../server/layout.mjs'
import { CODE_FOLDERS, GAMES_DIR, ITEMS_DIR, KINDS, LICENSES, THUMBNAIL_FILE, gameSite, hasCode, kindsIn } from '../../../server/storeformat.mjs'
import { mapPicture } from './mapart'
import { ball, releaseShaders, shaderPicture, type ShaderPicture } from './shaderart'
import { SORTS, filesIn, fitItem, isFound, isGameFound, mainFile, matchColors, parseGames, parseIndex, parseNews, readItem, recolored, sortItems, topAuthors, type FittedItem, type ItemContents, type NewsPost, type Sort, type StoreGame, type StoreItem, isOnlyCode, withoutCode } from './store'
import { submitToStore } from './submit'
import { NEWS_PATH } from '../../../server/storenews.mjs'

/** The pages that show what an item added: Show, after Add. */
export interface StorePages {
  app: App
  world: WorldPage
  music: MusicPage
  sounds: SoundsPage
}

/** How much Home shows: the newest assets and games, the latest release's changes (all are
 *  on GitHub), and the makers with the most. */
const NEWEST_ASSETS_ON_HOME = 4
const NEWEST_GAMES_ON_HOME = 3
const CHANGES_ON_HOME = 2
const MAKERS_ON_HOME = 8
/** Lucarne's flame, as drawn in the Hub. */
const LUCARNE_FLAME = `<svg viewBox="52 2 42 47" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <path id="store-flame-shape" transform="translate(73 47) scale(1.27 1) translate(-73 -47)" d="M77 4C73 12 88 19 88 32a15 15 0 0 1-30 0C58 20 70 15 77 4Z"/>
    <clipPath id="store-flame-clip"><use href="#store-flame-shape"/></clipPath>
    <filter id="store-flame-glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="5.5"/></filter>
  </defs>
  <use href="#store-flame-shape" fill="#E8505E"/>
  <g clip-path="url(#store-flame-clip)"><circle cx="73" cy="36.5" r="13" fill="#FFE45C" filter="url(#store-flame-glow)"/></g>
  <circle cx="73" cy="36.5" r="5.5" fill="#FFD23F"/>
</svg>`
/** The community's Discord, on Home. */
const DISCORD = 'https://discord.gg/y462yxMGdr'
/** Discord's mark, beside the link to it (their brand asks for it as it is). */
const DISCORD_LOGO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.44.87-.61 1.25a18.27 18.27 0 0 0-5.49 0 12.64 12.64 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.89 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-1.99a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13l.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.07 0a.07.07 0 0 1 .08.01l.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.77 1.36 1.22 1.99a.08.08 0 0 0 .08.03 19.84 19.84 0 0 0 6-3.03.08.08 0 0 0 .03-.05c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.15-1.08-2.15-2.42 0-1.33.95-2.42 2.15-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z"/></svg>'
/** Of what an item adds, Show opens the first kind in this order. */
const SHOWN_FIRST = [MAPS_DIR, SPRITES_DIR, TILES_DIR, FONTS_DIR, SONGS_DIR, SOUNDS_DIR, ...CODE_FOLDERS, SHADERS_DIR]

export function buildStorePage(url: string, project: Project, session: Session, pages: StorePages) {
  const { music, sounds } = pages
  const read = async (path: string) => {
    const res = await fetch(`${url}/${path}`, { cache: 'no-store' })
    if (!res.ok) throw new Error((await res.text()) || `error ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  }

  const list = h('div', { className: 'store-items store-asset-items' })
  /** Home's widgets, made again each time the page opens (`fillHome`). */
  const home = h('div', { className: 'store-home' })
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
  /** Only the items of this author, chosen by pressing a card's author: null for everyone's. */
  let author: string | null = null
  const isShown = (item: StoreItem, f: (typeof FILTERS)[number], query: string) =>
    isFound(item, query, f.folders) && (!f.packs || kindsIn(item.files) >= 2) && (author === null || item.author === author)
  const byAuthor = h('button', { type: 'button', className: 'store-author-filter', hidden: true, 'aria-pressed': 'true', onclick: () => showAuthor(null) })
  const showAuthor = (name: string | null) => {
    author = name
    byAuthor.hidden = name === null
    byAuthor.replaceChildren(...(name === null ? [] : [`by ${name}`, h('span', { html: icon('close') })]))
    byAuthor.title = name === null ? '' : `Show everyone's`
    find()
    if (name !== null) showTab('assets')
  }
  // Home is what is new (news, the newest assets, who makes them); Assets is every item, to
  // search; Games, what has been made with Lucarne. Home first: the page is a place to come back
  // to, not only a shop.
  const TABS = { home: 'Home', assets: 'Assets', games: 'Games' } as const
  let tab: keyof typeof TABS = 'home'
  const tabButtons = (Object.keys(TABS) as (keyof typeof TABS)[]).map((t) =>
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(t === tab), onclick: () => showTab(t) }, TABS[t]))
  const showTab = (t: keyof typeof TABS) => {
    tab = t
    tabButtons.forEach((b, i) => b.setAttribute('aria-selected', String(Object.keys(TABS)[i] === t)))
    home.hidden = t !== 'home'
    assets.hidden = t !== 'assets'
    games.hidden = t !== 'games'
    submit.hidden = t !== 'assets'
    home.closest('.page-body')?.scrollTo({ top: 0 })
  }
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
  const assets = h('div', { className: 'store-assets', hidden: true },
    h('div', { className: 'store-find' }, h('label', { className: 'store-search', html: icon('search') }, search), sort),
    h('div', { className: 'store-kinds', role: 'group', 'aria-label': 'Show' }, ...kinds.map((k) => k.button), byAuthor),
    list, none)
  // Games are found and ordered as the assets are, with a search and an order of their own: each
  // tab keeps what was looked for in it.
  const gameList = h('div', { className: 'store-items store-games' })
  const noGame = h('p', { className: 'muted store-none', hidden: true }, 'Nothing found.')
  /** The games' cards, with their games: the search hides some. */
  let gameCards: { item: StoreGame; el: HTMLElement }[] = []
  const findGames = () => {
    for (const { item, el } of gameCards) el.hidden = !isGameFound(item, gameSearch.value)
    noGame.hidden = !gameCards.length || gameCards.some(({ el }) => !el.hidden)
  }
  const gameSearch = textField({ type: 'search', placeholder: 'Search', 'aria-label': 'Search the games', oninput: () => findGames() })
  const gameSort = h('select', { className: 'card-select store-sort', 'aria-label': 'Order', onchange: () => {
    if (gameCards.length) gameList.replaceChildren(...sortItems(gameCards, gameSort.value as Sort).map((c) => c.el))
  } }, ...Object.entries(SORTS).map(([value, label]) => h('option', { value }, label)))
  const games = h('div', { className: 'store-assets', hidden: true },
    h('div', { className: 'store-find' }, h('label', { className: 'store-search', html: icon('search') }, gameSearch), gameSort),
    gameList, noGame)
  // Laid out as a web page, not as an editor: what is here is others', to browse. Submit sends
  // one's own asset, so it is by the title, away from the search, and on Assets only: games are
  // added in the store's repository.
  const submit = h('button', { type: 'button', hidden: true, onclick: () => submitToStore() }, 'Submit your own…')
  document.body.append(h('div', { id: 'store-page' },
    h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('h1', {}, 'Community')),
    h('main', { className: 'page-body' },
      h('div', { className: 'store-column' },
        h('div', { className: 'store-head' },
          h('div', { className: 'store-tabs', role: 'tablist', 'aria-label': 'Community' }, ...tabButtons),
          submit),
        home,
        assets,
        games))))

  /** Copies an item into the game, fitted to it: gives what was added, the files written, and the
   * settings from before when it changed them, for Undo. */
  const add = async (contents: ItemContents): Promise<{ fitted: FittedItem; written: Map<string, Uint8Array>; before: GameSettings | null }> => {
    // Written over nothing: what the pages hold is saved first, and what is there is read now.
    await session.saveAll()
    if (Autosave.anyFailed()) throw new Error('some changes of the game could not be saved')
    // Online, the scripts stay behind: the rest of the item comes (decisions/store.md).
    if (hasCode(contents.item.files) && project.storage.kind !== 'server') {
      if (isOnlyCode(contents.item.files)) throw new Error('it is only scripts, which need the desktop app or `lucarne dev`')
      contents = withoutCode(contents)
    }
    const dirs = [...new Set(contents.item.files.filter((f) => f.includes('/')).map((f) => f.slice(0, f.lastIndexOf('/'))))]
    const there = new Set((await Promise.all(dirs.map(async (dir) => (await project.storage.list(dir)).map((f) => withoutGroup(`${dir}/${f}`).replace(/\..*$/, ''))))).flat())
    // An actor or a service goes by its file's name, whatever folder the game keeps it in.
    if (hasCode(contents.item.files)) for (const path of ((await (await fetch('/__lucarne/code', { cache: 'no-store' })).json()) as { files: string[] }).files) {
      const file = classFile(path)
      if (file) there.add(`${file.kind === 'actor' ? ACTORS_DIR : SERVICES_DIR}/${file.name}`)
    }
    const maps = [...(await project.maps.loadAll()).values()].map((m) => {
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
        const now = await project.storage.read(project.fileOf(path))
        if (now && !sameBytes(now, data)) throw new Error(`${path} was changed since`)
      }
      if (fitted.settings && serializeSettings(project.settings) !== serializeSettings(fitted.settings)) throw new Error("the game's settings were changed since")
      await project.removeFiles(written.keys(), before)
      toast(`Took out “${item.title}”.`)
    } catch (err) {
      toast(`Could not take out “${item.title}”: ${(err as Error).message}.`)
    }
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

  // --- Audio previews -------------------------------------------------------------

  const player = new MusicPlayer()
  let playing: { button: HTMLButtonElement; name: string } | null = null
  const showPlaying = ({ button, name }: NonNullable<typeof playing>, on: boolean) => {
    button.setAttribute('aria-pressed', String(on))
    button.querySelector('svg')!.outerHTML = icon(on ? 'stop' : 'play')
    button.title = `${on ? 'Stop' : 'Play'} ${name}`
  }
  const stop = () => {
    player.stop()
    sounds.stop()
    if (playing) showPlaying(playing, false)
    playing = null
  }
  const audioButton = (name: string, seconds: number, play?: (active: () => boolean, ended: () => void) => void | Promise<void>) => {
    const rounded = Math.round(seconds)
    const duration = seconds < 10 ? `${seconds.toFixed(2)} s` : `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`
    const button = h('button', {
      type: 'button', className: 'store-audio-row', disabled: !play, title: `Play ${name}`,
      'aria-label': `Preview ${name}`, 'aria-description': `Duration ${duration}`, 'aria-pressed': 'false',
      onclick: async () => {
        const again = playing?.button === button
        stop()
        if (again || !play) return
        const current = { button, name }
        playing = current
        showPlaying(current, true)
        const active = () => playing === current
        try {
          await play(active, () => { if (active()) stop() })
        } catch (err) {
          if (!active()) return
          stop()
          toast(`Could not play “${name}”: ${(err as Error).message}.`)
        }
      },
    },
    h('span', { className: 'store-audio-control', html: icon('play') }),
    h('span', { className: 'store-card-line store-audio-name' }, name),
    h('time', { className: 'store-audio-duration muted', dateTime: `PT${seconds}S` }, duration))
    return button
  }
  const songButton = (name: string, song: Song, own: ReadonlyMap<string, Instrument>) =>
    audioButton(name, songSteps(song) * stepSeconds(song.tempo), async (active) => {
      // Safari lets sound start only from the press itself, not after the wait.
      player.audio()
      await music.readInstruments()
      if (active()) player.play(song, (n) => own.get(n) ?? music.instruments.get(n), 0)
    })
  const clipButton = (name: string, data: Float32Array | null) =>
    audioButton(name, (data?.length ?? 0) / RATE, data?.length ? (_, ended) => sounds.listen(data, ended) : undefined)

  /**
   * A picture from the asset details, large, in a dialog: copied from its canvas at every frame,
   * so what moves there (frames, a shader) moves here too, at the largest whole scale that fits.
   */
  const enlarge = (source: HTMLCanvasElement) => {
    const scale = Math.max(1, Math.floor(Math.min((innerWidth - 96) / source.width, (innerHeight * 0.7) / source.height)))
    const big = h('canvas', { className: 'thumb store-big', width: source.width, height: source.height })
    big.style.width = `${source.width * scale}px`
    big.style.height = `${source.height * scale}px`
    const ctx = big.getContext('2d')!
    let open = true
    const copy = () => {
      if (!open) return
      ctx.clearRect(0, 0, big.width, big.height)
      ctx.drawImage(source, 0, 0)
      requestAnimationFrame(copy)
    }
    copy()
    void openDialog(source.title || 'Picture', h('div', { className: 'store-big-frame' }, big), [{ label: 'Close', value: 'ok' }], undefined, 'store-big-dialog').then(() => (open = false))
  }

  // --- Cards ----------------------------------------------------------------------

  /** Draws the current frame of an animated sprite in the asset details. */
  const frameByFrame = (canvas: HTMLCanvasElement, s: Sprite): ShaderPicture => {
    const images = s.frames.map(toImageData)
    const ends: number[] = []
    let total = 0
    for (const f of s.meta.frames) ends.push((total += f.duration))
    let shown = 0
    return {
      canvas,
      draw(time) {
        const at = (time * 1000) % total
        const i = Math.max(0, ends.findIndex((end) => at < end))
        if (i === shown) return
        shown = i
        canvas.getContext('2d')!.putImageData(images[i], 0, 0)
      },
    }
  }

  /** The pictures and controls in an asset's details, grouped by the folder they come from. */
  const partsOf = ({ item, files, maps, songs, sounds: effects, settings }: ItemContents, fitted: readonly Sprite[], running: ShaderPicture[]): Part[] => {
    const out: Part[] = []
    const t = project.settings.tileSize
    const byName = new Map(fitted.map((s) => [s.name, s]))
    for (const m of maps) {
      const width = m.width * t * wholeScale(m.width * t, m.height * t, BIG.map)
      out.push({ folder: MAPS_DIR, picture: mapPicture(m, byName, t, settings, width) })
    }
    // A font writes a line, large enough to read; its whole sheet comes after, to open.
    for (const s of fitted.filter((s) => isFont(s.name))) {
      const sample = fontSample(s.frames[0], s.meta.characters)
      sample.title = shownName(s.name)
      out.push({ folder: FONTS_DIR, picture: sample })
    }
    for (const s of fitted) {
      const folder = isFont(s.name) ? FONTS_DIR : isTileset(s.name) ? TILES_DIR : SPRITES_DIR
      const { width, height } = s.frames[0]
      const box = folder === TILES_DIR ? BIG.tiles : BIG.art
      const picture = makeThumb(s.frames[0], Math.max(width, height) * wholeScale(width, height, box))
      picture.title = shownName(s.name)
      if (s.frames.length > 1) running.push(frameByFrame(picture, s))
      out.push({ folder, picture })
    }
    // On the item's own art, as it is likely made for it.
    const under = fitted.find((s) => !isFont(s.name) && !isTileset(s.name))?.frames[0] ?? ball()
    for (const f of filesIn(item, [SHADERS_DIR])) {
      const shown = shaderPicture(f.slice(SHADERS_DIR.length + 1, -'.glsl'.length), new TextDecoder().decode(files.get(f)), under, { colors: project.palette, shadows: project.shadows })
      if (!shown) continue
      running.push(shown)
      shown.canvas.style.width = `${under.width * wholeScale(under.width, under.height, BIG.art)}px`
      out.push({ folder: SHADERS_DIR, picture: shown.canvas })
    }

    const own = new Map(filesIn(item, [INSTRUMENTS_DIR]).filter((f) => f.endsWith('.wav')).map((f) => {
      const json = files.get(f.replace(/wav$/, 'json'))
      const { note, volume, loop }: InstrumentFile = json ? parseInstrumentFile(new TextDecoder().decode(json)) : { note: null }
      return [f.slice(INSTRUMENTS_DIR.length + 1, -4), instrument(decodeWav(files.get(f)!).data, note, volume, loop)] as const
    }))
    for (const [name, song] of songs) out.push({ folder: SONGS_DIR, button: songButton(name, song, own) })
    // An instrument is heard once at its recorded pitch and length.
    for (const [name, i] of own) {
      out.push({ folder: INSTRUMENTS_DIR, button: clipButton(name, renderNote(i, i.note, i.data.length / RATE, RATE)) })
    }
    for (const [name, sound] of effects) {
      const seconds = drawnSeconds(sound)
      out.push({ folder: SOUNDS_DIR, button: audioButton(name, seconds, seconds ? (_, ended) => sounds.hear(sound, own, ended) : undefined) })
    }
    for (const f of filesIn(item, [SHADERS_DIR, ...CODE_FOLDERS])) {
      const name = f.slice(f.indexOf('/') + 1)
      out.push({ folder: f.slice(0, f.indexOf('/')), button: h('button', { type: 'button', className: 'small', title: `Read ${f}`, html: icon('code'), onclick: () =>
        void openDialog(f, h('pre', { className: 'store-code' }, new TextDecoder().decode(files.get(f))), [{ label: 'Close', value: 'ok' }], undefined, 'store-code-dialog'),
      }, f.endsWith(TEXT_EXTENSION) ? name : name.replace(/\.[^.]+$/, '')) })
    }
    return out
  }

  /** An asset's full description, license, contents, and Download. */
  const details = async (contents: ItemContents, about: (Node | string)[], canDownload: boolean) => {
    const running: ShaderPicture[] = []
    const parts = partsOf(contents, recolored(contents.art, matchColors(contents.art, project.palette)), running)
    // Each kind has a grid of pictures, with maps and fonts on their own rows. Sounds and
    // code are buttons under the pictures.
    const kinds = KINDS.flatMap((k) => {
      const of = parts.filter((p) => k.folders.includes(p.folder))
      if (!of.length) return []
      const tiles = of.flatMap(({ folder, picture }) => {
        if (!picture) return []
        return [h('figure', { className: WIDE.includes(folder) ? 'store-tile store-tile-wide' : 'store-tile' },
          h('button', { type: 'button', className: 'store-cover', 'aria-label': `Enlarge ${picture.title}`, onclick: () => enlarge(picture) }, picture),
          h('figcaption', { className: 'store-card-line muted', title: picture.title }, picture.title))]
      })
      const buttons = of.flatMap((p) => p.button ?? [])
      const audio = k.folders.includes(SONGS_DIR) || k.folders.includes(SOUNDS_DIR)
      // A font's line and its sheet are one font; a shader's picture and its code, one shader.
      const count = audio ? buttons.length : new Set(of.map((p) => p.picture?.title ?? p.button!.textContent)).size
      const controls = audio
        ? h('ul', { className: 'store-audio-list' }, ...buttons.map((button) => h('li', {}, button)))
        : h('div', { className: 'store-detail-buttons' }, ...buttons)
      return [h('section', { className: 'store-detail-kind' },
        h('h3', {}, k.label, h('span', { className: 'store-count' }, String(count))),
        tiles.length ? h('div', { className: 'store-tiles' }, ...tiles) : '',
        buttons.length ? controls : '')]
    })
    const body = h('div', { className: 'store-detail', tabIndex: -1, autofocus: true },
      h('header', { className: 'store-detail-about' }, ...about), ...kinds)
    const dialog = openDialog(contents.item.title, body, [
      { label: 'Close', value: 'cancel' },
      ...(canDownload ? [{ label: 'Download', value: 'download', kind: 'primary' as const }] : []),
    ], undefined, 'store-detail-dialog')
    const draw = (ms: number) => {
      if (!body.isConnected) return
      for (const { canvas, draw } of running) {
        const { top, bottom, height } = canvas.getBoundingClientRect()
        if (height && bottom > 0 && top < innerHeight) draw(ms / 1000)
      }
      requestAnimationFrame(draw)
    }
    if (running.length) requestAnimationFrame(draw)
    return (await dialog.finally(stop)) === 'download'
  }

  /** What the details of an item with scripts say online, where scripts cannot come. */
  const SCRIPTS_LEFT = 'Its scripts need the desktop app: here, the rest comes without them.'
  const SCRIPTS_ONLY = 'Scripts only: they need the desktop app or `lucarne dev`.'

  let openingAsset = false

  const previewCard = (
    { title, description }: Pick<StoreItem, 'title' | 'description'>,
    open: HTMLButtonElement | HTMLAnchorElement,
    cover: HTMLElement,
    author: HTMLElement,
  ) => {
    open.classList.add('store-title')
    open.append(cover, h('span', { className: 'store-card-line', title }, title))
    return h('article', { className: 'store-card' },
      h('h2', {}, open),
      h('p', { className: 'store-card-line muted', title: description || undefined }, description),
      h('p', {}, author))
  }

  const card = (item: StoreItem) => {
    const scripts = project.storage.kind !== 'server' && hasCode(item.files)
    const onlyScripts = scripts && isOnlyCode(item.files)
    const title = h('button', { type: 'button', onclick: () => void open() })
    const cover = h('span', { className: 'store-cover store-asset-cover' })
    const showMissingPreview = () => {
      const label = 'Preview unavailable'
      title.setAttribute('aria-description', label)
      cover.replaceChildren(h('span', { className: 'store-missing-preview', title: label, html: icon('imageOff') }))
    }
    if (item.thumbnail === true) {
      cover.append(h('img', {
        src: `${url}/${ITEMS_DIR}/${item.name}/${THUMBNAIL_FILE}`,
        alt: '',
        loading: 'lazy',
        onerror: showMissingPreview,
      }))
    } else {
      showMissingPreview()
    }
    const el = previewCard(item,
      title,
      cover,
      h('button', { type: 'button', className: 'store-author store-card-line muted', title: `All by ${item.author}`, onclick: () => showAuthor(item.author) }, item.author))

    /** Copies it into the game, and says what came, with Show and Undo. */
    const download = async (contents: ItemContents) => {
      try {
        const added = await add(contents)
        const left = hasCode(item.files) && project.storage.kind !== 'server' ? ' Its scripts stayed behind: they need the desktop app or `lucarne dev`.' : ''
        const shown = added.fitted.bases.filter((base) => !hasCode([base]) || added.written.has(mainFile(base)))
        toast(`Downloaded “${item.title}”: ${added.fitted.names.join(', ')}.${left}`, [
          ...(show(shown, false) ? [{ label: 'Show', run: () => void show(shown) }] : []),
          { label: 'Undo', run: () => void undo(item, added) },
        ])
      } catch (err) {
        toast(`Could not download “${item.title}”: ${(err as Error).message}.`)
      }
    }
    let contents: ItemContents | undefined
    const open = async () => {
      if (openingAsset) return
      openingAsset = true
      try {
        contents ??= await readItem(item, project.settings.tileSize, read, (name, files) => project.spriteFrom(name, files))
        if (!el.getClientRects().length) return
        const license = LICENSES[item.license]
        const about = [
          item.description ? h('p', { className: 'muted' }, item.description) : '',
          scripts ? h('p', { className: 'store-scripts' }, onlyScripts ? SCRIPTS_ONLY : SCRIPTS_LEFT) : '',
          h('p', { className: 'muted' }, `by ${item.author} · `,
            h('a', { href: license.url, target: '_blank', rel: 'noreferrer' }, license.name)),
        ]
        if (await details(contents, about, !onlyScripts)) await download(contents)
      } catch (err) {
        toast(`Could not open “${item.title}”: ${(err as Error).message}.`)
      } finally {
        releaseShaders()
        openingAsset = false
      }
    }
    return { item, el }
  }

  // --- Games ----------------------------------------------------------------------

  /** One link for the picture and title of a game, leading to where it is played. */
  const gameCard = (game: StoreGame) => {
    const byline = `${game.author} · ${gameSite(game.url)}`
    return previewCard(game,
      h('a', { href: game.url, target: '_blank', rel: 'noreferrer', 'aria-label': `Play “${game.title}”` }),
      h('img', { className: 'store-cover', src: `${url}/${GAMES_DIR}/${game.name}.png`, alt: '', loading: 'lazy' }),
      h('span', { className: 'store-card-line muted', title: byline }, byline))
  }

  /** What there is to say when there are no games: where to show one, or why none could be read. */
  const noGames = (message: string | null) => message === null
    ? h('p', { className: 'muted' }, 'No games yet. Made one with Lucarne? Show it on ', h('a', { href: DISCORD, target: '_blank', rel: 'noreferrer' }, 'the Discord'), '.')
    : h('p', { className: 'muted' }, message)

  /** The games, in the order chosen, or what there is to say when there are none. */
  const fillGames = (list: StoreGame[], message: string | null) => {
    gameCards = list.map((item) => ({ item, el: gameCard(item) }))
    gameList.replaceChildren(...(gameCards.length ? sortItems(gameCards, gameSort.value as Sort).map((c) => c.el) : [noGames(message)]))
    findGames()
  }

  // --- Home -----------------------------------------------------------------------

  /** What is new in Lucarne, at the top of Home: its latest release, filled when it is read. */
  const latest = h('div', { className: 'store-latest-text' })
  const discord = h('div', { className: 'store-discord-cta' },
    h('a', { className: 'store-discord', href: DISCORD, target: '_blank', rel: 'noreferrer', html: DISCORD_LOGO }, 'Discord'),
    h('p', { className: 'muted' }, 'Join the Lucarne community.'))
  /** The releases before it, under the newest assets. */
  const earlier = h('section', { className: 'store-widget store-earlier', hidden: true })
  const when = (date: number) => h('time', { className: 'muted', dateTime: new Date(date * 1000).toISOString() },
    new Date(date * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }))
  const onGitHub = (release: NewsPost, text: string) => h('a', { className: 'store-more', href: release.url, target: '_blank', rel: 'noreferrer' }, text)

  /** Shows the releases, or, when they could not be read, what the page is. */
  const showNews = (news: NewsPost[] | null) => {
    const [last, ...before] = news ?? []
    if (!last) {
      latest.replaceChildren(
        h('h2', {}, 'Made with Lucarne, shared for your games'),
        h('p', { className: 'muted' }, 'Art, maps, music, sounds and shaders by others: download one into your game, then make it yours.'))
    } else {
      const shown = last.changes.slice(0, CHANGES_ON_HOME)
      latest.replaceChildren(
        h('h2', {}, last.title, ' ', when(last.date)),
        shown.length ? h('ul', { className: 'store-changes' }, ...shown.map((c) => h('li', { title: c }, h('span', {}, c)))) : '',
        onGitHub(last, last.changes.length > shown.length ? `All ${last.changes.length} changes on GitHub` : 'On GitHub'))
    }
    earlier.hidden = !before.length
    earlier.replaceChildren(h('h2', {}, 'Earlier releases'), ...before.map((r) => h('a', { className: 'store-release', href: r.url, target: '_blank', rel: 'noreferrer' },
      h('span', {}, h('strong', {}, r.title), ' ', when(r.date)),
      h('span', { className: 'muted' }, r.changes[0] ?? '', r.changes.length > 1 ? ` and ${r.changes.length - 1} more` : ''))))
  }

  // Top to bottom: what is new in Lucarne and where to talk of it, what is new to take and to play
  // (the store lists its games newest first, as its items), then the
  // releases before and who makes the most.
  const fillHome = (items: StoreItem[], message: string, gameList: StoreGame[], gameMessage: string | null) => {
    const homeCards = items.slice(0, NEWEST_ASSETS_ON_HOME).map(card)
    const makers = topAuthors(items).slice(0, MAKERS_ON_HOME)
    home.replaceChildren(
      h('div', { className: 'store-home-top' },
        h('section', { className: 'store-panel' },
          h('p', { className: 'store-label' },
            h('span', { className: 'store-panel-flame', 'aria-hidden': 'true', html: LUCARNE_FLAME }),
            "What's new"),
          latest),
        discord),
      h('section', { className: 'store-widget' },
        h('div', { className: 'store-widget-head' }, h('h2', {}, 'Newest assets'),
          items.length ? h('button', { type: 'button', className: 'store-more', onclick: () => showTab('assets') }, `All ${items.length} assets`) : ''),
        items.length ? h('div', { className: 'store-items store-asset-items' }, ...homeCards.map((c) => c.el)) : h('p', { className: 'muted' }, message)),
      h('section', { className: 'store-widget' },
        h('div', { className: 'store-widget-head' }, h('h2', {}, 'Newest games'),
          gameList.length ? h('button', { type: 'button', className: 'store-more', onclick: () => showTab('games') }, `All ${gameList.length} ${gameList.length === 1 ? 'game' : 'games'}`) : ''),
        gameList.length ? h('div', { className: 'store-items store-games' }, ...gameList.slice(0, NEWEST_GAMES_ON_HOME).map(gameCard)) : noGames(gameMessage)),
      h('div', { className: 'store-home-lower' },
        earlier,
        makers.length ? h('section', { className: 'store-widget' }, h('h2', {}, 'Top makers'),
          h('ol', { className: 'store-makers' }, ...makers.map(({ author: name, count }) => h('li', {},
            h('button', { type: 'button', title: `All by ${name}`, onclick: () => showAuthor(name) }, h('span', {}, name), h('span', { className: 'muted' }, `${count} ${count === 1 ? 'asset' : 'assets'}`)))))) : ''))
  }

  /** Counts the times the page opened: an answer to an older one is not shown. */
  let opened = 0
  // Read again each time it opens: the store, and the palette its art is shown in, may have changed.
  onPage(async (page) => {
    stop()
    if (page !== 'store') return
    const now = ++opened
    let items: StoreItem[] = []
    let shown: StoreGame[] = []
    let message = 'Nothing shared yet.'
    let failed = false
    try {
      const index = new TextDecoder().decode(await read('index.json'))
      items = parseIndex(index)
      shown = parseGames(index)
    } catch (err) {
      message = `The community page could not be read: ${(err as Error).message}`
      failed = true
    }
    if (now !== opened) return
    cards = items.map(card)
    list.replaceChildren(...(cards.length ? sortItems(cards, sort.value as Sort).map((c) => c.el) : [h('p', { className: 'muted' }, message)]))
    fillHome(items, message, shown, failed ? message : null)
    fillGames(shown, failed ? message : null)
    // Read apart from the items, which do not wait for GitHub: until then, and without them, the
    // top of Home says what the page is.
    showNews(null)
    read(NEWS_PATH.slice(1)).then((data) => now === opened && showNews(parseNews(new TextDecoder().decode(data))), () => {})
    find()
  })
}

/** Preview bounds in CSS pixels. Each picture uses the largest whole scale that fits. */
const BIG = { art: { width: 480, height: 160 }, tiles: { width: 256, height: 192 }, map: { width: 720, height: 360 } }

/** Which previews get a row of their own in an item's details. */
const WIDE: readonly string[] = [MAPS_DIR, FONTS_DIR]

/** The largest whole scale at which `width`×`height` fits in `box`, 1 at least. */
function wholeScale(width: number, height: number, box: { width: number; height: number }) {
  return Math.max(1, Math.floor(Math.min(box.width / width, box.height / height)))
}

/** One thing an item holds (`partsOf`), of `folder` (sprites, songs…): a picture or a button. */
interface Part {
  folder: string
  picture?: HTMLCanvasElement
  button?: HTMLButtonElement
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((x, i) => x === b[i])
}
