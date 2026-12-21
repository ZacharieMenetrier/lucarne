// The game's texts (texts.json, see server/texts.mjs) as the Languages page edits them: a row for
// each text and each line of the maps, a column for each language. Every change is one step of
// undo, kept as the file's text before and after. No DOM here: languagespage.ts shows it.

import { FORMS, NO_TEXTS, isLanguage, isWritten, parseTexts, serializeTexts, valuesIn, type TextsFile, type Words } from '../../../server/texts.mjs'
import { nameError } from '../../../server/names.mjs'
import { History, type TextChange } from '../history'
import { Model } from '../model'

/** The languages games are written in most, offered by name; any other goes by its tag. */
const COMMON = ['en', 'ar', 'bg', 'ca', 'cs', 'da', 'de', 'el', 'es', 'et', 'eu', 'fa', 'fi', 'fr', 'gl', 'he', 'hi', 'hr', 'hu', 'id', 'is', 'it', 'ja', 'ko', 'lt', 'lv', 'nl', 'no', 'pl', 'pt-BR', 'pt-PT', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'th', 'tr', 'uk', 'vi', 'zh-Hans', 'zh-Hant']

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

/** What a line of the maps is written on: the actors that say it. */
export type Lines = ReadonlyMap<string, readonly string[]>

export class TextsEditor extends Model {
  file: TextsFile = structuredClone(NO_TEXTS)
  /** The lines written on the maps and in the actors' headers now. */
  lines: Lines = new Map()
  /** Called after every change made here. */
  onEdit: () => void = () => {}
  private readonly history = new History<TextChange>((c) => (c.before.length + c.after.length) * 2)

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

  setLines(lines: Lines) {
    this.lines = lines
    this.emit()
  }

  private change(fn: (file: TextsFile) => void) {
    const before = this.text
    fn(this.file)
    const after = this.text
    if (after === before) return
    this.history.push({ before, after })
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
    this.edited()
  }

  redo() {
    const c = this.history.redo()
    if (!c) return
    this.file = parseTexts(c.after)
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
      for (const words of [...Object.values(f.texts), ...Object.values(f.lines)]) {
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
      for (const [line, words] of Object.entries(f.lines)) {
        if (!(tag in words)) continue
        delete words[tag]
        // Left with none, it is to be translated, not kept as it is (see `keepLine`).
        if (!Object.keys(words).length) delete f.lines[line]
      }
    })
  }

  // --- Texts ---------------------------------------------------------------------

  get names() {
    return Object.keys(this.file.texts)
  }

  nameError(name: string, current?: string): string | null {
    return nameError(name, 'text', 'new-game', (n) => Object.hasOwn(this.file.texts, n), current)
  }

  addText(name: string) {
    this.change((f) => void (f.texts[name] = {}))
  }

  renameText(from: string, to: string) {
    this.change((f) => void (f.texts = Object.fromEntries(Object.entries(f.texts).map(([n, words]) => [n === from ? to : n, words]))))
  }

  removeText(name: string) {
    this.change((f) => void delete f.texts[name])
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

  // --- Lines ---------------------------------------------------------------------

  /** The lines shown: those of the maps, then the translated ones no map has (any more). */
  get allLines(): string[] {
    return [...this.lines.keys(), ...Object.keys(this.file.lines).filter((l) => !this.lines.has(l))]
  }

  writeLine(line: string, language: string, said: string) {
    this.change((f) => {
      const words = Object.hasOwn(f.lines, line) ? f.lines[line] : {}
      if (said) words[language] = said
      else delete words[language]
      if (Object.keys(words).length) f.lines[line] = words
      else delete f.lines[line]
    })
  }

  /** Is that line the same in every language (a name, a word only the code reads)? It is in the file with no translation. */
  isKept(line: string) {
    return Object.hasOwn(this.file.lines, line) && Object.keys(this.file.lines[line]).length === 0
  }

  keepLine(line: string, keep: boolean) {
    this.change((f) => {
      if (keep) f.lines[line] = {}
      else delete f.lines[line]
    })
  }

  removeLine(line: string) {
    this.change((f) => void delete f.lines[line])
  }

  // --- What is left --------------------------------------------------------------

  /** What has no words in a language yet, in the order shown: texts, then lines of the maps. */
  missing(language: string): { texts: string[]; lines: string[] } {
    return {
      texts: this.names.filter((n) => !isWritten(this.file.texts[n][language])),
      lines: language === this.languages[0] ? [] : [...this.lines.keys()].filter((l) => this.lineMissing(l, language)),
    }
  }

  lineMissing(line: string, language: string) {
    if (!this.lines.has(line) || this.isKept(line)) return false
    return !Object.hasOwn(this.file.lines, line) || !isWritten(this.file.lines[line][language])
  }

  /** Everything written, in every language: what the fonts need characters for. */
  get everything(): string {
    const said = (words: Record<string, Words>) => Object.values(words).flatMap((w) => (typeof w === 'string' ? [w] : Object.values(w)))
    return [...Object.values(this.file.texts).flatMap(said), ...Object.values(this.file.lines).flatMap(said), ...this.lines.keys()].join('\n')
  }
}
