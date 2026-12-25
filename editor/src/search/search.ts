// What ⌘P finds, without the DOM (searchwindow.ts shows it): everything the game folder holds,
// by its name and its kind. A thing is a file of the game, so its path says all of it.
//
// Every word typed must be found, in any order: in the name ("yellow tree" finds
// city-tree-yellow), or as the kind ("chest sound", "maps"). What matches the name best comes
// first. Only when nothing does, a word may be one letter off.

import {
  ACTORS_DIR,
  CODE_DIR,
  FONTS_DIR,
  INSTRUMENTS_DIR,
  MAPS_DIR,
  RENDER_FILE,
  SERVICES_DIR,
  SHADERS_DIR,
  SONGS_DIR,
  SOUNDS_DIR,
  SPRITES_DIR,
  TILES_DIR,
  TEXTS_FILE,
  classFile,
  shaderIn,
} from '../../../server/layout.mjs'
import { isTextFile, placeOf } from '../code/code'

/** In the order of the editors, as the switch at the top has them: it settles ties. `words` are a
 * text of the Texts page, `text` a text file of the code. */
const KINDS = ['sprite', 'tileset', 'font', 'map', 'song', 'sound', 'instrument', 'words', 'actor', 'service', 'code', 'text', 'shader', 'pipeline'] as const
export type Kind = (typeof KINDS)[number]

const FOLDERS: Readonly<Record<string, Kind>> = {
  [SPRITES_DIR]: 'sprite',
  [TILES_DIR]: 'tileset',
  [FONTS_DIR]: 'font',
  [MAPS_DIR]: 'map',
  [SONGS_DIR]: 'song',
  [SOUNDS_DIR]: 'sound',
  [INSTRUMENTS_DIR]: 'instrument',
  [ACTORS_DIR]: 'actor',
  [SERVICES_DIR]: 'service',
  [CODE_DIR]: 'code',
  [SHADERS_DIR]: 'shader',
}

export interface Thing {
  kind: Kind
  /** Its name as the game says it: its path in its folder, without its ending; an actor's, a
   * service's or a shader's is its file's alone. */
  name: string
  /** Its file: what tells it from every other. */
  path: string
  /** The words of its name, and those of its kind: what is typed is looked for in them. */
  words: readonly string[]
  kindWords: readonly string[]
  /** What a text of the game says, found after the names: whoever looks for one knows its words. */
  said?: readonly string[]
}

/** The path of a text of the game: texts.json holds them all. */
export const textPath = (name: string) => `${TEXTS_FILE}#${name}`

/** A text of the game, with all it says. */
export const withWords = (thing: Thing, said: string): Thing => ({ ...thing, said: wordsOf(said) })

/** The words of a name or of what is typed: hero_run, hero-run and HeroRun are "hero" and "run". */
function wordsOf(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

/** The thing a file of the game is, or null for one nothing opens. The engine's pipeline and
 * base shaders are named as the game's copies would be (see `placeOf`). */
export function thingAt(path: string): Thing | null {
  if (path.startsWith(textPath(''))) {
    const name = path.slice(textPath('').length)
    return { kind: 'words', name, path, words: wordsOf(name), kindWords: ['text', 'texts'] }
  }
  const place = placeOf(path)
  const cut = place.indexOf('/')
  const kind = place === RENDER_FILE ? 'pipeline' : isTextFile(place) ? 'text' : FOLDERS[place.slice(0, Math.max(0, cut))]
  if (!kind) return null
  const inside = place.slice(cut + 1).replace(/\.[^./]+$/, '')
  const name = classFile(place)?.name ?? shaderIn(place) ?? inside
  // The folders it is in find it too, after what is named so.
  const folders = wordsOf(inside.slice(0, inside.length - name.length))
  // The folder's name says the kind too (tiles), and so does the ending (ts, glsl): a path
  // typed whole is found. A song is what the Music page holds.
  const file = [...(cut < 0 ? [] : [place.slice(0, cut)]), place.slice(place.lastIndexOf('.') + 1)]
  return { kind, name, path, words: wordsOf(name), kindWords: [kind, `${kind}s`, ...file, ...folders, ...(kind === 'song' ? ['music'] : [])] }
}

/** Is `typed` the start of `word`, but for one letter wrong, missing, added, or swapped with the next? */
function nearly(typed: string, word: string): boolean {
  if (typed.length < 4) return false
  let i = 0
  while (i < typed.length && typed[i] === word[i]) i++
  // The first letter is right: otherwise "cart" would find "dart".
  if (i === 0) return false
  return word.startsWith(typed.slice(i + 1), i + 1) || word.startsWith(typed.slice(i), i + 1) || word.startsWith(typed.slice(i + 1), i)
    || (typed[i] === word[i + 1] && typed[i + 1] === word[i] && word.startsWith(typed.slice(i + 2), i + 2))
}

/** The rank of a word that is the kind: after the words of names, and those they start with. */
const KIND = 2

/** How well one word typed is found in a thing, 0 the best; Infinity when it is not. */
function rankOf(typed: string, thing: Thing, loose: boolean): number {
  const at = (found: (word: string) => boolean) => {
    const i = thing.words.findIndex(found)
    // The first word of a name says what it is, more than those after.
    return i < 0 ? Infinity : i === 0 ? 0 : 0.5
  }
  const best = Math.min(at((w) => w === typed), 1 + at((w) => w.startsWith(typed)))
  if (best < Infinity) return best
  // A whole kind comes before a word that only holds its letters: "actor" is not in "factory".
  if (thing.kindWords.includes(typed)) return KIND
  if (thing.words.join('').includes(typed)) return KIND + 1
  // The start of a kind, from three letters: two would bring every sprite and sound with "s".
  if (typed.length > 2 && thing.kindWords.some((w) => w.startsWith(typed))) return KIND + 2
  if (thing.said?.some((w) => (typed.length > 2 ? w.startsWith(typed) : w === typed))) return KIND + 1.5
  if (loose && [...thing.words, ...thing.kindWords].some((w) => nearly(typed, w))) return KIND + 3
  return Infinity
}

const byName = (a: Thing, b: Thing) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.name.localeCompare(b.name, 'en', { numeric: true })

/**
 * What is found, the best first. With nothing typed, everything: the things of `recent` (their
 * paths, the last opened first), then the others kind by kind.
 */
export function search(things: readonly Thing[], typed: string, recent: readonly string[] = []): Thing[] {
  const words = wordsOf(typed)
  if (!words.length) {
    const place = new Map(recent.map((path, i) => [path, i]))
    const at = (t: Thing) => place.get(t.path) ?? recent.length
    return [...things].sort((a, b) => at(a) - at(b) || byName(a, b))
  }
  const whole = words.join('')
  const ranked = (loose: boolean) => things.flatMap((thing) => {
    // The very name typed comes before all.
    const ranks = words.map((w) => rankOf(w, thing, loose))
    const rank = thing.words.join('') === whole ? -1 : ranks.reduce((sum, r) => sum + r, 0)
    // The shorter the name, the more of it was typed; a kind alone lists its things by name.
    const kindOnly = ranks.every((r) => r === KIND || r === KIND + 2)
    return rank < Infinity ? [{ thing, rank, length: kindOnly ? 0 : thing.name.length }] : []
  })
  const exact = ranked(false)
  return (exact.length ? exact : ranked(true))
    .sort((a, b) => a.rank - b.rank || a.length - b.length || byName(a.thing, b.thing))
    .map((r) => r.thing)
}

/** How many things opened last are remembered. */
const RECENT = 12

/** The things opened last, once `path` is opened. */
export function opened(recent: readonly string[], path: string): string[] {
  return [path, ...recent.filter((p) => p !== path)].slice(0, RECENT)
}

/**
 * The first lines of a file that say what it is, for its preview: every file starts with the
 * same imports, so they are passed over, and so are the empty lines.
 */
export function tellingLines(text: string, count: number): string[] {
  const lines = text.replace(/^import\s*(?:[\w$*{][^'"]*?\bfrom\s*)?(['"])[^'"\n]*\1.*$/gm, '').split('\n')
  return lines.filter((line) => line.trim()).slice(0, count).map((line) => line.replace(/\t/g, '  '))
}
