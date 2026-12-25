// The game's texts (texts.json, see server/texts.mjs) as the Texts page edits them: sections, the
// texts in each, in one language at a time. Every change is one step of undo, kept as the file's
// text before and after. No DOM here: textspage.ts shows it. The actors on the maps say texts by
// their names, which the World page picks here (`choices`) and which follow a text renamed (`onRenamed`).

import { FORMS, NO_TEXTS, isLanguage, isWritten, parseTexts, serializeTexts, valuesIn, type TextsFile, type Words } from '../../../server/texts.mjs'
import { nameError, nameFromFile, uniqueName } from '../../../server/names.mjs'
import { History, type TextChange } from '../history'
import { Model } from '../model'

/** The languages games are written in most that the engine can write, offered by name; any other goes by its tag. */
const COMMON = ['en', 'bg', 'ca', 'cs', 'da', 'de', 'el', 'es', 'et', 'eu', 'fi', 'fr', 'gl', 'hr', 'hu', 'id', 'is', 'it', 'ja', 'ko', 'lt', 'lv', 'nl', 'no', 'pl', 'pt-BR', 'pt-PT', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'tr', 'uk', 'vi', 'zh-Hans', 'zh-Hant']

const englishNames = new Intl.DisplayNames(['en'], { type: 'language' })

/** A language as a person reads it: "Swedish". */
export function languageName(tag: string): string {
  return englishNames.of(tag) ?? tag
}

export const commonLanguages = (): string[] => COMMON.map(languageName).sort((a, b) => a.localeCompare(b))

/** The tag of a language typed by its name in English, its own name, or its tag; null for none. */
export function languageFrom(typed: string): string | null {
  const said = typed.trim().toLowerCase()
  const known = COMMON.find((tag) => [tag, languageName(tag), new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? ''].some((n) => n.toLowerCase() === said))
  if (known) return known
  return isLanguage(typed.trim()) ? Intl.getCanonicalLocales(typed.trim())[0] : null
}

/** A form of a text that changes with `{n}`: its case, and the numbers it is for ("1", "2, 3, 4"). */
export interface Form {
  form: string
  numbers: string
}

/**
 * The forms a language has for whole numbers, the last one the most usual (what a text is written
 * in when it has one form). Counted from the numbers themselves: a language also names cases for
 * fractions and millions, which a game's texts do not need.
 */
export function formsOf(language: string): Form[] {
  const rule = new Intl.PluralRules(language)
  const numbers = new Map<string, number[]>()
  for (let n = 0; n <= 200; n++) {
    const form = rule.select(n)
    numbers.set(form, [...(numbers.get(form) ?? []), n])
  }
  return [...numbers]
    .sort(([a], [b]) => FORMS.indexOf(a) - FORMS.indexOf(b))
    .map(([form, ns]) => ({ form, numbers: ns.slice(0, 3).join(', ') + (ns.length > 3 ? '…' : '') }))
}

/** What a text says in one form; '' when it has none of its own. */
export function formIn(words: Words | undefined, language: string, form: string): string {
  const main = formsOf(language).at(-1)!.form
  if (words === undefined) return ''
  if (typeof words === 'string') return form === main ? words : ''
  return words[form] ?? (form === main ? (words.other ?? '') : '')
}

/** A change of the file, and the text it renames: undoing it gives the maps its old name back. */
interface Change extends TextChange {
  renamed?: readonly [from: string, to: string]
}

export class TextsEditor extends Model {
  file: TextsFile = structuredClone(NO_TEXTS)
  /** Called after every change made here. */
  onEdit: () => void = () => {}
  /** Called when a text takes another name, by a rename or its undo: the maps follow. */
  onRenamed: (from: string, to: string) => void = () => {}
  private readonly history = new History<Change>((c) => (c.before.length + c.after.length) * 2)

  get languages() {
    return this.file.languages
  }

  /** The texts as they are in the game folder now: one step of undo, when some were shown. */
  reload(file: TextsFile) {
    const before = this.text
    this.file = structuredClone(file)
    if (this.text !== before) this.history.push({ before, after: this.text })
    this.emit()
  }

  /** The texts as first read. */
  open(file: TextsFile) {
    this.file = structuredClone(file)
    this.emit()
  }

  /** texts.json, as it is saved. */
  get text() {
    return serializeTexts(this.file)
  }

  private change(fn: (file: TextsFile) => void, renamed?: Change['renamed']) {
    const before = this.text
    fn(this.file)
    const after = this.text
    if (after === before) return
    this.history.push({ before, after, renamed })
    if (renamed) this.onRenamed(...renamed)
    this.edited()
  }

  private edited() {
    this.onEdit()
    this.emit()
  }

  undo() {
    const c = this.history.undo()
    if (!c) return
    this.file = parseTexts(c.before)
    if (c.renamed) this.onRenamed(c.renamed[1], c.renamed[0])
    this.edited()
  }

  redo() {
    const c = this.history.redo()
    if (!c) return
    this.file = parseTexts(c.after)
    if (c.renamed) this.onRenamed(...c.renamed)
    this.edited()
  }

  // --- Languages -----------------------------------------------------------------

  /** Why a language typed cannot be added, or null. */
  languageError(typed: string): string | null {
    const tag = languageFrom(typed)
    if (!tag) return 'Pick a language of the list, or type its tag (sv, pt-BR).'
    return this.languages.includes(tag) ? `The game is in ${languageName(tag)} already.` : null
  }

  addLanguage(tag: string) {
    this.change((f) => void f.languages.push(tag))
  }

  /** The column is another language: its texts stay (written in the wrong one, or "en" to start). */
  changeLanguage(from: string, to: string) {
    this.change((f) => {
      f.languages[f.languages.indexOf(from)] = to
      for (const words of Object.values(f.texts)) {
        if (!(from in words)) continue
        words[to] = words[from]
        delete words[from]
      }
    })
  }

  /** Takes a language and its texts away; never the first, which the others are translated from. */
  removeLanguage(tag: string) {
    if (tag === this.languages[0]) return
    this.change((f) => {
      f.languages.splice(f.languages.indexOf(tag), 1)
      for (const words of Object.values(f.texts)) delete words[tag]
    })
  }

  // --- Sections ------------------------------------------------------------------

  get sections() {
    return this.file.sections
  }

  section(title: string) {
    return this.file.sections.find((s) => s.title === title)
  }

  /** The section a text is in. */
  sectionOf(name: string): string | null {
    return this.file.sections.find((s) => s.names.includes(name))?.title ?? null
  }

  /** What is wrong with a section's title, or null: it is only read, so any words do. */
  sectionError(title: string, current?: string): string | null {
    // JSON.parse puts keys that are numbers first: the section would not stay in its place.
    if (/^\d+$/.test(title)) return 'Add a word to the number (e.g. Chapter 1).'
    return title !== current && this.section(title) ? 'A section with this title already exists.' : null
  }

  addSection(title: string) {
    this.change((f) => void f.sections.push({ title, names: [] }))
  }

  renameSection(from: string, to: string) {
    this.change((f) => void (f.sections.find((s) => s.title === from)!.title = to))
  }

  /** Sections go with the texts in them. */
  removeSections(titles: readonly string[]) {
    this.change((f) => {
      for (const { title, names } of f.sections) if (titles.includes(title)) for (const name of names) forget(f, name)
      f.sections = f.sections.filter((s) => !titles.includes(s.title))
    })
  }

  /** Puts a section before another (null: last). */
  moveSection(title: string, before: string | null) {
    if (title === before) return
    this.change((f) => {
      const moved = f.sections.splice(f.sections.findIndex((s) => s.title === title), 1)
      f.sections.splice(placeIn(f.sections.map((s) => s.title), before), 0, ...moved)
    })
  }

  // --- Texts ---------------------------------------------------------------------

  /** Every text, in the order they are written in. */
  get names() {
    return this.file.sections.flatMap((s) => s.names)
  }

  nameError(name: string, current?: string): string | null {
    return nameError(name, 'text', 'new-game', (n) => Object.hasOwn(this.file.texts, n), current)
  }

  /** What the name of a new text starts with: names are the whole game's, so its section's comes first. */
  nameStart(section: string): string {
    const plain = section.normalize('NFD').replace(/\p{M}/gu, '')
    const start = nameFromFile(plain, '')
    return start && `${start}-`
  }

  /** The name typed for a new text, or for `current`: one left at its section's is that, or with a number. */
  nameTyped(typed: string, section: string, current?: string): string {
    const name = typed.trim()
    if (name !== this.nameStart(section)) return name
    return uniqueName(name.slice(0, -1), (n) => n !== current && Object.hasOwn(this.file.texts, n))
  }

  /** Adds a text to a section, before another (null: last). */
  addText(name: string, section: string, before: string | null = null) {
    this.change((f) => {
      f.texts[name] = {}
      const { names } = f.sections.find((s) => s.title === section)!
      names.splice(placeIn(names, before), 0, name)
    })
  }

  renameText(from: string, to: string) {
    if (from === to) return
    this.change((f) => {
      f.texts[to] = f.texts[from]
      if (f.about[from]) f.about[to] = f.about[from]
      forget(f, from)
      const { names } = f.sections.find((s) => s.names.includes(from))!
      names[names.indexOf(from)] = to
    }, [from, to])
  }

  removeText(name: string) {
    this.change((f) => {
      forget(f, name)
      const { names } = f.sections.find((s) => s.names.includes(name))!
      names.splice(names.indexOf(name), 1)
    })
  }

  /** Puts a text in a section, before another (null: last). Nothing changes in the game. */
  moveText(name: string, section: string, before: string | null = null) {
    if (name === before) return
    this.change((f) => {
      const from = f.sections.find((s) => s.names.includes(name))!.names
      from.splice(from.indexOf(name), 1)
      const to = f.sections.find((s) => s.title === section)!.names
      to.splice(placeIn(to, before), 0, name)
    })
  }

  about(name: string) {
    return this.file.about[name] ?? ''
  }

  /** Says when a text shows; '' says nothing. */
  describe(name: string, about: string) {
    this.change((f) => {
      if (about) f.about[name] = about
      else delete f.about[name]
    })
  }

  /** The forms a text is written in, in a language: several when it says a number (`{n}`). */
  forms(name: string, language: string): Form[] {
    const words = this.file.texts[name]
    const forms = formsOf(language)
    const counts = Object.values(words).some((w) => valuesIn(w).includes('n'))
    return counts ? forms : forms.slice(-1)
  }

  /** Writes a text in a language, or one form of it; '' takes it away. */
  write(name: string, language: string, form: string, said: string) {
    this.change((f) => {
      const words = f.texts[name]
      const forms = formsOf(language).map((x) => x.form)
      const main = forms.at(-1)!
      const now = Object.fromEntries(forms.map((x) => [x, x === form ? said : formIn(words[language], language, x)]).filter(([, v]) => v !== ''))
      // One form for every number is written as a plain text.
      const own = Object.keys(now)
      if (!own.length) delete words[language]
      else words[language] = own.length === 1 && own[0] === main ? now[main] : now
    })
  }

  // --- On the maps ---------------------------------------------------------------

  /** Why an actor cannot say a text, or null (runtime/texts.ts stops the game for the same). */
  problem(name: string): string | null {
    if (!Object.hasOwn(this.file.texts, name)) return `There is no text “${name}”: pick another.`
    return this.takesValues(name) ? `“${name}” takes values, which only the code can give: pick another.` : null
  }

  private takesValues(name: string) {
    return Object.values(this.file.texts[name]).some((words) => valuesIn(words).length > 0)
  }

  /** The texts an actor can say, those with every word typed in their name or in what they say. */
  choices(typed: string): { name: string; first: string }[] {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
    return this.names.filter((name) => !this.takesValues(name)).flatMap((name) => {
      const { said, first } = this.saidBy(name)
      const all = `${name} ${said}`.toLowerCase()
      return words.every((w) => all.includes(w)) ? [{ name, first }] : []
    })
  }

  /** The section a text named from a map goes in: the one its name starts with, else `open`, else the first. */
  sectionFor(name: string, open: string | null): string | null {
    const titles = this.sections.map((s) => s.title)
    const starts = titles.filter((title) => this.nameStart(title) && name.startsWith(this.nameStart(title)))
    const longest = starts.sort((a, b) => this.nameStart(b).length - this.nameStart(a).length)[0]
    return longest ?? (open !== null && titles.includes(open) ? open : (titles[0] ?? null))
  }

  /** Adds a text named from a map; a game with no section gets its first. */
  addFromMap(name: string, open: string | null) {
    const section = this.sectionFor(name, open)
    this.change((f) => {
      if (section === null) f.sections.push({ title: 'Texts', names: [] })
      f.texts[name] = {}
      f.sections.find((s) => s.title === (section ?? 'Texts'))!.names.push(name)
    })
  }

  // --- What is left --------------------------------------------------------------

  /** The texts with no words in a language yet, in the order written. */
  missing(language: string): string[] {
    return this.names.filter((n) => !isWritten(this.file.texts[n][language]))
  }

  /** A text as ⌘P finds it: by all it says, in every language, and when it shows. */
  saidBy(name: string): { said: string; first: string } {
    const words = this.file.texts[name]
    const all = [...this.languages.filter((l) => isWritten(words[l])).flatMap((l) => (typeof words[l] === 'string' ? [words[l]] : Object.values(words[l])))]
    return { said: [...all, this.about(name)].join(' '), first: all[0] ?? this.about(name) }
  }

  /** Everything written, in every language: what the fonts need characters for. */
  get everything(): string {
    const said = (words: Record<string, Words>) => Object.values(words).flatMap((w) => (typeof w === 'string' ? [w] : Object.values(w)))
    return Object.values(this.file.texts).flatMap(said).join('\n')
  }
}

/** Where to put something before `before` in a list: at its end for null. */
const placeIn = (list: readonly string[], before: string | null) => (before !== null && list.includes(before) ? list.indexOf(before) : list.length)

function forget(file: TextsFile, name: string) {
  delete file.texts[name]
  delete file.about[name]
}
