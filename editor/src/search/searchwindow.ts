// ⌘P, on every page: the search over everything in the game, whatever its kind, each thing on a
// row with a small picture of it (previews.ts). What it finds, and in which order, is search.ts.
//
// One field and one list: the arrows choose, Enter or a click opens the thing on its own page,
// Esc closes. With nothing typed, everything is there, the things opened last first, without the
// one open now: ⌘P then Enter goes back and forth between two things.

import { openCode } from '../code/codelinks'
import type { CodePage } from '../code/codepage'
import { h, textField } from '../dialog'
import { fontSample } from '../font'
import { icon } from '../icons'
import { currentPage } from '../menu'
import type { MusicPage } from '../music/musicpage'
import type { App } from '../pixels/app'
import { boardBase, mapBase, songBase, soundBase, type Project } from '../project'
import type { SoundsPage } from '../sounds/sfxpage'
import type { TextsPage } from '../texts/textspage'
import { fontKey, tilesetKey, type Sprite } from '../sprite'
import { ball, releaseShaders, shaderPicture } from '../store/shaderart'
import type { ActorPicture } from '../world/actortypes'
import type { WorldPage } from '../world/worldpage'
import { INSTRUMENTS_DIR } from '../../../server/layout.mjs'
import { decodeWav } from '../../../runtime/sound/sound'
import { artPreview, fitted, isBlank, mapPreview, songPreview, spritePreview, textPreview, tilesetPreview, wavePreview } from './previews'
import { opened, search, textPath, thingAt, withWords, type Thing } from './search'

/** The pages: what each holds is searched, and opened there. */
export interface Pages {
  app: App
  world: WorldPage
  music: MusicPage
  sounds: SoundsPage
  texts: TextsPage
  /** Null without the server: there are no source files, and nothing to open them. */
  code: CodePage | null
}

const instrumentFile = (name: string) => `${INSTRUMENTS_DIR}/${name}.wav`

/** A sprite's, tileset's or font's name on the board. */
const boardName = ({ kind, name }: Thing) => (kind === 'tileset' ? tilesetKey(name) : kind === 'font' ? fontKey(name) : name)

/** Opens the search, as ⌘P does: a list's magnifier. */
export let openSearch: (() => void) | null = null

/** Listens for ⌘P on every page, but while a game plays (its keys are its own). */
export function enableSearch(project: Project, pages: Pages) {
  const { app, world, music, sounds, texts, code } = pages

  /** Everything in the game the pages hold now, by file. */
  const files = () => [
    ...[...app.editor.sprites.keys()].map((name) => `${boardBase(name)}.png`),
    ...[...world.world.maps.keys()].map((name) => `${mapBase(name)}.json`),
    ...[...music.songs.keys()].map((name) => `${songBase(name)}.json`),
    ...[...sounds.own.keys()].map((name) => `${soundBase(name)}.json`),
    ...(code?.paths() ?? []),
  ]

  /** The file open on the page shown, if any. */
  const openNow = (): string | null => {
    const at = (base: (name: string) => string, name: string | null, ending: string) => name && `${base(name)}.${ending}`
    switch (currentPage()) {
      case 'editor': return at(boardBase, app.editor.active, 'png')
      case 'world': return at(mapBase, world.world.active, 'json')
      case 'music': return at(songBase, music.editor.name, 'json')
      case 'sounds': return at(soundBase, sounds.editor.name, 'json')
      case 'code': return code?.shownPath ?? null
      default: return null
    }
  }

  const open = (thing: Thing) => {
    switch (thing.kind) {
      case 'sprite':
      case 'tileset':
      case 'font': return app.showSprite(boardName(thing))
      case 'map': return void world.showMap(thing.name)
      case 'song': return music.showSong(thing.name)
      case 'sound': return sounds.showSound(thing.name)
      case 'words': return texts.showText(thing.name)
      case 'instrument': return void music.showInstrument(thing.name)
      default: return openCode?.(thing.path)
    }
  }

  /** The art a map is made of, by its name on the board. */
  const artOf = (names: Iterable<string>) => {
    const art = new Map<string, Sprite>()
    for (const name of names) {
      const placed = app.editor.sprites.get(name)
      if (placed) art.set(name, placed.sprite)
    }
    return art
  }

  /** A thing's picture, or null when it has none to show. */
  const pictureOf = async (thing: Thing, actors: () => Promise<ReadonlyMap<string, ActorPicture | null>>): Promise<Element | null> => {
    const lines = async () => textPreview((await code?.read(thing.path)) ?? '')
    switch (thing.kind) {
      case 'sprite':
      case 'tileset':
      case 'font': {
        const sprite = app.editor.sprites.get(boardName(thing))?.sprite
        if (!sprite) return null
        if (thing.kind === 'font') return fitted(fontSample(sprite.frames[0], 'Aa'))
        return thing.kind === 'tileset' ? tilesetPreview(sprite) : spritePreview(sprite)
      }
      case 'map': {
        const map = world.world.maps.get(thing.name)
        if (!map) return null
        const art = artOf([...map.tilesets.map(tilesetKey), ...map.sprites.map((s) => s.sprite)])
        return mapPreview(map, art, project.settings.tileSize, project.settings)
      }
      case 'song': {
        const song = music.songs.get(thing.name)
        return song ? songPreview(song) : null
      }
      case 'sound': {
        const sound = sounds.own.get(thing.name)
        return sound ? sounds.closeUp(sound) : null
      }
      case 'words': return textPreview(texts.texts.get(thing.name)?.first ?? '')
      case 'instrument': {
        const wav = await project.storage.read(thing.path)
        return wav && wavePreview(decodeWav(wav).data)
      }
      case 'actor': {
        // One that draws nothing (a spawner), or whose code does not run, is its file.
        const picture = (await actors()).get(thing.name)
        return picture ? artPreview(picture.image) : lines()
      }
      case 'shader': {
        const source = (await code?.read(thing.path)) ?? ''
        try {
          const shown = shaderPicture(thing.name, source, ball(), { colors: project.palette, shadows: project.shadows })
          if (shown) {
            shown.draw(0.5)
            const picture = artPreview(shown.canvas)
            if (!isBlank(picture)) return picture
          }
        } catch {
          // It does not compile: the Code page says why.
        }
        return textPreview(source)
      }
      default: return lines()
    }
  }

  const recentKey = `lucarne:recent:${project.name}`
  const readRecent = (): string[] => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(recentKey) ?? '[]')
      return Array.isArray(kept) ? kept.filter((path) => typeof path === 'string') : []
    } catch {
      return []
    }
  }
  const remember = (path: string) => {
    try {
      localStorage.setItem(recentKey, JSON.stringify(opened(readRecent(), path)))
    } catch {}
  }

  openSearch = () => {
    const now = openNow()
    // However it was opened (a list, a link), it is a place to come back to.
    if (now) remember(now)
    const recent = readRecent()
    const thingsAt = (paths: string[]) => paths.flatMap((path) => thingAt(path) ?? [])
    const said = texts.texts
    let things = [...thingsAt(files()), ...[...said].map(([name, { said }]) => withWords(thingAt(textPath(name))!, said))]
    let shown: Thing[] = []
    let chosen = 0
    // The game's code runs once at most, when an actor's row first comes in sight.
    let pictures: Promise<ReadonlyMap<string, ActorPicture | null>> | null = null
    const actors = () => (pictures ??= world.actorPictures())

    const list = h('div', { className: 'search-list', id: 'search-list', role: 'listbox', 'aria-label': 'Found' })
    const none = h('p', { className: 'search-none muted', hidden: true })
    const input = textField({
      placeholder: 'Search the game',
      'aria-label': 'Search the game',
      role: 'combobox',
      'aria-expanded': 'true',
      'aria-controls': 'search-list',
      oninput: () => render(),
      onkeydown: (e: KeyboardEvent) => {
        // Enter also ends a word written with an input method (Japanese, Chinese).
        if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
        if (e.key === 'ArrowDown') choose(chosen + 1, true)
        else if (e.key === 'ArrowUp') choose(chosen - 1, true)
        else if (e.key === 'Enter') go(shown[chosen])
        else return
        e.preventDefault()
      },
    })
    const dialog = h('dialog', { className: 'search-dialog', 'aria-label': 'Search the game' },
      h('label', { className: 'search-field', html: icon('search') }, input), list, none)

    // A row is made once, and its picture drawn when it first comes in sight: a large game has
    // thousands of things, and a few rows are seen.
    const rows = new Map<string, HTMLElement>()
    const drawings = new WeakMap<Element, () => void>()
    const seen = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue
        seen.unobserve(target)
        drawings.get(target)?.()
      }
    }, { root: list, rootMargin: '104px' })
    const rowOf = (thing: Thing) => {
      const made = rows.get(thing.path)
      if (made) return made
      const picture = h('span', { className: 'search-preview' })
      const row = h('div', {
        className: 'search-row',
        id: `search-row-${rows.size}`,
        role: 'option',
        title: thing.path,
        onclick: () => go(thing),
        // Moved, not only under a list that scrolls: the arrows keep what they chose.
        onpointermove: () => choose(shown.indexOf(thing), false),
      }, picture, h('span', { className: 'search-name' }, thing.name, thing.kind === 'words' ? h('span', { className: 'search-said' }, said.get(thing.name)?.first) : null), h('span', { className: 'search-kind' }, thing.kind === 'words' ? 'text' : thing.kind))
      drawings.set(row, () => void pictureOf(thing, actors).then((el) => el && picture.replaceChildren(el), () => {}))
      rows.set(thing.path, row)
      seen.observe(row)
      return row
    }

    const choose = (i: number, scroll: boolean) => {
      const before = shown[chosen]
      if (before) rowOf(before).removeAttribute('aria-selected')
      chosen = Math.max(0, Math.min(i, shown.length - 1))
      const thing = shown[chosen]
      if (!thing) return input.removeAttribute('aria-activedescendant')
      const row = rowOf(thing)
      row.setAttribute('aria-selected', 'true')
      input.setAttribute('aria-activedescendant', row.id)
      if (scroll) row.scrollIntoView({ block: 'nearest' })
    }

    const render = () => {
      const before = shown[chosen]
      if (before) rowOf(before).removeAttribute('aria-selected')
      const typed = input.value.trim() !== ''
      shown = search(typed ? things : things.filter((t) => t.path !== now), input.value, recent)
      list.replaceChildren(...shown.map(rowOf))
      list.hidden = !shown.length
      none.hidden = !!shown.length
      none.textContent = typed ? 'Nothing in the game has this name, or says this.' : 'Nothing to go to yet.'
      list.scrollTop = 0
      choose(0, false)
    }

    const go = (thing: Thing | undefined) => {
      if (!thing) return
      dialog.close()
      remember(thing.path)
      open(thing)
    }

    // A press outside closes it: one that starts there, not a selection of the text ending there.
    let outside = false
    dialog.addEventListener('pointerdown', (e) => (outside = e.target === dialog))
    dialog.addEventListener('click', (e) => {
      if (outside && e.target === dialog) dialog.close()
    })
    dialog.addEventListener('close', () => {
      seen.disconnect()
      releaseShaders()
      dialog.remove()
    })
    document.body.append(dialog)
    render()
    dialog.showModal()
    input.focus()

    // The Music page reads the instruments late: their names come from the folder.
    void project.listInstruments().then((names) => {
      if (!names.length || !dialog.isConnected) return
      things = [...things, ...thingsAt(names.map(instrumentFile))]
      const at = shown[chosen]
      const top = list.scrollTop
      render()
      list.scrollTop = top
      choose(Math.max(0, shown.indexOf(at)), false)
    }, () => {})
  }

  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'p') return
    if (document.body.dataset.playing === 'true') return
    // Never the browser's print.
    e.preventDefault()
    if (!document.querySelector('dialog[open]')) openSearch?.()
  })
}
