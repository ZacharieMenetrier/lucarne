// texts.json: every text the game writes, in each of its languages. The Languages page edits it,
// an AI or a person writes it by hand, the runtime reads it (runtime/texts.ts) and the game's
// types are made from it (gametypes.mjs). One file, a text on each line with its translations side
// by side, so that adding a text is adding a line, and adding a language is one more entry in each:
//
//   {
//     "version": 1,
//     "languages": ["en", "sv"],
//     "texts": {
//       "new-game": { "en": "New game", "sv": "Nytt spel" },
//       "coins": { "en": { "one": "{n} coin", "other": "{n} coins" }, "sv": "{n} mynt" }
//     },
//     "lines": {
//       "Halt!": { "sv": "Stopp där!" }
//     }
//   }
//
// - `languages`: the first is the one the game is written in: what is not translated shows in it.
// - `texts`: by name (names.mjs). `{n}` is a value the code gives. A text that changes with a number
//   has a form for each case of its language, chosen by `{n}` (Intl.PluralRules: one, few, many, other).
// - `lines`: what is written on the maps and in the actors' headers, by its text in the first language.
//
// A text without a translation is no mistake (it is being translated); one the game could not write
// right is, and blocks Play with its line, as a type error does (`textErrors`).

import { NAME_RE, NAME_RULE } from './names.mjs'

/** The cases a language may tell numbers apart by, as Intl.PluralRules names them. */
export const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other']

/** A game without texts.json: written in English, nothing in it. */
export const NO_TEXTS = { languages: ['en'], texts: {}, lines: {} }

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

/** Reads texts.json; throws, saying what is wrong, when it is not shaped as one. */
export function parseTexts(text) {
  const raw = JSON.parse(text)
  if (!isObject(raw)) throw new Error('it must be { "languages": […], "texts": { … } }')
  const { languages = NO_TEXTS.languages, texts = {}, lines = {} } = raw
  if (!Array.isArray(languages) || !languages.length) throw new Error('"languages" is a list of language tags: ["en", "sv"]')
  for (const tag of languages) if (!isLanguage(tag)) throw new Error(`"languages": ${JSON.stringify(tag)} is not a language tag ("en", "sv", "pt-BR")`)
  if (new Set(languages).size !== languages.length) throw new Error('"languages" lists a language twice')
  const read = (part, key) => {
    if (!isObject(part)) throw new Error(`"${key}" is an object: { "name": { "en": "…" } }`)
    return Object.fromEntries(Object.entries(part).map(([name, words]) => {
      if (!isObject(words)) throw new Error(`"${name}" gives its text in each language: { "${languages[0]}": "…" }`)
      for (const [tag, said] of Object.entries(words)) {
        const ok = typeof said === 'string' || (key === 'texts' && isObject(said) && Object.keys(said).length > 0 && Object.entries(said).every(([f, v]) => FORMS.includes(f) && typeof v === 'string'))
        if (!ok) throw new Error(`"${name}" in "${tag}" is a text${key === 'texts' ? ', or its forms by number: { "one": "{n} coin", "other": "{n} coins" }' : ''}`)
      }
      return [name, words]
    }))
  }
  return { languages, texts: read(texts, 'texts'), lines: read(lines, 'lines') }
}

/** texts.json, a text on each line, its languages in the game's order. */
export function serializeTexts({ languages, texts, lines }) {
  const inline = (v) => (typeof v === 'string' ? JSON.stringify(v) : `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }`)
  const row = ([name, words]) => {
    const tags = [...languages.filter((l) => l in words), ...Object.keys(words).filter((l) => !languages.includes(l))]
    return `    ${JSON.stringify(name)}: ${tags.length ? inline(Object.fromEntries(tags.map((l) => [l, words[l]]))) : '{}'}`
  }
  const part = (key, rows) => (rows.length ? `  "${key}": {\n${rows.map(row).join(',\n')}\n  }` : `  "${key}": {}`)
  return `{\n  "version": 1,\n  "languages": [${languages.map((l) => JSON.stringify(l)).join(', ')}],\n${part('texts', Object.entries(texts))},\n${part('lines', Object.entries(lines))}\n}\n`
}

/** Where `name` is in the file, after `"part"`: line and column, from 1. */
function placeOf(text, part, name) {
  const from = Math.max(0, text.indexOf(`"${part}"`))
  const key = JSON.stringify(name)
  let at = text.indexOf(key, from)
  // As a key, not as what a text says.
  while (at >= 0 && !/^\s*:/.test(text.slice(at + key.length, at + key.length + 20))) at = text.indexOf(key, at + 1)
  const before = text.slice(0, Math.max(0, at)).split('\n')
  return { line: before.length, col: before.at(-1).length + 1 }
}

/** What is wrong with one text, or null (the Languages page says it under the text too). */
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
    const named = /^"([^"]+)" (?:gives|in) /.exec(err.message)
    const at = /line (\d+) column (\d+)/.exec(err.message)
    return [{ ...(at ? { line: Number(at[1]), col: Number(at[2]) } : named ? placeOf(text, 'texts', named[1]) : { line: 1, col: 1 }), message: `texts.json cannot be read: ${err.message}.` }]
  }
  const errors = []
  for (const [name, words] of Object.entries(read.texts)) {
    const message = textError(name, words, read.languages)
    if (message) errors.push({ ...placeOf(text, 'texts', name), message: `${message}.` })
  }
  return errors
}

/** The types of a game's languages and texts, in lucarne.d.ts: each text's values, and its words
 * in the first language as its documentation. */
export function textsTypes({ languages, texts }) {
  const names = Object.keys(texts).filter((n) => NAME_RE.test(n))
  const language = `type Language = ${languages.map((l) => `'${l}'`).join(' | ')};`
  // Its one name is what a type error shows.
  if (!names.length) return { language, texts: `type Texts = { 'No texts yet: add one on the Languages page, or in texts.json': never };` }
  const rows = names.map((name) => {
    const words = texts[name]
    const written = languages.filter((l) => isWritten(words[l]))
    const values = [...new Set(written.flatMap((l) => valuesIn(words[l])))]
    const said = written.length ? formsOf(words[written[0]]).at(-1).replace(/\s+/g, ' ').replaceAll('*/', '*\\/') : 'Not written yet.'
    const type = values.length ? `{ ${values.map((v) => `${v}: ${v === 'n' ? 'number' : 'string | number'}`).join('; ')} }` : 'Record<string, never>'
    return `  /** ${said} */\n  '${name}': ${type};`
  })
  return { language, texts: `type Texts = {\n${rows.join('\n')}\n};` }
}
