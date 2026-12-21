// The game's texts in each of its languages: texts.json, what a player reads of it, its types, and
// the Languages page's edits of it.

import { beforeEach, describe, expect, it } from 'vitest'
import { TextsEditor, formsOf, languageFrom } from '../editor/src/languages/texts'
import { loadGame } from '../runtime/engine'
import { inPhase } from '../runtime/phase'
import { players, resetSeats, setLocalPlayer } from '../runtime/players'
import { languages, lineIn, setTexts, textIn } from '../runtime/texts'
import { parseTexts, serializeTexts, textErrors, textsTypes } from '../server/texts.mjs'

const FILE = `{
  "version": 1,
  "languages": ["en", "sv", "pl"],
  "texts": {
    "new-game": { "en": "New game", "sv": "Nytt spel" },
    "coins": { "en": { "one": "{n} coin", "other": "{n} coins" }, "sv": "{n} mynt", "pl": { "one": "{n} moneta", "few": "{n} monety", "many": "{n} monet" } },
    "by": { "en": "By {who}" },
    "later": {}
  },
  "lines": {
    "Halt!": { "sv": "Stopp där!" }
  }
}
`

describe('texts.json', () => {
  it('is written as it is read, a text on each line', () => {
    expect(serializeTexts(parseTexts(FILE))).toBe(FILE)
  })

  it('may leave out what it has none of', () => {
    expect(parseTexts('{ "texts": { "hi": { "en": "Hi" } } }')).toEqual({ languages: ['en'], texts: { hi: { en: 'Hi' } }, lines: {} })
  })

  it('says each mistake at its line; a missing translation is none', () => {
    expect(textErrors(FILE)).toEqual([])
    const wrong = FILE.replace('"new-game":', '"New Game":').replace('By {who}" }', 'By {who}", "sv": "Av {vem}" }').replace('"later": {}', '"later": { "de": "Bald" }')
    expect(textErrors(wrong)).toEqual([
      { line: 5, col: 5, message: expect.stringContaining('the name of a text is lowercase') },
      { line: 7, col: 5, message: '"by" in "sv" has {vem}, which "en" has not.' },
      { line: 8, col: 5, message: '"later" is written in "de", which "languages" does not list.' },
    ])
    expect(textErrors(FILE.replace('"New game"', '5'))).toEqual([{ line: 5, col: 5, message: expect.stringContaining('"new-game" in "en" is a text') }])
    expect(textErrors(FILE.replace('"pl"]', '"polish"]'))[0].message).toContain('"polish" is not a language tag')
    expect(textErrors('{ "texts": ')[0].message).toContain('texts.json cannot be read')
  })

  it('types each text with its values, its words over it', () => {
    const { language, texts } = textsTypes(parseTexts(FILE))
    expect(language).toBe("type Language = 'en' | 'sv' | 'pl';")
    expect(texts).toContain("/** {n} coins */\n  'coins': { n: number };")
    expect(texts).toContain("'by': { who: string | number };")
    expect(texts).toContain("'new-game': Record<string, never>;")
  })
})

describe('what a player reads', () => {
  beforeEach(() => {
    resetSeats()
    setTexts(parseTexts(FILE))
  })

  it('is the text in their language, its form by number, or the first language without one', () => {
    expect(textIn('sv', 'new-game')).toBe('Nytt spel')
    expect(textIn('pl', 'new-game')).toBe('New game')
    expect([1, 2].map((n) => textIn('en', 'coins', { n }))).toEqual(['1 coin', '2 coins'])
    expect([1, 3, 5, 22].map((n) => textIn('pl', 'coins', { n }))).toEqual(['1 moneta', '3 monety', '5 monet', '22 monety'])
    expect(textIn('sv', 'by', { who: 'Ada {n}' })).toBe('By Ada {n}')
    expect(textIn('sv', 'later')).toBe('later')
    expect(() => textIn('sv', 'nope')).toThrow('No text named "nope"')
    expect(() => textIn('sv', 'toString')).toThrow('No text named')
  })

  it('is a line of a map as it was written until it is translated', () => {
    expect([lineIn('sv', 'Halt!'), lineIn('pl', 'Halt!'), lineIn('sv', 'Hello')]).toEqual(['Stopp där!', 'Halt!', 'Hello'])
  })

  it('follows their device, or the language the game sets', () => {
    setLocalPlayer('me', ['sv-SE'])
    loadGame({ texts: parseTexts(FILE) })
    const [player] = players
    const reads = () => inPhase('ui', () => [player.language, player.text('coins', { n: 2 }), player.line('Halt!')])
    expect(languages).toEqual(['en', 'sv', 'pl'])
    expect(reads()).toEqual(['sv', '2 mynt', 'Stopp där!'])
    inPhase('update', () => (player.language = 'en'))
    expect(reads()).toEqual(['en', '2 coins', 'Halt!'])
    expect(() => inPhase('update', () => (player.language = 'de'))).toThrow("one of the game's languages (en, sv, pl)")
    inPhase('update', () => (player.language = null))
    expect(reads()[0]).toBe('sv')
    expect(() => inPhase('ui', () => (player.language = 'en'))).toThrow()
    setLocalPlayer('local', [])
    // A game without texts starts on none of the one before.
    loadGame({})
    expect(languages).toEqual(['en'])
  })
})

describe('the Languages page', () => {
  const open = () => {
    const ed = new TextsEditor()
    ed.open(parseTexts(FILE))
    ed.setLines(new Map([['Halt!', ['guard']], ['Hello', ['guard', 'sign']]]))
    return ed
  }

  it('knows a language by its name, its own name or its tag', () => {
    expect(['Swedish', 'svenska', 'SV', 'pt-br', 'mi'].map(languageFrom)).toEqual(['sv', 'sv', 'sv', 'pt-BR', 'mi'])
    expect(languageFrom('swedisch')).toBe(null)
  })

  it('gives the forms a language has for whole numbers', () => {
    expect(formsOf('sv')).toEqual([{ form: 'one', numbers: '1' }, { form: 'other', numbers: '0, 2, 3…' }])
    expect(formsOf('pl').map((f) => f.form)).toEqual(['one', 'few', 'many'])
    expect(formsOf('ja').map((f) => f.form)).toEqual(['other'])
    expect(formsOf('fr').map((f) => f.form)).toEqual(['one', 'other'])
  })

  it('writes a plain text while it has one form, and each form by itself', () => {
    const ed = open()
    expect(ed.forms('coins', 'pl').length).toBe(3)
    expect(ed.forms('new-game', 'pl').length).toBe(1)
    ed.write('coins', 'sv', 'one', 'ett mynt')
    expect(ed.file.texts.coins.sv).toEqual({ one: 'ett mynt', other: '{n} mynt' })
    ed.write('coins', 'sv', 'one', '')
    expect(ed.file.texts.coins.sv).toBe('{n} mynt')
    ed.write('coins', 'sv', 'other', '')
    expect('sv' in ed.file.texts.coins).toBe(false)
  })

  it('counts what is missing: the texts, and the lines on the maps now', () => {
    const ed = open()
    expect(ed.missing('en')).toEqual({ texts: ['later'], lines: [] })
    expect(ed.missing('sv')).toEqual({ texts: ['by', 'later'], lines: ['Hello'] })
    ed.writeLine('Hello', 'sv', 'Hej')
    expect(ed.missing('sv').lines).toEqual([])
    // A name is kept as it is, until it is translated after all; removing a language leaves it so.
    ed.setLines(new Map([['Bob', ['guard']]]))
    ed.keepLine('Bob', true)
    ed.removeLanguage('pl')
    expect([ed.missing('sv').lines, ed.file.lines.Bob]).toEqual([[], {}])
    ed.keepLine('Bob', false)
    expect(ed.missing('sv').lines).toEqual(['Bob'])
    ed.setLines(new Map())
    expect(ed.allLines).toEqual(['Halt!', 'Hello'])
  })

  it('adds, changes and removes a language and a text, each one step of undo', () => {
    const ed = open()
    let edits = 0
    ed.onEdit = () => edits++
    expect(ed.languageError('Swedish')).toContain('already')
    ed.addLanguage('de')
    ed.changeLanguage('en', 'fi')
    expect(ed.languages).toEqual(['fi', 'sv', 'pl', 'de'])
    expect(ed.file.texts['new-game']).toEqual({ sv: 'Nytt spel', fi: 'New game' })
    ed.removeLanguage('sv')
    ed.removeLanguage('fi')
    expect(ed.languages).toEqual(['fi', 'pl', 'de'])
    expect(ed.file.lines).toEqual({})
    ed.renameText('by', 'author')
    expect(ed.names).toEqual(['new-game', 'coins', 'author', 'later'])
    for (let i = 0; i < 4; i++) ed.undo()
    expect(ed.text).toBe(FILE)
    expect(edits).toBe(8)
    ed.redo()
    expect(ed.languages).toEqual(['en', 'sv', 'pl', 'de'])
  })
})
