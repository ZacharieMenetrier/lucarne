// The Languages page: every text of the game in each of its languages (texts.json), in one table.
// A row is a text, by the name the code calls it by, or a line written on the maps; a column is a
// language. What is not translated yet is lit, and counted over its column. The table is built
// again only when its rows or columns change: writing keeps the field in hand.
//
// texts.ts holds the texts and what changes them; this file shows it and wires the fields.

import { isWritten, textError } from '../../../server/texts.mjs'
import { Autosave, showSaveStatus } from '../autosave'
import { askName, h, openDialog, textField, toast } from '../dialog'
import { missingCharacters } from '../font'
import { icon } from '../icons'
import { createActionsMenu, createEditorSwitch, createMenu, currentPage, goTo, onPage, openWhenThere } from '../menu'
import { renderOnChange } from '../model'
import type { App } from '../pixels/app'
import { isPlaying } from '../play/play'
import type { Project } from '../project'
import type { Session } from '../session'
import { fontName, isFont } from '../sprite'
import type { WorldPage } from '../world/worldpage'
import { TextsEditor, commonLanguages, formIn, languageFrom, languageName } from './texts'

const KEY = 'texts'
/** How long after the last key what is typed is taken: then it is one step of undo, and saved. */
const TYPED_MS = 400

export class LanguagesPage {
  private readonly editor = new TextsEditor()
  private readonly autosave: Autosave
  private readonly status = h('span', { className: 'save-status', 'data-status': 'saved' }, 'Saved')
  private readonly table = h('div', { className: 'texts-table', role: 'table', 'aria-label': 'Texts' })
  private readonly fonts = h('div', { className: 'texts-fonts' })
  private readonly playIn = h('select', { name: 'play-in', 'aria-label': 'The language Play is in' })
  /** The rows and columns the table was built for. */
  private shape = ''
  private linesAt = -1
  /** What each part of the table shows again when the texts change. */
  private refresh: (() => void)[] = []

  constructor(
    private readonly project: Project,
    session: Session,
    private readonly app: App,
    private readonly world: WorldPage,
  ) {
    this.autosave = new Autosave({
      save: () => {
        const text = this.editor.text
        return () => this.project.saveTexts(text)
      },
      reload: (_key, refused) => this.reload(refused),
      status: (s) => showSaveStatus(this.status, s),
    })
    this.editor.onEdit = () => this.autosave.edited(KEY)
    project.onChange((path) => {
      if (project.kindOf(path)?.kind === 'texts') this.autosave.changed(KEY)
    })
    renderOnChange(this.editor, () => this.render())
    // The lines of the maps come from the World page, as they change there or on disk.
    renderOnChange(world.world, () => {
      if (currentPage() === 'languages') this.takeLines()
    })
    project.onCodeChange(() => {
      if (currentPage() === 'languages') void world.readActors()
    })

    // For the next Plays, until the editor closes: a game's own players keep their device's.
    this.playIn.addEventListener('change', () => (session.player.languages = this.playIn.value ? [this.playIn.value] : null))
    this.playInNow = () => session.player.languages?.[0] ?? ''

    const add = (label: string, run: () => void) => h('button', { type: 'button', className: 'small texts-add', html: `${icon('add')}<span>${label}</span>`, onclick: run })
    document.body.append(h('div', { id: 'languages-page' },
      h('header', { className: 'page-bar' },
        createMenu(),
        createEditorSwitch(),
        h('span', { className: 'spacer' }),
        this.status,
        ...session.barEnd()),
      h('div', { className: 'page-body' },
        h('div', { className: 'texts-actions' }, add('Text', () => void this.addText()), add('Language', () => void this.addLanguage()),
          h('label', { className: 'play-in', title: 'The language the game plays in when you press Play' }, h('span', {}, 'Play in'), this.playIn)),
        this.fonts,
        this.table)))
    this.bindKeys()
    session.onSave(async () => {
      this.commit()
      await this.autosave.flush()
    })
  }

  private readonly playInNow: () => string

  /** Reads the texts, then follows the page. */
  async load() {
    const loaded = await this.project.loadTexts()
    if (loaded.value instanceof Error) toast(loaded.value.message)
    else {
      if (loaded.value) this.editor.open(loaded.value)
      loaded.hold()
    }
    this.autosave.start()
    onPage((page) => {
      if (page !== 'languages') return this.commit()
      this.takeLines()
      this.render()
      void this.world.readActors()
    })
  }

  private async reload(refused: boolean) {
    const loaded = await this.project.loadTexts()
    if (!refused && this.autosave.waiting(KEY)) return false
    if (loaded.same) return true
    // A file that cannot be read keeps the editor's version, which its next save writes.
    if (loaded.value instanceof Error) toast(`${loaded.value.message} The editor keeps its version.`)
    else {
      this.editor.reload(loaded.value ?? { languages: ['en'], texts: {}, lines: {} })
      if (refused) toast('The texts changed on disk: they are shown as they are there. Undo brings yours back.')
    }
    loaded.hold()
    return true
  }

  private takeLines() {
    if (this.linesAt === this.world.world.revision) return
    this.linesAt = this.world.world.revision
    this.editor.setLines(this.world.linesWritten())
  }

  /** Takes what is typed in the field in hand, as leaving it does. */
  private commit() {
    const field = document.activeElement
    if (field instanceof HTMLTextAreaElement && this.table.contains(field)) field.dispatchEvent(new Event('change'))
  }

  // --- What is asked -------------------------------------------------------------

  private async addText() {
    const name = await askName('New text', '', 'Add', (n) => this.editor.nameError(n))
    if (name === null) return
    this.editor.addText(name)
    this.render()
    this.focus(name, this.editor.languages[0])
  }

  private async askLanguage(title: string, action: string): Promise<string | null> {
    const input = textField({ name: 'language', list: 'language-names' })
    input.setAttribute('list', 'language-names')
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Language', input),
      h('datalist', { id: 'language-names' }, ...commonLanguages().map((name) => h('option', { value: name }))))
    const res = await openDialog(title, body, [{ label: 'Cancel', value: 'cancel' }, { label: action, value: 'ok', kind: 'primary' }], () => this.editor.languageError(input.value))
    return res === 'ok' ? languageFrom(input.value) : null
  }

  private async addLanguage() {
    const tag = await this.askLanguage('New language', 'Add')
    if (tag) this.editor.addLanguage(tag)
  }

  private async changeLanguage(from: string) {
    const tag = await this.askLanguage(`${languageName(from)} is another language`, 'Change')
    if (tag) this.editor.changeLanguage(from, tag)
  }

  private undoable(message: string) {
    toast(message, [{ label: 'Undo', run: () => this.editor.undo() }])
  }

  // --- The table -----------------------------------------------------------------

  private render() {
    if (currentPage() !== 'languages') return
    const { languages, names, allLines } = this.editor
    const lines = languages.length > 1 ? allLines : []
    const shape = JSON.stringify([languages, names.map((n) => [n, languages.map((l) => this.editor.forms(n, l).length)]), lines.map((l) => [l, this.editor.lines.get(l) ?? null, this.editor.isKept(l)])])
    if (shape !== this.shape) this.build(languages, names, lines)
    this.shape = shape
    for (const fn of this.refresh) fn()
    this.renderPlayIn()
    this.renderFonts()
  }

  private build(languages: readonly string[], names: readonly string[], lines: readonly string[]) {
    const held = document.activeElement instanceof HTMLTextAreaElement && this.table.contains(document.activeElement) ? document.activeElement : null
    const hand = held && { key: held.dataset.key, from: held.selectionStart, to: held.selectionEnd, typed: held.value }
    this.refresh = []
    this.table.style.setProperty('--languages', String(languages.length))
    this.table.replaceChildren(
      h('div', { className: 'texts-row texts-head', role: 'row' }, h('span', { role: 'columnheader' }), ...languages.map((l) => this.head(l))),
      ...names.map((name) => this.textRow(name, languages)),
      ...(names.length ? [] : [h('p', { className: 'texts-empty muted' }, 'No texts yet. The code shows one by its name: ', h('code', {}, "screen.viewer.text('new-game')"))]),
      ...(lines.length ? [h('h2', { className: 'texts-title' }, 'On the maps'), ...lines.map((line) => this.lineRow(line, languages))] : []))
    if (!hand?.key) return
    const field = this.field(hand.key)
    if (!field) return
    field.value = hand.typed
    field.focus()
    field.setSelectionRange(hand.from, hand.to)
  }

  private head(language: string) {
    const first = language === this.editor.languages[0]
    const count = h('button', { type: 'button', className: 'texts-missing', title: 'Go to the next one', onclick: () => this.nextMissing(language) })
    this.refresh.push(() => {
      const { texts, lines } = this.editor.missing(language)
      const n = texts.length + lines.length
      count.hidden = n === 0
      count.textContent = `${n} missing`
    })
    const menu = createActionsMenu(`Options for ${languageName(language)}`, [
      { label: 'Change language…', run: () => void this.changeLanguage(language) },
      ...(first ? [] : [{ label: 'Remove', danger: true, run: () => {
        this.editor.removeLanguage(language)
        this.undoable(`${languageName(language)} is removed`)
      } }]),
    ])
    return h('div', { className: 'texts-language', role: 'columnheader' }, h('strong', { title: first ? `${language}: shown where another language has no translation` : language }, languageName(language)), h('span', { className: 'texts-tag' }, language), count, menu.el)
  }

  private textRow(name: string, languages: readonly string[]) {
    const error = h('p', { className: 'texts-error', role: 'alert' })
    this.refresh.push(() => {
      const said = textError(name, this.editor.file.texts[name] ?? {}, this.editor.languages)
      error.hidden = !said
      error.textContent = said && `${said}.`
    })
    const menu = createActionsMenu(`Options for ${name}`, [
      { label: 'Rename', run: () => void askName('Rename text', name, 'Rename', (n) => this.editor.nameError(n, name)).then((to) => to !== null && this.editor.renameText(name, to)) },
      { label: 'Delete', danger: true, run: () => {
        this.editor.removeText(name)
        this.undoable(`${name} is deleted`)
      } },
    ])
    return h('div', { className: 'texts-row', role: 'row' },
      h('div', { className: 'texts-name', role: 'rowheader' }, h('code', { title: name }, name), menu.el),
      ...languages.map((l) => {
        const forms = this.editor.forms(name, l)
        const main = forms.at(-1)!.form
        return h('div', { className: 'texts-cell', role: 'cell' }, ...forms.map(({ form, numbers }) => {
          const field = this.textarea(cellKey(name, l, form), `${name}, ${languageName(l)}${forms.length > 1 ? `, for ${numbers}` : ''}`, (said) => this.editor.write(name, l, form, said), () => formIn(this.editor.file.texts[name]?.[l], l, form),
            // A form left empty reads as the usual one: only that one can be missing.
            () => form === main && !isWritten(this.editor.file.texts[name]?.[l]),
            () => (form === main ? '' : formIn(this.editor.file.texts[name]?.[l], l, main)))
          return forms.length > 1 ? h('label', { className: 'texts-form' }, h('span', { title: `When {n} is ${numbers}` }, numbers), field) : field
        }))
      }),
      error)
  }

  private lineRow(line: string, languages: readonly string[]) {
    const actors = this.editor.lines.get(line)
    const where = actors ? h('span', { className: 'muted', title: actors.join(', ') }, actors.join(', ')) : h('span', { className: 'muted' }, 'Not on a map')
    const kept = this.editor.isKept(line)
    const menu = createActionsMenu(`Options for ${line}`, actors
      ? [kept ? { label: 'Translate', run: () => this.editor.keepLine(line, false) } : { label: 'Same in every language', run: () => this.editor.keepLine(line, true) }]
      : [{ label: 'Delete', danger: true, run: () => {
        this.editor.removeLine(line)
        this.undoable('The line is deleted')
      } }])
    return h('div', { className: 'texts-row', role: 'row' },
      h('div', { className: 'texts-name', role: 'rowheader' }, where, menu.el),
      h('div', { className: 'texts-cell texts-said', role: 'cell', title: actors ? 'Written on the World page' : '' }, line),
      ...languages.slice(1).map((l) => kept ? h('div', { className: 'texts-cell texts-said', role: 'cell' }, 'Same') : h('div', { className: 'texts-cell', role: 'cell' },
        this.textarea(cellKey(line, l, 'line'), `${line}, ${languageName(l)}`, (said) => this.editor.writeLine(line, l, said), () => {
          const words = this.editor.file.lines[line]?.[l]
          return typeof words === 'string' ? words : ''
        }, () => this.editor.lineMissing(line, l)))))
  }

  /** A field of the table: what is typed is taken a moment after the last key, or when the field is left. Enter goes on to the one below. */
  private textarea(key: string, label: string, write: (said: string) => void, read: () => string, missing: () => boolean, fallback?: () => string) {
    const field = h('textarea', { rows: 1, spellcheck: false, 'aria-label': label, 'data-key': key })
    /** What it shows of the texts; null until it is filled. */
    let shown: string | null = null
    let timer = 0
    const take = () => {
      clearTimeout(timer)
      if (field.value === shown) return
      shown = field.value
      write(field.value)
    }
    field.addEventListener('change', take)
    field.addEventListener('input', (e) => {
      clearTimeout(timer)
      // A letter being composed (Japanese) is not typed yet: its end is an input too.
      if (!(e as InputEvent).isComposing) timer = window.setTimeout(take, TYPED_MS)
    })
    field.addEventListener('compositionend', () => (timer = window.setTimeout(take, TYPED_MS)))
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') field.blur()
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        const column = [...this.table.querySelectorAll<HTMLTextAreaElement>('textarea')].filter((f) => languageOf(f) === languageOf(field))
        const next = column[column.indexOf(field) + 1]
        if (next) next.focus()
        else field.blur()
      }
    })
    this.refresh.push(() => {
      const now = read()
      // What is being typed stays, unless the text itself changed (an undo, another app).
      if (document.activeElement !== field || (shown !== null && now !== shown)) field.value = now
      shown = now
      const none = missing()
      field.classList.toggle('missing', none)
      field.placeholder = none ? (languageOf(field) === this.editor.languages[0] ? 'Not written' : 'Not translated') : (fallback?.() ?? '')
    })
    return field
  }

  private field(key: string) {
    return [...this.table.querySelectorAll<HTMLTextAreaElement>('textarea')].find((f) => f.dataset.key === key)
  }

  private focus(name: string, language: string) {
    const forms = this.editor.forms(name, language)
    const field = this.field(cellKey(name, language, forms.at(-1)!.form))
    field?.scrollIntoView({ block: 'nearest' })
    field?.focus()
  }

  private nextMissing(language: string) {
    const fields = [...this.table.querySelectorAll<HTMLTextAreaElement>('textarea.missing')].filter((f) => languageOf(f) === language)
    const next = fields[0]
    next?.scrollIntoView({ block: 'center' })
    next?.focus()
  }

  // --- Play and the fonts --------------------------------------------------------

  private renderPlayIn() {
    this.playIn.replaceChildren(h('option', { value: '' }, 'My language'), ...this.editor.languages.map((l) => h('option', { value: l }, languageName(l))))
    this.playIn.value = this.playInNow()
    // Removed since, or a language of the AI's own: Play goes on in it, or falls back.
    if (this.playIn.selectedIndex < 0) this.playIn.value = ''
  }

  /** The characters the texts have and a font has not, each font with a button to add them. */
  private renderFonts() {
    const text = this.editor.everything
    const rows: HTMLElement[] = []
    for (const [name, placed] of this.app.editor.sprites) {
      if (!isFont(name)) continue
      const missing = missingCharacters(text, placed.sprite.meta.characters ?? '')
      if (!missing) continue
      const shown = [...missing]
      rows.push(h('div', { className: 'texts-font' },
        h('span', {}, `The font ${fontName(name)} has no `, h('strong', {}, shown.slice(0, 40).join(' ') + (shown.length > 40 ? ' …' : ''))),
        h('button', { type: 'button', className: 'small', onclick: () => {
          this.app.showSprite(name)
          openWhenThere(() => this.app.editor.active === name, () => {
            toast(this.app.editor.addCharacters(missing) ?? 'Added at the end of the font: draw them there.')
          })
        } }, 'Add and draw')))
    }
    this.fonts.replaceChildren(...rows)
  }

  private bindKeys() {
    window.addEventListener('keydown', (e) => {
      if (currentPage() !== 'languages' || isPlaying() || (e.target as HTMLElement).closest('dialog')) return
      const k = e.key.toLowerCase()
      if (e.metaKey || e.ctrlKey) {
        const field = e.target as HTMLElement
        if (k === 's') {
          this.commit()
          void this.autosave.flush()
        } else if (field.closest('input, textarea, select')) return // its own undo, as it is typed
        else if (k === 'z') e.shiftKey ? this.editor.redo() : this.editor.undo()
        else if (k === 'y') this.editor.redo()
        else return
        e.preventDefault()
      } else if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input, textarea, select, .menu')) goTo('editor')
    })
  }
}

const SEPARATOR = '\u0000'
const cellKey = (row: string, language: string, form: string) => [language, form, row].join(SEPARATOR)
const languageOf = (field: HTMLTextAreaElement) => field.dataset.key!.split(SEPARATOR)[0]
