# Languages

A game's texts are in one file, `texts.json`, in each of its languages. The code names a text,
and each player reads it in their own language, online too:

```ts
// services/game.ts
ui() {
  screen.text(screen.viewer.text('coins', { n: this.coins }), 8, 8, '#f4f4f4')     // "3 mynt"
}
```

The **Languages** page of the editor and an edit of the file do the same thing: each shows the
other's changes at once.

## texts.json

A text on each line, its languages side by side:

```json
{
  "version": 1,
  "languages": ["en", "sv"],
  "texts": {
    "new-game": { "en": "New game", "sv": "Nytt spel" },
    "coins": { "en": { "one": "{n} coin", "other": "{n} coins" }, "sv": "{n} mynt" },
    "greeting": { "en": "Hello, {name}!", "sv": "Hej, {name}!" }
  },
  "lines": {
    "Nice weather today.": { "sv": "Fint väder i dag." }
  }
}
```

- **To add a text**, add a line to `texts`: its name (lowercase letters, digits, `-` and `_`),
  and what it says in each language.
- **To add a language**, add its tag to `languages` and its words to each text. A tag is what
  devices say: `en`, `sv`, `pt-BR`, `zh-Hant` (`ja` is Japanese, not `jp`).
- **The first language** is the one the game is written in. A text not translated yet shows in it,
  and does not stop Play.
- **`{name}`** is a value the code gives, in the place each language wants it. A misspelled text or
  a missing value is a type error, which blocks Play.
- **A text that changes with a number** has a form for each case of its language, chosen by `{n}`:
  `one` and `other` in English; `one`, `few` and `many` in Polish and Russian. One plain text does
  for every number (`"{n} mynt"`).
- **`lines`** translates what is written on the maps, by what it says there (below).

## The Languages page

Each row is a text and each column a language. **Text** and **Language** add one; the menu of a row
renames or deletes it, the menu of a column changes or removes the language. Enter goes to the
field below, Shift+Enter starts a new line in it.

- What is not translated is lit, and counted over its column: press the count to go to the next one.
- A text with `{n}` has a field for each form, with the numbers it is for. One left empty reads as
  the last.
- When a font has no cell for a character of the texts, the page says which. **Add and draw** gives
  the font a cell for each, to draw them in ([Fonts](services.md#text-and-ui)).
- **Play in** is the language the game plays in when you press Play.

## What is written on the maps

An actor's `text('…')` and `lines('…')` ([Actors](actors.md)) are written on the World page in the
game's first language. They are listed by themselves under **On the maps**, with only the
translation to fill in. The actor shows them through the player who looks:

```ts
draw() {
  screen.text(screen.viewer.line(this.says), 0, -24, '#f4f4f4')
}
```

A line with no translation shows as it was written. A line changed on its map is a new one: the
translation of the old one stays at the end of the list, to copy or delete. For a name, or a word
only the code reads, **Same in every language** in the row's menu stops asking for a translation
(`"key": {}` in `lines`).

## In the code

- `player.text(name, values)` and `player.line(line)` give the words. Ask for them where they are
  drawn, in `ui()` or `draw()`, with `screen.viewer`: a dialogue keeps which line it shows, not its
  words, so that two players online each read their own.
- `player.language` is the language a player reads: the one that fits their device best, until the
  game sets another. A language menu is the game's own, as every menu: `languages` lists what the
  game is in, and `player.language = 'sv'` chooses. Keep the choice in the [saves](game.md), and
  set it again when the game starts; `null` is the device's again.
- `lucarne.language('sv')` tries a language from a script ([Testing](testing.md)).
