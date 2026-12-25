// Submitting things of the game's own from the Community page: a title, an author, a license,
// and what to include. It goes to the store with all it needs for the maintainers to review
// after it appears (decisions/store.md).

import { Autosave } from '../autosave'
import { h, openDialog, textField, toast } from '../dialog'
import type { Project } from '../project'
import type { Session } from '../session'
import type { SoundsPage } from '../sounds/sfxpage'
import { icon } from '../icons'
import { readText } from '../storage'
import { makeThumb } from '../thumbs'
import type { App } from '../pixels/app'
import { MAPS_DIR, SHADERS_DIR, SOUNDS_DIR, SPRITES_DIR, withoutGroup } from '../../../server/layout.mjs'
import { CODE_FOLDERS, ITEM_FOLDERS, KINDS, LICENSES, MAX_DESCRIPTION, MAX_LINE, checkSubmission, packItem, type License } from '../../../server/storeformat.mjs'
import { isFromStore, itemFiles, mainFile, submissionBases, withNeeds } from './store'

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

let open: (chosen: Chosen, title?: string, description?: string) => Promise<void> = async () => {}

/** Opens the Submit dialog from the Community page. */
export function submitToStore() {
  void open(new Set())
}

/** Makes `submitToStore` work, once the pages it takes from are there. */
export function enableSubmit(project: Project, session: Session, app: App, sounds: SoundsPage) {
  // Who made it stays for the next time; all that was typed does when sending failed.
  let author = ''
  let license: License = 'CC0-1.0'

  open = async (chosen, title = '', description = '') => {
    // The files are sent as they are in the game folder.
    await session.saveAll()
    if (Autosave.anyFailed()) return toast('Some changes could not be saved: nothing can be sent yet.')
    // Code packs come from maintainers, and the license marks what someone else made.
    const dirs = ITEM_FOLDERS.filter((d) => !CODE_FOLDERS.includes(d))
    const [lists, effects] = await Promise.all([
      Promise.all(dirs.map(async (dir) => (await project.storage.list(dir)).map((f) => `${dir}/${f}`))),
      project.sounds.loadAll(),
    ])
    // An item has no groups and no folders: its files go by their paths without them.
    const at = new Map(lists.flat().reverse().map((path) => [withoutGroup(path), path]))
    const files = new Set([...at.keys()].reverse())
    const read = (file: string) => project.storage.read(at.get(file) ?? file)
    const bases = await submissionBases(files, read)
    const foreign = new Set<string>()
    for (const base of bases) {
      const main = mainFile(base)
      if (files.has(`${base}.license.txt`)) foreign.add(base)
      else if (base.startsWith(`${SHADERS_DIR}/`) && isFromStore((await readText(project.storage, at.get(main) ?? main)) ?? '')) foreign.add(base)
    }
    const all = new Set(bases)
    for (const base of chosen) if (!all.has(base) || foreign.has(base)) chosen.delete(base)
    const needed = () => withNeeds(chosen, read, (base) => all.has(base))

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
      return sound && !(sound instanceof Error) ? sounds.picture(sound) : h('span', { className: 'store-icon', html: icon(dir === MAPS_DIR ? 'map' : dir === SHADERS_DIR ? 'code' : 'volume') })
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
    if (!groups.length) return toast('This game has no assets you can submit.')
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

    const titleInput = textField({ value: title, maxLength: MAX_LINE, placeholder: 'Slime' })
    const descriptionInput = textField({ value: description, maxLength: MAX_DESCRIPTION, placeholder: 'What it is, in a sentence: a slime that hops toward the player' })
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
    description = descriptionInput.value.trim()
    try {
      const sending = await needed()
      const theirs = [...sending].filter((base) => foreign.has(base))
      if (theirs.length) throw new Error(`it needs ${theirs.join(', ')}, which came with a license of its own.`)
      const files = await itemFiles({ title, author, description, license }, sending, project.settings, read)
      // The store checks it too: here, it is said without sending anything.
      checkSubmission(files)
      const sent = await fetch(submitUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: packItem(files) })
      if (!sent.ok) throw new Error((await sent.text()) || `error ${sent.status}`)
    } catch (err) {
      const again = await openDialog('Not submitted', h('p', {}, `“${title}” was not sent: ${(err as Error).message}`), [
        { label: 'Cancel', value: 'cancel' },
        { label: 'Back', value: 'ok', kind: 'primary' },
      ])
      if (again === 'ok') await open(chosen, title, description)
      return
    }
    await openDialog('Submitted', h('p', {}, `“${title}” is on the Community page: everyone sees it within a minute or two.`), [{ label: 'OK', value: 'ok', kind: 'primary' }])
  }
}
