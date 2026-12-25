// The game's texts in each of its languages (texts.json, see server/texts.mjs), and what a player
// reads of them: `player.text('new-game')` (players.ts). The texts are
// data, written on the editor's Texts page or by hand; the code names them.

import { NO_TEXTS, isWritten, valuesIn, type TextsFile, type Words } from '../server/texts.mjs'

/**
 * One of the game's languages. In a game folder, lucarne.d.ts lists the game's own (see
 * server/gametypes.mjs): `'en' | 'sv'`.
 */
export type Language = string

/**
 * The game's texts, by name, each with the values it takes. In a game folder, lucarne.d.ts
 * lists the game's own (see server/gametypes.mjs): `'coins': { n: number }`.
 */
export type Texts = Record<string, Record<string, string | number>>

/** The texts among `K` that take values (none of them is the note a game without texts has). */
type WithValues<K extends keyof Texts> = { [P in K]: {} extends Texts[P] ? never : P }[K]

/** The values a text takes: none to give when it has none. */
export type TextValues<K extends keyof Texts> = [WithValues<K>] extends [never] ? [values?: Texts[K]] : [values: Texts[K]]

/**
 * The name of a text that takes no values: what an actor's `text()` holds, and what a game's own
 * dialogue is given to say (`say(...texts: TextName[])`), for `player.text()` to read.
 */
export type TextName = { [K in keyof Texts]: {} extends Texts[K] ? K : [Texts[K]] extends [never] ? K : never }[keyof Texts]

let file: TextsFile = NO_TEXTS

const list: Language[] = [...NO_TEXTS.languages]

/**
 * The game's languages, in the order the Texts page has them: the first is the one it is written
 * in. For a language menu (`player.language = languages[i]`).
 */
export const languages: readonly Language[] = list

/** @internal Called by `loadGame`, before the game's code runs. */
export function setTexts(texts: TextsFile = NO_TEXTS) {
  file = texts
  list.splice(0, list.length, ...texts.languages)
}

const rules = new Map<string, Intl.PluralRules>()

/** The form of a text for a number: its own case, or the one any number takes. */
function formFor(words: Record<string, string>, language: string, n: unknown): string {
  let rule = rules.get(language)
  if (!rule) rules.set(language, (rule = new Intl.PluralRules(language)))
  const form = words[rule.select(Number(n))]
  return form || words.other || words.many || Object.values(words).find((w) => w !== '') || ''
}

/** What `words` say in a language, or in the first one that has them (in the game's order). */
function wordsIn(words: Record<string, Words>, language: string): [Words, string] | null {
  for (const l of [language, ...file.languages]) if (isWritten(words[l])) return [words[l], l]
  return null
}

/** @internal The text `name` in a language, its values in their places. */
export function textIn(language: string, name: string, values: Record<string, string | number> = {}): string {
  if (!Object.hasOwn(file.texts, name)) throw new Error(`No text named "${name}": add it on the Texts page, or in texts.json.`)
  const said = wordsIn(file.texts[name], language)
  // Not written in any language yet: its name shows where it goes.
  if (!said) return name
  const [words, l] = said
  const text = typeof words === 'string' ? words : formFor(words, l, values.n)
  return text.replace(/\{([A-Za-z]\w*)\}/g, (all, v: string) => (Object.hasOwn(values, v) ? String(values[v]) : all))
}

/** @internal Why an actor cannot say the text `name`, or null. */
export function textProblem(name: string): string | null {
  if (!Object.hasOwn(file.texts, name)) return 'there is none with this name. Pick another in the editor.'
  const takes = [...new Set(Object.values(file.texts[name]).flatMap(valuesIn))]
  return takes.length ? `it takes values (${takes.join(', ')}), which only the code can give. Pick another in the editor.` : null
}
