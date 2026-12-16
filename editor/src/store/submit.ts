// Submitting things of the game's own to the store, from its page or from the menu (⋮) of one of
// them: a title, an author, a license, what goes in it (what that needs goes with it), and it is
// in the store at once, for its maintainers to look at after (decisions/store.md).

import { Autosave } from '../autosave'
import { h, openDialog, textField, toast } from '../dialog'
import type { Project } from '../project'
import type { Session } from '../session'
import type { SoundsPage } from '../sounds/sfxpage'
import { icon } from '../icons'
import { readText } from '../storage'
import { makeThumb } from '../thumbs'
import type { App } from '../pixels/app'
import { MAPS_DIR, SHADERS_DIR, SOUNDS_DIR, SPRITES_DIR } from '../../../server/layout.mjs'
import { CODE_FOLDERS, ITEM_FOLDERS, KINDS, LICENSES, MAX_DESCRIPTION, MAX_LINE, checkItem, fileError, packItem, type License } from '../../../server/storeformat.mjs'
import { isFromStore, itemFiles, mainFile, withNeeds } from './store'

/**
 * The store online: `lucarne store`'s dist/ of the store's repo, as Cloudflare static files, and
 * its program that takes submissions (server/storeworker.mjs, decisions/store.md). One address,
 * in the engine as the meeting point's is: never a setting.
 */
export const STORE = 'https://lucarne-store.sebastiannolemo.workers.dev'

/** Where the store is: the one `lucarne dev --local-store` names, else the one online. */
export function storeUrl(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="lucarne-store"]')?.content ?? STORE
}

/** Where to submit to: the store's own address (`SUBMIT_PATH`, server/storeworker.mjs). */
function submitUrl(): string {
  return `${storeUrl()}/submit`
}

/** What to submit, each by its file without its ending (`sprites/slime`). */
type Chosen = Set<string>

let open: (chosen: Chosen, title?: string) => Promise<void> = async () => {}

/** Opens the Submit dialog, with that thing (`sprites/slime`) already chosen. */
export function submitToStore(base?: string) {
  void open(new Set(base ? [base] : []))
}

/** Makes `submitToStore` work, once the pages it takes from are there. */
export function enableSubmit(project: Project, session: Session, app: App, sounds: SoundsPage) {
  // What was typed stays for the next time, and when sending failed.
  let author = ''
  let license: License = 'CC0-1.0'

  open = async (chosen, title = '') => {
    // The files are sent as they are in the game folder.
    await session.saveAll()
    if (Autosave.anyFailed()) return toast('Some changes could not be saved: nothing can be sent yet.')
    // Everything the game has an item can hold, by what it is called here (`sprites/slime`), and what
    // came with a license: it is someone else's, the store's own items first.
    const dirs = ITEM_FOLDERS.filter((d) => !CODE_FOLDERS.includes(d))
    const [lists, code, effects] = await Promise.all([
      Promise.all(dirs.map(async (dir) => (await project.storage.list(dir)).map((f) => `${dir}/${f}`))),
      project.storage.kind === 'server' ? fetch('/__lucarne/code', { cache: 'no-store' }).then((r) => r.json() as Promise<string[]>) : [],
      project.loadSounds(),
    ])
    const files = new Set([...lists.flat(), ...code].filter((f) => f.endsWith('.license.txt') || fileError(f) === null))
    const bases = [...files].filter((f) => f === mainFile(f.replace(/\..*$/, ''))).map((f) => f.replace(/\..*$/, ''))
    const foreign = new Set<string>()
    for (const base of bases) {
      const main = mainFile(base)
      if (files.has(`${base}.license.txt`)) foreign.add(base)
      else if (/\.(ts|glsl)$/.test(main) && isFromStore((await readText(project.storage, main)) ?? '')) foreign.add(base)
    }
    const all = new Set(bases)
    const needed = () => withNeeds(chosen, (path) => project.storage.read(path), (base) => all.has(base))
    const [first] = chosen
    if (first && foreign.has(first)) return toast('It came with its own license: only what you made can be submitted.')

    /** What the things ticked need, sent with them. */
    const withIt = h('p', { className: 'muted store-with' })
    const showNeeds = async () => {
      const more = [...await needed()].filter((base) => !chosen.has(base))
      withIt.textContent = more.length ? `With what it needs: ${more.join(', ')}.` : ''
    }
    const pictureOf = (base: string): Node => {
      const dir = base.slice(0, base.indexOf('/'))
      const name = base.slice(dir.length + 1)
      const art = app.editor.sprites.get(dir === SPRITES_DIR ? name : base)
      if (art && dir !== SOUNDS_DIR) return makeThumb(art.sprite.frames[0], 24)
      const sound = dir === SOUNDS_DIR ? effects.get(name)?.value : undefined
      return sound && !(sound instanceof Error) ? sounds.picture(sound) : h('span', { className: 'store-icon', html: icon(dir === MAPS_DIR ? 'map' : CODE_FOLDERS.includes(dir) || dir === SHADERS_DIR ? 'code' : 'volume') })
    }
    const groups = KINDS.flatMap(({ label, folders }) => {
      const here = bases.filter((b) => folders.some((d) => b.startsWith(`${d}/`)) && !foreign.has(b))
      return here.length ? [{ head: h('h3', {}, label), rows: here.map((base) => {
        const name = base.slice(base.indexOf('/') + 1)
        const input = h('input', { type: 'checkbox', checked: chosen.has(base), onchange: () => {
          if (input.checked) chosen.add(base)
          else chosen.delete(base)
          void showNeeds()
        } })
        return { name, input, el: h('label', { className: 'store-choice' }, input, pictureOf(base), h('span', {}, name)) }
      }) }] : []
    })
    if (!groups.length) return toast('Make something of your own first.')
    const choices = groups.flatMap((g) => [g.head, ...g.rows.map((r) => r.el)])
    /** Shows the things whose name has every word searched; those chosen stay, to be seen. */
    const search = textField({ type: 'search', placeholder: 'Search your things', 'aria-label': 'Search your things', oninput: () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
      for (const g of groups) {
        for (const r of g.rows) r.el.hidden = !r.input.checked && !words.every((w) => r.name.toLowerCase().includes(w))
        g.head.hidden = g.rows.every((r) => r.el.hidden)
      }
      nothing.hidden = groups.some((g) => !g.head.hidden)
    } })
    const nothing = h('p', { className: 'muted', hidden: true }, 'Nothing found.')
    void showNeeds()

    const titleInput = textField({ value: title || (first ? first.replace(/^.*\//, '').replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : ''), maxLength: MAX_LINE, placeholder: 'Slime' })
    const descriptionInput = textField({ maxLength: MAX_DESCRIPTION, placeholder: 'What it is, in a sentence: a slime that hops toward the player' })
    const authorInput = textField({ value: author, maxLength: MAX_LINE, placeholder: 'Your name, as others will see it' })
    const licenses = (Object.keys(LICENSES) as License[]).map((id) =>
      h('label', { className: 'format-choice' },
        h('input', { type: 'radio', name: 'store-license', checked: id === license, onchange: () => void (license = id) }),
        h('span', {}, h('strong', {}, LICENSES[id].name), h('small', { className: 'muted' }, LICENSES[id].about))))
    const mine = h('input', { type: 'checkbox' })
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Title', titleInput),
      h('label', {}, 'Description', descriptionInput),
      h('label', {}, 'Author', authorInput),
      search,
      h('div', { className: 'store-choices' }, ...choices, nothing),
      withIt,
      h('div', { className: 'format-choices', role: 'radiogroup', 'aria-label': 'License' }, ...licenses),
      h('label', { className: 'check' }, mine, 'I made it, and it may be shared under this license'))
    const res = await openDialog('Submit to Community', body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Submit', value: 'ok', kind: 'primary' },
    ], () => {
      author = authorInput.value.trim()
      if (!titleInput.value.trim()) return 'Give it a title.'
      if (!descriptionInput.value.trim()) return 'Say what it is, in a sentence.'
      if (!author) return 'Say who made it.'
      if (!chosen.size) return 'Choose what to submit.'
      return mine.checked ? null : 'Only submit what you made: tick the last box if you did.'
    }, 'instrument-dialog')
    if (res !== 'ok') return

    title = titleInput.value.trim()
    try {
      const sending = await needed()
      const theirs = [...sending].filter((base) => foreign.has(base))
      if (theirs.length) throw new Error(`it needs ${theirs.join(', ')}, which came with a license of its own.`)
      const files = await itemFiles({ title, author, description: descriptionInput.value.trim(), license }, sending, project.settings, (path) => project.storage.read(path))
      // The store checks it too: here, it is said without sending anything.
      checkItem('item', files)
      const sent = await fetch(submitUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: packItem(files) })
      if (!sent.ok) throw new Error((await sent.text()) || `error ${sent.status}`)
    } catch (err) {
      const again = await openDialog('Not submitted', h('p', {}, `“${title}” was not sent: ${(err as Error).message}`), [
        { label: 'Cancel', value: 'cancel' },
        { label: 'Back', value: 'ok', kind: 'primary' },
      ])
      return again ? open(chosen, title) : undefined
    }
    await openDialog('Submitted', h('p', {}, `“${title}” is on the Community page: everyone sees it within a minute or two.`), [{ label: 'OK', value: 'ok', kind: 'primary' }])
  }
}
