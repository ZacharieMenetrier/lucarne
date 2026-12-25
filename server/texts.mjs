// texts.json: every text the game writes, section by section, in each of its languages. The Texts
// page edits it, an AI or a person writes it by hand, the runtime reads it (runtime/texts.ts) and
// the game's types are made from it (gametypes.mjs). One file, a text on each line with its
// translations side by side, so that adding a text is adding a line, and adding a language is one
// more entry in each:
//
//   {
//     "version": 2,
//     "languages": ["en", "sv"],
//     "texts": {
//       "Title screen": {
//         "new-game": { "about": "The first choice.", "en": "New game", "sv": "Nytt spel" }
//       },
//       "Shop": {
//         "coins": { "en": { "one": "{n} coin", "other": "{n} coins" }, "sv": "{n} mynt" }
//       }
//     },
//     "lines": {
//       "Halt!": { "sv": "Stopp där!" }
//     }
//   }
//
// - `languages`: the first is the one the game is written in: what is not translated shows in it.
// - `texts`: by section, then by name (names.mjs). A section is only a place to write in: the code
//   says the name alone, as it does for a sprite in a group, so a name is in one section, and a
//   text moved to another changes nothing in the game.
// - `about`: when the text shows, for whoever writes it. The game never shows it.
// - `{n}` is a value the code gives. A text that changes with a number has a form for each case of
//   its language, chosen by `{n}` (Intl.PluralRules: one, few, many, other).
// - `lines`: what is written on the maps and in the actors' headers, by its text in the first language.
//
// A text without a translation is no mistake (it is being translated); one the game could not write
// right is, and blocks Play with its line, as a type error does (`textErrors`).

import { NAME_RE, NAME_RULE } from './names.mjs'

/** The cases a language may tell numbers apart by, as Intl.PluralRules names them. */
export const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other']

/** A game without texts.json: written in English, nothing in it. */
export const NO_TEXTS = { languages: ['en'], sections: [], texts: {}, about: {}, lines: {} }

/** Is it a language tag, as devices say it ('en', 'pt-BR')? "english" passes for one of a language
 * of seven letters: there is none. */
export function isLanguage(tag) {
  if (typeof tag !== 'string' || !/^[a-z]{2,3}(-|$)/i.test(tag)) return false
  try {
    return new Intl.Locale(tag) !== null
  } catch {
    return false
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** The words of a text, in one language, as a list: one, or its forms. */
const formsOf = (words) => (typeof words === 'string' ? [words] : Object.values(words))

/** The values a text takes, in the order they come ("{n} of {total}": n, total). */
export function valuesIn(words) {
  const out = new Set(typeof words === 'string' ? [] : ['n'])
  for (const form of formsOf(words)) for (const [, name] of form.matchAll(/\{([A-Za-z]\w*)\}/g)) out.add(name)
  return [...out]
}

/** Is there something written in that language? */
export function isWritten(words) {
  return words !== undefined && formsOf(words).some((form) => form !== '')
}

/** A mistake in the file, and the keys that lead to it. */
class Misshapen extends Error {
  constructor(message, ...keys) {
    super(message)
    this.keys = keys
  }
}

/** The words of a text or of a line, checked. */
function readWords(name, words, languages, keys) {
  if (!isObject(words)) throw new Misshapen(`"${name}" gives its text in each language: { "${languages[0]}": "…" }`, ...keys)
  const forms = keys[0] === 'texts'
  for (const [tag, said] of Object.entries(words)) {
    const ok = typeof said === 'string' || (forms && isObject(said) && Object.keys(said).length > 0 && Object.entries(said).every(([f, v]) => FORMS.includes(f) && typeof v === 'string'))
    if (!ok) throw new Misshapen(`"${name}" in "${tag}" is a text${forms ? ', or its forms by number: { "one": "{n} coin", "other": "{n} coins" }' : ''}`, ...keys)
  }
  return words
}

/** Reads texts.json; throws, saying what is wrong, when it is not shaped as one. */
export function parseTexts(text) {
  const raw = JSON.parse(text)
  if (!isObject(raw)) throw new Error('it must be { "languages": […], "texts": { … } }')
  const { version, languages = NO_TEXTS.languages, texts: written = {}, lines = {} } = raw
  if (!Array.isArray(languages) || !languages.length) throw new Error('"languages" is a list of language tags: ["en", "sv"]')
  for (const tag of languages) if (!isLanguage(tag)) throw new Error(`"languages": ${JSON.stringify(tag)} is not a language tag ("en", "sv", "pt-BR")`)
  if (new Set(languages).size !== languages.length) throw new Error('"languages" lists a language twice')
  if (!isObject(written)) throw new Error('"texts" is an object: { "Title screen": { "new-game": { "en": "…" } } }')
  if (!isObject(lines)) throw new Error('"lines" is an object: { "Halt!": { "sv": "…" } }')
  // The first version had no sections.
  const parts = version === 1 ? (Object.keys(written).length ? { Texts: written } : {}) : written
  const sections = []
  const texts = {}
  const about = {}
  for (const [title, held] of Object.entries(parts)) {
    if (!isObject(held) || Object.values(held).some((v) => typeof v === 'string')) throw new Misshapen(`"${title}" is a section, which holds texts by name: { "new-game": { "${languages[0]}": "…" } }`, 'texts', title)
    for (const [name, all] of Object.entries(held)) {
      const keys = ['texts', ...(version === 1 ? [] : [title]), name]
      if (Object.hasOwn(texts, name)) throw new Misshapen(`"${name}" is in two sections`, ...keys)
      const { about: said = '', ...words } = readWords(name, all, languages, keys)
      if (typeof said !== 'string') throw new Misshapen(`"${name}": "about" says when it shows, in one text`, ...keys)
      texts[name] = words
      if (said) about[name] = said
    }
    sections.push({ title, names: Object.keys(held) })
  }
  for (const [line, words] of Object.entries(lines)) readWords(line, words, languages, ['lines', line])
  return { languages, sections, texts, about, lines }
}

/** texts.json, a text on each line, its languages in the game's order. */
export function serializeTexts({ languages, sections, texts, about, lines }) {
  const inline = (v) => (typeof v === 'string' ? JSON.stringify(v) : `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }`)
  const row = (name, words, said) => {
    const tags = [...languages.filter((l) => l in words), ...Object.keys(words).filter((l) => !languages.includes(l))]
    const all = [...(said ? [['about', said]] : []), ...tags.map((l) => [l, words[l]])]
    return `${JSON.stringify(name)}: ${all.length ? inline(Object.fromEntries(all)) : '{}'}`
  }
  const block = (key, rows, indent) => `${indent}${JSON.stringify(key)}: ${rows.length ? `{\n${rows.join(',\n')}\n${indent}}` : '{}'}`
  return `{\n  "version": 2,\n  "languages": [${languages.map((l) => JSON.stringify(l)).join(', ')}],\n${
    block('texts', sections.map(({ title, names }) => block(title, names.map((n) => `      ${row(n, texts[n], about[n])}`), '    ')), '  ')},\n${
    block('lines', Object.entries(lines).map(([line, words]) => `    ${row(line, words)}`), '  ')}\n}\n`
}

/** Where the last of `keys` is in the file, each looked for after the one before: line and column, from 1. */
function placeOf(text, keys) {
  let at = 0
  for (const k of keys) {
    const key = JSON.stringify(k)
    let next = text.indexOf(key, at)
    // As a key, not as what a text says.
    while (next >= 0 && !/^\s*:/.test(text.slice(next + key.length, next + key.length + 20))) next = text.indexOf(key, next + 1)
    if (next < 0) break
    at = next
  }
  const before = text.slice(0, at).split('\n')
  return { line: before.length, col: before.at(-1).length + 1 }
}

/** What is wrong with one text, or null (the Texts page says it under the text too). */
export function textError(name, words, languages) {
  if (!NAME_RE.test(name)) return `"${name}": the name of a text is ${NAME_RULE} ("new-game")`
  const extra = Object.keys(words).find((tag) => !languages.includes(tag))
  if (extra !== undefined) return `"${name}" is written in "${extra}", which "languages" does not list`
  const first = languages.find((l) => isWritten(words[l]))
  if (first === undefined) return null
  const takes = valuesIn(words[first])
  for (const tag of languages) {
    if (!isWritten(words[tag])) continue
    const unknown = valuesIn(words[tag]).find((v) => !takes.includes(v))
    if (unknown !== undefined) return `"${name}" in "${tag}" has {${unknown}}, which "${first}" has not`
  }
  return null
}

/** The mistakes of a texts.json, as tsc's errors are: `{ line, col, message }`. */
export function textErrors(text) {
  let read
  try {
    read = parseTexts(text)
  } catch (err) {
    const at = /line (\d+) column (\d+)/.exec(err.message)
    return [{ ...(at ? { line: Number(at[1]), col: Number(at[2]) } : placeOf(text, err.keys ?? [])), message: `texts.json cannot be read: ${err.message}.` }]
  }
  const errors = []
  for (const { title, names } of read.sections) {
    for (const name of names) {
      const message = textError(name, read.texts[name], read.languages)
      if (message) errors.push({ ...placeOf(text, ['texts', title, name]), message: `${message}.` })
    }
  }
  return errors
}

/** The types of a game's languages and texts, in lucarne.d.ts: each text's values, and as its
 * documentation its words in the first language, then when it shows. */
export function textsTypes({ languages, texts, about }) {
  const names = Object.keys(texts).filter((n) => NAME_RE.test(n))
  const language = `type Language = ${languages.map((l) => `'${l}'`).join(' | ')};`
  // Its one name is what a type error shows.
  if (!names.length) return { language, texts: `type Texts = { 'No texts yet: add one on the Texts page, or in texts.json': never };` }
  const rows = names.map((name) => {
    const words = texts[name]
    const written = languages.filter((l) => isWritten(words[l]))
    const values = [...new Set(written.flatMap((l) => valuesIn(words[l])))]
    const doc = (text) => text.replace(/\s+/g, ' ').replaceAll('*/', '*\\/')
    const said = doc(written.length ? formsOf(words[written[0]]).at(-1) : 'Not written yet.') + (about[name] ? ` (${doc(about[name])})` : '')
    const type = values.length ? `{ ${values.map((v) => `${v}: ${v === 'n' ? 'number' : 'string | number'}`).join('; ')} }` : 'Record<string, never>'
    return `  /** ${said} */\n  '${name}': ${type};`
  })
  return { language, texts: `type Texts = {\n${rows.join('\n')}\n};` }
}
