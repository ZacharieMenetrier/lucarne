// Submitting the game's own art and sounds to the store, from its page or from the menu (⋮) of
// a sprite or a sound: a title, an author, a license, what goes in it, and it waits for
// approval there (decisions/store.md).

import { Autosave } from '../autosave'
import { h, openDialog, textField, toast } from '../dialog'
import type { Project } from '../project'
import type { Session } from '../session'
import type { SoundsPage } from '../sounds/sfxpage'
import { isFont, isTileset } from '../sprite'
import { makeThumb } from '../thumbs'
import type { App } from '../pixels/app'
import { SOUNDS_DIR, SPRITES_DIR } from '../../../server/layout.mjs'
import { LICENSES, MAX_LINE, checkItem, packItem, type License } from '../../../server/storeformat.mjs'
import { itemFiles } from './store'

/** Where the store is, or null when there is none: no Store page then, and nothing to submit to. */
export function storeUrl(): string | null {
  return document.querySelector<HTMLMetaElement>('meta[name="lucarne-store"]')?.content ?? null
}

/** What to submit: `sprites/<name>` and `sounds/<name>`. */
type Chosen = Set<string>

let open: (chosen: Chosen, title?: string) => Promise<void> = async () => {}

/** Opens the Submit dialog, with that sprite or sound already chosen. */
export function submitToStore(base?: string) {
  void open(new Set(base ? [base] : []))
}

/** Makes `submitToStore` work, once the pages it takes from are there. */
export function enableSubmit(url: string, project: Project, session: Session, app: App, sounds: SoundsPage) {
  // What was typed stays for the next time, and when sending failed.
  let author = ''
  let license: License = 'CC0-1.0'

  open = async (chosen, title = '') => {
    // The files are sent as they are in the game folder.
    await session.saveAll()
    if (Autosave.anyFailed()) return toast('Some changes could not be saved: nothing can be sent yet.')
    const [spriteFiles, soundFiles, all] = await Promise.all([project.storage.list(SPRITES_DIR), project.storage.list(SOUNDS_DIR), project.loadSounds()])
    // What came with a license is someone else's, the store's own items first.
    const licensed = new Set([...spriteFiles.map((f) => `${SPRITES_DIR}/${f}`), ...soundFiles.map((f) => `${SOUNDS_DIR}/${f}`)].filter((f) => f.endsWith('.license.txt')).map((f) => f.slice(0, -'.license.txt'.length)))
    const own = (base: string) => !licensed.has(base)
    const [first] = chosen
    if (first && !own(first)) return toast('It came with its own license: only what you made can be submitted.')

    const choice = (base: string, name: string, picture: Node) => {
      const input = h('input', { type: 'checkbox', checked: chosen.has(base), onchange: () => void (input.checked ? chosen.add(base) : chosen.delete(base)) })
      return h('label', { className: 'store-choice' }, input, picture, h('span', {}, name))
    }
    const choices = [
      ...app.list.names.filter((n) => !isTileset(n) && !isFont(n) && own(`${SPRITES_DIR}/${n}`)).map((n) => choice(`${SPRITES_DIR}/${n}`, n, makeThumb(app.editor.sprites.get(n)!.sprite.frames[0], 24))),
      ...[...all].flatMap(([n, s]) => (s.value instanceof Error || !own(`${SOUNDS_DIR}/${n}`) ? [] : [choice(`${SOUNDS_DIR}/${n}`, n, sounds.picture(s.value))])),
    ]
    if (!choices.length) return toast('Draw a sprite or a sound of your own first.')

    const titleInput = textField({ value: title || (first ? first.replace(/^.*\//, '').replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : ''), maxLength: MAX_LINE, placeholder: 'Slime' })
    const authorInput = textField({ value: author, maxLength: MAX_LINE, placeholder: 'Your name, as others will see it' })
    const licenses = (Object.keys(LICENSES) as License[]).map((id) =>
      h('label', { className: 'format-choice' },
        h('input', { type: 'radio', name: 'store-license', checked: id === license, onchange: () => void (license = id) }),
        h('span', {}, h('strong', {}, LICENSES[id].name), h('small', { className: 'muted' }, LICENSES[id].about))))
    const mine = h('input', { type: 'checkbox' })
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Title', titleInput),
      h('label', {}, 'Author', authorInput),
      h('div', { className: 'store-choices' }, ...choices),
      h('div', { className: 'format-choices', role: 'radiogroup', 'aria-label': 'License' }, ...licenses),
      h('label', { className: 'check' }, mine, 'I made it, and it may be shared under this license'))
    const res = await openDialog('Submit to the store', body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Submit', value: 'ok', kind: 'primary' },
    ], () => {
      author = authorInput.value.trim()
      if (!titleInput.value.trim()) return 'Give it a title.'
      if (!author) return 'Say who made it.'
      if (!chosen.size) return 'Choose what to submit.'
      return mine.checked ? null : 'Only submit what you made: tick the last box if you did.'
    }, 'instrument-dialog')
    if (res !== 'ok') return

    title = titleInput.value.trim()
    try {
      const files = await itemFiles({ title, author, license }, [...chosen], project.settings, (path) => project.storage.read(path))
      // The store checks it too: here, it is said without sending anything.
      checkItem('item', files)
      const sent = await fetch(`${url}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: packItem(files) })
      if (!sent.ok) throw new Error((await sent.text()) || `error ${sent.status}`)
    } catch (err) {
      const again = await openDialog('Not submitted', h('p', {}, `“${title}” was not sent: ${(err as Error).message}`), [
        { label: 'Cancel', value: 'cancel' },
        { label: 'Back', value: 'ok', kind: 'primary' },
      ])
      return again ? open(chosen, title) : undefined
    }
    await openDialog('Submitted', h('p', {}, `“${title}” is waiting for approval. Once approved, it is in the store for everyone.`), [{ label: 'OK', value: 'ok', kind: 'primary' }])
  }
}
