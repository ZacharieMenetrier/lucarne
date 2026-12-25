// The Texts page: where everything the game says is written (texts.json). The sections are on the
// left; the one open reads as a document, from top to bottom: over each text when it shows and the
// name the code calls it by, then its words, written in place. One language shows at a time; in
// another than the first, each text has the original over it.
//
// What is written on the maps comes last in the list, once the game has a second language: it is
// written on the World page, and only translated here.
//
// texts.ts holds the texts and what changes them; this file shows them and wires the fields. The
// document is built again only when what is in it changes: writing keeps the field in hand.

import { isWritten, textError, type Words } from '../../../server/texts.mjs'
import { Autosave, showSaveStatus } from '../autosave'
import { h, openDialog, textField, toast } from '../dialog'
import { missingCharacters } from '../font'
import { icon } from '../icons'
import { createActionsMenu, createEditorSwitch, createMenu, currentPage, goTo, onPage, openMenuAt, openWhenThere, type MenuAction } from '../menu'
import { renderOnChange } from '../model'
import type { App } from '../pixels/app'
import { isPlaying } from '../play/play'
import type { Project } from '../project'
import { dragRows } from '../rowdrag'
import { openSearch } from '../search/searchwindow'
import type { Session } from '../session'
import { fontName, isFont } from '../sprite'
import { DELETE_KEY, MAC, RENAME_KEY, Tree } from '../tree'
import type { WorldPage } from '../world/worldpage'
import { TextsEditor, commonLanguages, formIn, languageFrom, languageName } from './texts'

const KEY = 'texts'
/** How long after the last key what is typed is taken: then it is one step of undo, and saved. */
const TYPED_MS = 400
/** The row of what is written on the maps: no section's title starts with a space. */
const MAPS = ' maps'
const MAPS_TITLE = 'On the maps'
const NEW_TEXT_KEY = MAC ? '⌘⏎' : 'Ctrl+Enter'

export class TextsPage {
  private readonly editor = new TextsEditor()
  private readonly autosave: Autosave
  private readonly status = h('span', { className: 'save-status', 'data-status': 'saved' }, 'Saved')
  private readonly list: Tree
  private readonly title = h('h2', { className: 'code-title' })
  private readonly left = h('button', { type: 'button', className: 'small texts-left', title: 'Go to the next one', onclick: () => this.nextMissing() })
  private readonly languageButton = h('button', { type: 'button', className: 'small texts-language', title: 'The language shown', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => this.openLanguages() })
  private readonly fonts = h('div', { className: 'texts-fonts' })
  private readonly doc = h('div', { className: 'texts-doc' })
  private readonly scroll = h('div', { className: 'texts-scroll' }, this.doc)
  /** The section open, or MAPS; null while there is none. */
  private section: string | null = null
  private language = ''
  /** The language this page gave Play, until it is left. */
  private playIn: string | null = null
  /** What the document was built for. */
  private shape = ''
  /** A name is being typed in the document, which waits for it. */
  private naming: { stop(accept: boolean): void } | null = null
  private linesAt = -1
  /** What each part of the document shows again when the texts change. */
  private refresh: (() => void)[] = []

  constructor(
    private readonly project: Project,
    private readonly session: Session,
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
      if (currentPage() === 'texts') this.takeLines()
    })
    project.onCodeChange(() => {
      if (currentPage() === 'texts') void world.readActors()
    })

    const list = h('aside', { className: 'side-list texts-list', 'aria-label': 'Sections' })
    this.list = new Tree(list, {
      title: 'Texts',
      makes: () => this.makes(),
      kept: `lucarne:open-texts:${project.name}`,
      ordered: true,
    }, {
      open: (key, go) => {
        this.show(key)
        if (go) this.fields()[0]?.focus()
      },
      menu: (key) => (key === MAPS ? [] : key === null ? this.makes() : this.sectionMenu(key)),
      rename: (key) => this.renameSection(key),
      remove: (keys) => this.removeSections(keys),
      undo: (again) => (again ? this.editor.redo() : this.editor.undo()),
      // They are dragged to another place of the list, not into a folder: see `dragSection`.
      dragged: () => [],
      ghost: () => [],
      drop: () => null,
    })
    list.addEventListener('pointerdown', (e) => this.dragSection(list.querySelector<HTMLElement>('.tree')!, e))

    document.body.append(h('div', { id: 'texts-page' },
      h('header', { className: 'page-bar' },
        createMenu(),
        createEditorSwitch(),
        h('span', { className: 'spacer' }),
        this.status,
        ...session.barEnd()),
      h('div', { className: 'code-body' },
        list,
        h('div', { className: 'code-main' },
          h('div', { className: 'code-bar' }, this.title, h('div', { className: 'texts-tools' }, this.left, this.languageButton)),
          this.fonts,
          this.scroll))))
    this.bindKeys()
    session.onSave(async () => {
      this.commit()
      await this.autosave.flush()
    })
  }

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
      if (page !== 'texts') {
        this.commit()
        return this.playShown(false)
      }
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
      this.editor.reload(loaded.value ?? { languages: ['en'], sections: [], texts: {}, about: {}, lines: {} })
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
    this.naming?.stop(true)
    const field = document.activeElement
    if (field instanceof HTMLTextAreaElement && this.doc.contains(field)) field.dispatchEvent(new Event('change'))
  }

  // --- For the search (⌘P) --------------------------------------------------------

  /** Every text, by its name, with all it says. */
  get texts(): Map<string, { said: string; first: string }> {
    return new Map(this.editor.names.map((name) => [name, this.editor.saidBy(name)]))
  }

  /** Opens a text where it is written, among those around it. */
  showText(name: string) {
    goTo('texts')
    const section = this.editor.sectionOf(name)
    if (section === null) return
    this.show(section)
    this.focus(name)
  }

  // --- What is shown -------------------------------------------------------------

  private get first() {
    return this.editor.languages[0]
  }

  /** Another language than the one the game is written in. */
  private get translating() {
    return this.language !== this.first
  }

  /** Opens a section. */
  private show(section: string) {
    this.commit()
    if (section !== this.section) this.scroll.scrollTop = 0
    this.section = section
    this.render()
  }

  private showLanguage(language: string) {
    this.commit()
    this.language = language
    this.render()
  }

  /** Play, from this page, is in the language shown: what was just translated is what one wants to see. */
  private playShown(here: boolean) {
    const { player } = this.session
    if (here && this.editor.languages.length > 1) player.languages = [this.playIn = this.language]
    else if (this.playIn !== null) {
      // Chosen since by a script (`lucarne.language`): it stays.
      if (player.languages?.join() === this.playIn) player.languages = null
      this.playIn = null
    }
  }

  private render() {
    if (currentPage() !== 'texts') return
    const { editor } = this
    const { languages, sections } = editor
    if (!languages.includes(this.language)) this.language = this.first
    const maps = languages.length > 1 && editor.allLines.length > 0
    if (this.section === null || (this.section === MAPS ? !maps : !editor.section(this.section))) this.section = sections[0]?.title ?? (maps ? MAPS : null)
    this.playShown(true)

    const missing = editor.missing(this.language)
    const none = new Set(missing.texts)
    const row = (key: string, name: string, n: number, menu = true) => ({
      key,
      name,
      menu,
      says: String(n),
      after: () => (n ? [h('span', { className: 'tree-count texts-count', title: this.leftIn(n) }, String(n))] : []),
    })
    this.list.show([
      ...sections.map(({ title, names }) => row(title, title, names.filter((name) => none.has(name)).length)),
      ...(maps ? [row(MAPS, MAPS_TITLE, missing.lines.length, false)] : []),
    ])
    if (this.section !== null && !this.list.selected.includes(this.section)) this.list.select([this.section])

    this.title.textContent = this.section === MAPS ? MAPS_TITLE : (this.section ?? '')
    const n = none.size + missing.lines.length
    this.left.hidden = n === 0
    this.left.textContent = this.leftIn(n)
    this.languageButton.replaceChildren(languageName(this.language), h('span', { className: 'texts-arrow', html: icon('expand') }))
    this.renderFonts()
    this.renderDoc()
  }

  private leftIn(n: number) {
    return `${n} ${this.translating ? 'to translate' : 'to write'}`
  }

  private renderDoc() {
    if (this.naming) return
    const { editor, section, language } = this
    const names = (section !== null && editor.section(section)?.names) || []
    const lines = section === MAPS ? editor.allLines : []
    const shape = JSON.stringify([section, language, this.first, names.map((n) => [n, editor.forms(n, language).length]), lines.map((l) => [l, editor.lines.get(l) ?? null, editor.isKept(l)])])
    if (shape !== this.shape) {
      this.shape = shape
      this.keepingHand(() => {
        this.refresh = []
        this.doc.replaceChildren(...(section === null ? [this.empty()]
          : section === MAPS ? lines.map((line) => this.lineEntry(line))
          : [...names.map((name) => this.textEntry(name)), this.addButton()]))
      })
    }
    for (const fn of this.refresh) fn()
  }

  /** Builds the document again, the field in hand staying so. */
  private keepingHand(build: () => void) {
    const held = document.activeElement instanceof HTMLTextAreaElement && this.doc.contains(document.activeElement) ? document.activeElement : null
    const hand = held && { key: held.dataset.key, from: held.selectionStart, to: held.selectionEnd, typed: held.value }
    build()
    const field = hand && [...this.doc.querySelectorAll('textarea')].find((f) => f.dataset.key === hand.key)
    if (!field) return
    field.value = hand.typed
    field.focus({ preventScroll: true })
    field.setSelectionRange(hand.from, hand.to)
  }

  private empty() {
    return h('div', { className: 'texts-empty' },
      h('p', {}, 'Everything your game says is written here, section by section.'),
      h('button', { type: 'button', className: 'primary', onclick: () => this.newSection() }, 'New section'))
  }

  private addButton() {
    return h('button', { type: 'button', className: 'texts-add', title: `New text (${NEW_TEXT_KEY})`, html: `${icon('add')}<span>Text</span>`, onclick: () => this.newText() })
  }

  // --- A text --------------------------------------------------------------------

  private textEntry(name: string) {
    const { editor, language, first } = this
    const words = () => editor.file.texts[name]
    const forms = editor.forms(name, language)
    const main = forms.at(-1)!.form
    const error = h('p', { className: 'texts-error', role: 'alert' })
    this.refresh.push(() => {
      const wrong = textError(name, words() ?? {}, editor.languages)
      error.hidden = !wrong
      error.textContent = wrong && `${wrong}.`
    })
    const about = this.textarea({
      key: `about ${name}`,
      label: `When ${name} shows`,
      className: 'texts-about',
      read: () => editor.about(name),
      write: (said) => editor.describe(name, said),
      placeholder: () => 'When does it show?',
      // It is one note: Enter goes on to the words.
      enter: () => this.focus(name),
    })
    const called = h('button', { type: 'button', className: 'texts-name', title: 'Its name in the code: click to rename, drag to move', onclick: () => this.rename(name, called) }, name)
    called.addEventListener('pointerdown', (e) => this.dragText(name, e))
    const fields = forms.map(({ form, numbers }) => {
      const field = this.textarea({
        key: `${form} ${name}`,
        label: `${name}, ${languageName(language)}${forms.length > 1 ? `, for ${numbers}` : ''}`,
        className: 'texts-words',
        language,
        read: () => formIn(words()?.[language], language, form),
        write: (said) => editor.write(name, language, form, said),
        // A form left empty reads as the usual one: only that one can be missing.
        placeholder: () => (form === main ? this.nothingYet : formIn(words()?.[language], language, main)),
        missing: () => form === main && this.translating && !isWritten(words()?.[language]),
      })
      return forms.length > 1 ? h('label', { className: 'texts-form' }, h('span', { title: `When {n} is ${numbers}` }, numbers), field) : field
    })
    return h('section', { className: 'texts-entry', 'data-text': name, 'aria-label': name },
      h('div', { className: 'texts-head' }, about, called, createActionsMenu(`Options for ${name}`, this.textMenu(name, called)).el),
      this.translating ? this.original(() => words()?.[first]) : null,
      ...fields,
      error)
  }

  private get nothingYet() {
    return this.translating ? 'Not translated yet' : 'Write it here'
  }

  /** What a text says in the first language, over its translation. */
  private original(read: () => Words | undefined) {
    const el = h('p', { className: 'texts-original', lang: this.first, title: languageName(this.first) })
    this.refresh.push(() => {
      const said = read()
      const all = said === undefined ? [] : typeof said === 'string' ? [said] : Object.values(said)
      el.textContent = isWritten(said) ? all.filter(Boolean).join('\n') : `Not written in ${languageName(this.first)} yet`
    })
    return el
  }

  private textMenu(name: string, called: HTMLElement): MenuAction[] {
    return [
      { label: 'New Text Below…', key: NEW_TEXT_KEY, run: () => this.newText(name) },
      { label: 'Rename…', separated: true, run: () => this.rename(name, called) },
      { label: 'Delete', danger: true, run: () => {
        this.editor.removeText(name)
        this.undoable(`${name} is deleted`)
      } },
    ]
  }

  // --- A line of the maps ----------------------------------------------------------

  private lineEntry(line: string) {
    const { editor, language } = this
    const actors = editor.lines.get(line)
    const kept = editor.isKept(line)
    const menu = createActionsMenu(`Options for ${line}`, actors
      ? [{ label: kept ? 'Translate' : 'Same in Every Language', run: () => editor.keepLine(line, !kept) }]
      : [{ label: 'Delete', danger: true, run: () => {
        editor.removeLine(line)
        this.undoable('The line is deleted')
      } }])
    return h('section', { className: 'texts-entry', 'aria-label': line },
      h('div', { className: 'texts-head' }, h('p', { className: 'texts-where' }, actors ? actors.join(', ') : 'On no map any more'), menu.el),
      h('p', { className: this.translating ? 'texts-original' : 'texts-original texts-only', title: 'Written on the World page', lang: this.first }, line),
      !this.translating ? null
        : kept ? h('p', { className: 'texts-same' }, 'Same in every language')
        : this.textarea({
          key: `line ${line}`,
          label: `${line}, ${languageName(language)}`,
          className: 'texts-words',
          language,
          read: () => {
            const words = editor.file.lines[line]?.[language]
            return typeof words === 'string' ? words : ''
          },
          write: (said) => editor.writeLine(line, language, said),
          placeholder: () => this.nothingYet,
          missing: () => editor.lineMissing(line, language),
        }))
  }

  // --- The fields ------------------------------------------------------------------

  /**
   * A field of the document, as high as what is in it: what is typed is taken a moment after the
   * last key, or when it is left. The arrows go from the words of one text to the next, as in a page.
   */
  private textarea(o: { key: string; label: string; className: string; language?: string; read(): string; write(said: string): void; placeholder(): string; missing?(): boolean; enter?(): void }) {
    const field = h('textarea', { rows: 1, spellcheck: false, 'aria-label': o.label, 'data-key': o.key, lang: o.language ?? null })
    // The same text, unseen, gives the field its height (style.css).
    const box = h('div', { className: `texts-field ${o.className}` }, field)
    const fit = () => (box.dataset.said = field.value || field.placeholder)
    /** What it shows of the texts; null until it is filled. */
    let shown: string | null = null
    let timer = 0
    const take = () => {
      clearTimeout(timer)
      if (field.value === shown) return
      shown = field.value
      o.write(field.value)
    }
    field.addEventListener('change', () => {
      // An accent apart from its letter is not in the fonts, which have the two as one character.
      const clean = field.value.trimEnd().normalize('NFC')
      if (clean !== field.value) field.value = clean
      take()
      fit()
    })
    field.addEventListener('input', (e) => {
      fit()
      clearTimeout(timer)
      // A letter being composed (Japanese) is not typed yet: its end is an input too.
      if (!(e as InputEvent).isComposing) timer = window.setTimeout(take, TYPED_MS)
    })
    field.addEventListener('compositionend', () => (timer = window.setTimeout(take, TYPED_MS)))
    field.addEventListener('keydown', (e) => {
      if (e.isComposing) return
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') field.blur()
      else if (e.key === 'Enter' && mod) {
        const name = field.closest<HTMLElement>('[data-text]')?.dataset.text
        if (name === undefined) return
        this.newText(name)
      } else if (e.key === 'Enter' && o.enter) o.enter()
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !mod && !e.altKey && !e.shiftKey && !o.enter) {
        const down = e.key === 'ArrowDown'
        if (field.selectionStart !== field.selectionEnd || field.selectionEnd !== (down ? field.value.length : 0)) return
        const fields = this.fields()
        const next = fields[fields.indexOf(field) + (down ? 1 : -1)]
        if (!next) return
        next.focus()
        const at = down ? 0 : next.value.length
        next.setSelectionRange(at, at)
      } else return
      e.preventDefault()
    })
    this.refresh.push(() => {
      const now = o.read()
      // What is being typed stays, unless the text itself changed (an undo, another app).
      if (document.activeElement !== field || (shown !== null && now !== shown)) field.value = now
      shown = now
      field.placeholder = o.placeholder()
      field.classList.toggle('missing', o.missing?.() ?? false)
      fit()
    })
    return box
  }

  /** The fields of the words, from top to bottom. */
  private fields() {
    return [...this.doc.querySelectorAll<HTMLTextAreaElement>('.texts-words textarea')]
  }

  /** The keyboard goes to the words of a text: the form it has most often. */
  private focus(name: string) {
    const entry = [...this.doc.querySelectorAll<HTMLElement>('[data-text]')].find((el) => el.dataset.text === name)
    this.goToField([...(entry?.querySelectorAll<HTMLTextAreaElement>('.texts-words textarea') ?? [])].at(-1))
  }

  private goToField(field: HTMLTextAreaElement | undefined) {
    if (!field) return
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
    ;(field.closest('.texts-entry') ?? field).scrollIntoView({ block: 'center' })
  }

  /** Goes to the next text with no words in the language shown, after the one in hand, in any section. */
  private nextMissing() {
    this.commit()
    const { editor } = this
    const { texts, lines } = editor.missing(this.language)
    const order = [...editor.names.map((n) => `t${n}`), ...editor.allLines.map((l) => `l${l}`)]
    const wanted = [...texts.map((n) => `t${n}`), ...lines.map((l) => `l${l}`)]
    // Each press goes on from the last one, or from the top of a section opened since, and starts
    // again after the end.
    const here = this.section === MAPS ? editor.allLines.map((l) => `l${l}`) : (editor.section(this.section ?? '')?.names ?? []).map((n) => `t${n}`)
    const from = this.at !== null && here.includes(this.at) ? order.indexOf(this.at) : order.indexOf(here[0]) - 1
    const next = wanted.find((w) => order.indexOf(w) > from) ?? wanted[0]
    if (next === undefined) return
    this.at = next
    const name = next.slice(1)
    if (next[0] === 't') {
      this.show(editor.sectionOf(name)!)
      return this.focus(name)
    }
    this.show(MAPS)
    this.goToField(this.fields().find((f) => f.dataset.key === `line ${name}`))
  }

  /** The text `nextMissing` last went to. */
  private at: string | null = null

  // --- Naming ----------------------------------------------------------------------

  /** Types a name in the document, in `place`: Enter or a click elsewhere takes it, Escape gives up. */
  private askName(o: { value: string; label: string; error(name: string): string | null; done(name: string | null, byKey: boolean): void; place(el: HTMLElement): void }) {
    this.commit()
    const input = textField({ value: o.value, 'aria-label': o.label, className: 'texts-naming' })
    const error = h('span', { className: 'texts-name-error', role: 'alert', hidden: true })
    const box = h('span', { className: 'texts-name-box' }, input, error)
    const check = () => {
      const wrong = input.value.trim() && input.value !== o.value ? o.error(input.value) : null
      error.hidden = !wrong
      error.textContent = wrong
      return wrong
    }
    const stop = (accept: boolean, byKey = false) => {
      if (this.naming !== me) return
      // Left as it was proposed, only Enter takes it.
      const taken = accept && (byKey || input.value !== o.value) && input.value.trim() && !check() ? input.value : null
      this.naming = null
      // The document shows what changed meanwhile, and no field any more.
      this.shape = ''
      o.done(taken, byKey)
      this.render()
    }
    const me = { stop }
    input.addEventListener('input', () => {
      // Typed as words, it is a name all the same.
      const name = input.value.toLowerCase().replace(/ /g, '-')
      const at = input.selectionStart
      if (name !== input.value) {
        input.value = name
        input.setSelectionRange(at, at)
      }
      check()
    })
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return
      if (e.key === 'Enter' && check() === null) stop(true, true)
      else if (e.key === 'Escape') stop(false, true)
      else if (e.key !== 'Enter') return
      e.preventDefault()
    })
    // Left for another app, it waits.
    input.addEventListener('blur', () => document.hasFocus() && setTimeout(() => stop(true)))
    this.naming = me
    o.place(box)
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
  }

  /** Types the name of a new text where it will be: under `after`, or last in the section. */
  private newText(after: string | null = null) {
    this.commit()
    const section = this.section === MAPS ? null : this.section
    if (section === null) return this.newSection()
    const { editor } = this
    const { names } = editor.section(section)!
    const before = after === null ? null : (names[names.indexOf(after) + 1] ?? null)
    const entry = h('section', { className: 'texts-entry texts-new' })
    this.askName({
      value: editor.nameStart(section),
      label: 'Name of the text',
      error: (typed) => editor.nameError(editor.nameTyped(typed, section)),
      place: (field) => {
        entry.append(h('div', { className: 'texts-head' }, h('p', { className: 'texts-where' }, 'Its name in the code'), field))
        const under = [...this.doc.children].find((el) => (before === null ? el.classList.contains('texts-add') : (el as HTMLElement).dataset.text === before))
        this.doc.insertBefore(entry, under ?? null)
        entry.scrollIntoView({ block: 'nearest' })
      },
      done: (typed, byKey) => {
        // Its section may have gone meanwhile (another app, git).
        if (typed === null || !editor.section(section)) return
        const name = editor.nameTyped(typed, section)
        editor.addText(name, section, before)
        this.render()
        if (byKey) this.focus(name)
      },
    })
  }

  private rename(name: string, called: HTMLElement) {
    const { editor } = this
    const section = editor.sectionOf(name)!
    this.askName({
      value: name,
      label: `New name of ${name}`,
      error: (typed) => editor.nameError(editor.nameTyped(typed, section, name), name),
      place: (field) => called.replaceWith(field),
      done: (typed) => typed !== null && editor.sectionOf(name) !== null && editor.renameText(name, editor.nameTyped(typed, section, name)),
    })
  }

  // --- The sections ------------------------------------------------------------------

  private makes(): MenuAction[] {
    return [
      { label: 'New Section…', run: () => this.newSection() },
      ...(this.section !== null && this.section !== MAPS ? [{ label: 'New Text…', key: NEW_TEXT_KEY, run: () => this.newText() }] : []),
    ]
  }

  private sectionMenu(key: string): MenuAction[] {
    const keys = this.list.actedOn(key).filter((k) => k !== MAPS)
    const remove = { key: DELETE_KEY, danger: true, run: () => this.removeSections(keys) }
    if (keys.length > 1) return [{ label: `Delete ${keys.length} Sections`, ...remove }]
    return [{ label: 'Rename…', key: RENAME_KEY, run: () => this.renameSection(key) }, { label: 'Delete', ...remove }]
  }

  /** Types the title of a new section in the list, then the name of its first text. */
  private newSection() {
    this.commit()
    this.list.nameNew(null, false, {
      label: 'Title of the section',
      error: (typed) => this.editor.sectionError(typed),
      done: (title, byKey) => {
        if (!title) return
        this.editor.addSection(title)
        this.show(title)
        if (byKey) this.newText()
      },
    })
  }

  private renameSection(key: string) {
    if (key === MAPS) return
    this.commit()
    this.list.rename(key, {
      label: `New title of ${key}`,
      error: (typed) => this.editor.sectionError(typed, key),
      done: (title, byKey) => {
        if (!title || title === key || !this.editor.section(key)) return
        this.editor.renameSection(key, title)
        if (this.section === key) this.section = title
        this.render()
        if (byKey) this.list.focus()
      },
    })
  }

  private removeSections(keys: string[]) {
    const titles = keys.filter((k) => k !== MAPS)
    if (!titles.length) return
    const texts = titles.reduce((n, title) => n + this.editor.section(title)!.names.length, 0)
    this.editor.removeSections(titles)
    this.undoable(`${titles.length > 1 ? `${titles.length} sections are` : `${titles[0]} is`} deleted${texts ? `, with ${texts} text${texts > 1 ? 's' : ''}` : ''}`)
  }

  private undoable(message: string) {
    toast(message, [{ label: 'Undo', run: () => this.editor.undo() }])
  }

  // --- Dragging ----------------------------------------------------------------------

  /** Drags a section to another place in the list. */
  private dragSection(list: HTMLElement, e: PointerEvent) {
    const key = (e.target as Element).closest<HTMLElement>('.tree-item')?.dataset.key
    if (key === undefined || key === MAPS || e.button !== 0 || e.pointerType === 'touch' || e.shiftKey || e.metaKey || e.ctrlKey) return
    const place = new Place(() => [...list.querySelectorAll<HTMLElement>('.tree-row')].filter((r) => r.querySelector<HTMLElement>('.tree-item')?.dataset.key !== MAPS))
    dragRows(list, e, {
      ghost: () => [key],
      aim: (el, y) => place.aim(!!el && list.contains(el), y),
      drop: () => this.editor.moveSection(key, place.before?.querySelector<HTMLElement>('.tree-item')?.dataset.key ?? null),
      end: () => place.clear(),
    })
  }

  /** Drags a text by its name, to another place in the document or to another section in the list. */
  private dragText(name: string, e: PointerEvent) {
    if (e.button !== 0 || e.pointerType === 'touch') return
    const place = new Place(() => [...this.doc.querySelectorAll<HTMLElement>('[data-text]')])
    let into: HTMLElement | null = null
    dragRows(this.scroll, e, {
      ghost: () => [name],
      aim: (el, y) => {
        into?.classList.remove('drop-into')
        const row = this.list.root.contains(el) ? el!.closest<HTMLElement>('.tree-row') : null
        const title = row?.querySelector<HTMLElement>('.tree-item')?.dataset.key
        into = title !== undefined && title !== MAPS && title !== this.section ? row : null
        into?.classList.add('drop-into')
        return place.aim(!into && this.scroll.contains(el), y) || !!into
      },
      drop: () => {
        if (!into) return this.editor.moveText(name, this.section!, place.before?.dataset.text ?? null)
        const title = into.querySelector<HTMLElement>('.tree-item')!.dataset.key!
        this.editor.moveText(name, title)
        this.undoable(`${name} is in ${title}`)
      },
      end: () => {
        place.clear()
        into?.classList.remove('drop-into')
      },
    })
  }

  // --- The languages -----------------------------------------------------------------

  private openLanguages() {
    const { editor, language, first } = this
    const count = (l: string) => {
      const { texts, lines } = editor.missing(l)
      return texts.length + lines.length
    }
    openMenuAt(this.languageButton, [
      ...editor.languages.map((l): MenuAction => ({ label: languageName(l), current: l === language, ...(l !== language && count(l) ? { key: String(count(l)) } : {}), run: () => this.showLanguage(l) })),
      { label: 'Add Language…', separated: true, run: () => void this.addLanguage() },
      { label: `Change ${languageName(language)}…`, run: () => void this.changeLanguage(language) },
      ...(language === first ? [] : [{ label: `Remove ${languageName(language)}`, danger: true, run: () => {
        editor.removeLanguage(language)
        this.undoable(`${languageName(language)} is removed`)
      } }]),
    ], () => this.languageButton.focus())
  }

  private async askLanguage(title: string, action: string): Promise<string | null> {
    const input = textField({ name: 'language', list: 'language-names' })
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Language', input),
      h('datalist', { id: 'language-names' }, ...commonLanguages().map((name) => h('option', { value: name }))))
    const res = await openDialog(title, body, [{ label: 'Cancel', value: 'cancel' }, { label: action, value: 'ok', kind: 'primary' }], () => this.editor.languageError(input.value))
    return res === 'ok' ? languageFrom(input.value) : null
  }

  private async addLanguage() {
    const tag = await this.askLanguage('New language', 'Add')
    if (!tag) return
    this.editor.addLanguage(tag)
    this.showLanguage(tag)
  }

  /** What is written in a language was in another all along. */
  private async changeLanguage(from: string) {
    const tag = await this.askLanguage(`${languageName(from)} is another language`, 'Change')
    if (!tag) return
    this.editor.changeLanguage(from, tag)
    this.showLanguage(tag)
  }

  // --- The fonts -----------------------------------------------------------------------

  /** The characters the texts have and the fonts have not, on a line for the fonts that lack the same. */
  private renderFonts() {
    const text = this.editor.everything
    const lacking = new Map<string, string[]>()
    for (const [name, placed] of this.app.editor.sprites) {
      if (!isFont(name)) continue
      const missing = missingCharacters(text, placed.sprite.meta.characters ?? '')
      if (missing) lacking.set(missing, [...(lacking.get(missing) ?? []), name])
    }
    this.fonts.replaceChildren(...[...lacking].map(([missing, fonts]) => {
      const shown = [...missing]
      const add = (name: string) => {
        this.app.showSprite(name)
        openWhenThere(() => this.app.editor.active === name, () => {
          toast(this.app.editor.addCharacters(missing) ?? 'Added at the end of the font: draw them there.')
        })
      }
      const names = fonts.map(fontName)
      const button = h('button', { type: 'button', className: 'small', onclick: () => {
        if (fonts.length === 1) add(fonts[0])
        else openMenuAt(button, fonts.map((name) => ({ label: fontName(name), run: () => add(name) })), () => button.focus())
      } }, fonts.length === 1 ? 'Add and draw' : 'Add and draw in…')
      return h('div', { className: 'texts-font' },
        h('span', { title: names.join(', ') }, fonts.length === 1 ? `The font ${names[0]} has no ` : `${fonts.length} fonts have no `, h('strong', {}, shown.slice(0, 24).join(' ') + (shown.length > 24 ? ' …' : ''))),
        button)
    }))
  }

  // --- The keys -----------------------------------------------------------------------

  private bindKeys() {
    window.addEventListener('keydown', (e) => {
      if (currentPage() !== 'texts' || isPlaying() || e.defaultPrevented || (e.target as HTMLElement).closest('dialog')) return
      const k = e.key.toLowerCase()
      const typing = (e.target as HTMLElement).closest('input, textarea')
      if (e.metaKey || e.ctrlKey) {
        if (k === 's') {
          this.commit()
          void this.autosave.flush()
        } else if (k === 'f' && !e.shiftKey && !e.altKey) openSearch?.() // the browser's would find in this section only
        else if (e.key === 'Enter') this.newText()
        else if (typing) return // its own undo, as it is typed
        else if (k === 'z') e.shiftKey ? this.editor.redo() : this.editor.undo()
        else if (k === 'y') this.editor.redo()
        else return
        e.preventDefault()
      } else if (e.key === 'Escape' && !typing && !(e.target as HTMLElement).closest('.menu, .tree-side')) goTo('editor')
    })
  }
}

/** Where something dragged goes among rows, shown as a line between two of them. */
class Place {
  /** The row it goes before; null: after them all. */
  before: HTMLElement | null = null

  constructor(private readonly rows: () => HTMLElement[]) {}

  /** `over`: the pointer is among the rows, so far down the page. */
  aim(over: boolean, y: number): boolean {
    this.clear()
    if (!over) return false
    const rows = this.rows()
    this.before = rows.find((r) => {
      const { top, height } = r.getBoundingClientRect()
      return y < top + height / 2
    }) ?? null
    if (this.before) this.before.classList.add('drop-before')
    else rows.at(-1)?.classList.add('drop-after')
    return true
  }

  clear() {
    for (const r of this.rows()) r.classList.remove('drop-before', 'drop-after')
  }
}
