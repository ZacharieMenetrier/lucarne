// Which of a game's languages a player reads (see `player.language` in players.ts). A device
// says the languages its person reads, best first, as BCP 47 tags ("sv-SE", "en"); a game says
// the ones it is written in (texts.json). Here the two meet, with no list of languages in the engine: what
// a tag means is the browser's (Intl.Locale).

import { isLanguage } from '../server/texts.mjs'

/** At most this many languages are kept of a device: they come from the network for a guest. */
const MOST = 10

/** Norwegian: devices say "nb" or "nn", games often "no". */
const NORWEGIAN = new Set(['nb', 'nn'])

interface Tag {
  language: string
  script: string | undefined
  region: string | undefined
  /** As written, in one case. */
  exact: string
}

/** What a tag says, its script and region filled in when it leaves them out (zh-TW is written
 * in Hant); null for what is no language tag. */
function read(tag: string): Tag | null {
  if (!isLanguage(tag)) return null
  const { language, script, region } = new Intl.Locale(tag).maximize()
  return { language: NORWEGIAN.has(language) ? 'no' : language, script, region, exact: tag.toLowerCase() }
}

/** The languages of a device, as kept for its player: what is not a language is left out. */
export function readLanguages(said: unknown): string[] {
  if (!Array.isArray(said)) return []
  return said.filter((t) => typeof t === 'string' && t.length <= 35 && read(t) !== null).slice(0, MOST)
}

/**
 * The one of `offered` a person reads best: for each language of theirs in turn, the same
 * language, in the same script and region if there is a choice. The first offered when they
 * read none.
 */
export function pickLanguage(theirs: readonly string[], offered: readonly string[]): string {
  const tags = offered.map(read)
  for (const tag of theirs) {
    const want = read(tag)
    if (!want) continue
    let best = -1
    let most = 0
    tags.forEach((t, i) => {
      if (t?.language !== want.language) return
      const fits = 1 + (t.script === want.script ? 4 : 0) + (t.region === want.region ? 2 : 0) + (t.exact === want.exact ? 1 : 0)
      if (fits > most) [best, most] = [i, fits]
    })
    if (best >= 0) return offered[best]
  }
  return offered[0]
}
