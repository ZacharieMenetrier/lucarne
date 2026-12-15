// The Store page (#store, in the menu): art and sounds made by others, each item a card with
// what it holds, shown in the game's own colors, and Add, which copies it into the game
// (store.ts, decisions/store.md). It exists only where a store is: `lucarne dev --local-store`
// says where in the page (server/store.mjs), until there is one online.

import { h, toast } from '../dialog'
import { icon } from '../icons'
import { createEditorSwitch, createMenu, onPage } from '../menu'
import type { App } from '../pixels/app'
import type { Project } from '../project'
import type { SoundsPage } from '../sounds/sfxpage'
import type { Sprite } from '../sprite'
import { makeThumb } from '../thumbs'
import { LICENSES } from '../../../server/storeformat.mjs'
import { fitSprite, fitTags, freeNames, licenseText, matchColors, parseIndex, readItem, recolored, type ItemContents, type StoreItem } from './store'

/** Where the store is, or null when there is none: the Store page is not there then. */
export function storeUrl(): string | null {
  return document.querySelector<HTMLMetaElement>('meta[name="lucarne-store"]')?.content ?? null
}

export function buildStorePage(url: string, project: Project, app: App, sounds: SoundsPage) {
  const read = async (path: string) => {
    const res = await fetch(`${url}/${path}`, { cache: 'no-store' })
    if (!res.ok) throw new Error((await res.text()) || `error ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  }
  const makeSprite = (name: string, png: Uint8Array, json: string) => project.spriteFrom(name, { png, json })

  const list = h('div', { className: 'store-items' })
  document.body.append(h('div', { id: 'store-page' },
    h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('h1', {}, 'Store')),
    h('div', { className: 'page-body' }, list)))

  /** Copies an item into the game, its names made free and its tags the game's. */
  const add = async (item: StoreItem, contents: ItemContents) => {
    const colors = matchColors(contents.sprites, project.palette)
    const tags = fitTags(contents.sprites, contents.tags, project.settings)
    // The folder too: a file that could not be read is on no page, and is not written over.
    const [spriteFiles, soundFiles] = await Promise.all([project.listSprites(), project.listSounds()])
    const spriteNames = freeNames(contents.sprites.map((s) => s.name), (n) => app.list.isFree(n) && !spriteFiles.includes(n))
    const soundNames = freeNames([...contents.sounds.keys()], (n) => sounds.isFree(n) && !soundFiles.includes(n))
    const sprites = recolored(contents.sprites, colors).map((s) => fitSprite(s, spriteNames.get(s.name)!, tags.slots))
    await app.addSprites(sprites, licenseText(item, colors.size > 0), tags)
    for (const [name, sound] of contents.sounds) await sounds.addWithLicense(soundNames.get(name)!, structuredClone(sound), licenseText(item, false))
    return [...spriteNames.values(), ...soundNames.values()]
  }

  const pictures = (sprites: readonly Sprite[], size: number) => sprites.map((s) => {
    const thumb = makeThumb(s.frames[0], size)
    thumb.title = s.name
    return thumb
  })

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
    readItem(item, read, makeSprite).then((contents) => {
      const colors = matchColors(contents.sprites, project.palette)
      if (contents.sprites.length) body.append(h('div', { className: 'store-art' }, ...pictures(recolored(contents.sprites, colors), 64)))
      if (colors.size) body.append(h('div', { className: 'store-drawn muted' }, 'As drawn', ...pictures(contents.sprites, 24)))
      if (contents.sounds.size) {
        body.append(h('div', { className: 'store-sounds' }, ...[...contents.sounds].map(([name, sound]) =>
          h('button', { type: 'button', className: 'small', title: `Play ${name}`, html: icon('play'), onclick: () => sounds.listen(sound) }, name))))
      }
      button.disabled = false
      button.addEventListener('click', async () => {
        button.disabled = true
        try {
          toast(`Added: ${(await add(item, contents)).join(', ')}.`)
        } catch (err) {
          toast(`Could not add “${item.title}”: ${(err as Error).message}`)
        }
        button.disabled = false
      })
    }, (err: Error) => body.append(h('p', { className: 'muted' }, `This item could not be read: ${err.message}`)))
    return el
  }

  /** Counts the times the page opened: an answer to an older one is not shown. */
  let opened = 0
  // Read again each time it opens: the store, and the palette its art is shown in, may have changed.
  onPage(async (page) => {
    if (page !== 'store') return
    const now = ++opened
    let shown: Node[]
    try {
      const items = parseIndex(new TextDecoder().decode(await read('index.json')))
      shown = items.length ? items.map(card) : [h('p', { className: 'muted' }, 'The store is empty.')]
    } catch (err) {
      shown = [h('p', { className: 'muted' }, `The store could not be read: ${(err as Error).message}`)]
    }
    if (now === opened) list.replaceChildren(...shown)
  })
}
