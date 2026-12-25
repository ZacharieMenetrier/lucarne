# Texts

Everything a game says is in one file, `texts.json`, section by section, in each of its languages.
The code calls a text by its name, and each player reads it in their own language, online too:

```ts
// services/game.ts
ui() {
  screen.text(screen.viewer.text('coins', { n: this.coins }), 8, 8, '#f4f4f4')     // "3 mynt"
}
```

The **Texts** page of the editor and an edit of the file do the same thing: each shows the
other's changes at once.

## The Texts page

The sections are on the left; the one open reads as a page, from top to bottom. Over each text, in
small letters, when it shows, and at the right its name in the code. Click any of them to write.

- **To add a text**, press **Text** at the end of a section, or ⌘Enter (Ctrl+Enter) in the text it
  goes after. Type its name, which starts with its section's, then Enter, then what it says.
  Enter starts a new line; ↑ and ↓ go on to the text above or below.
- **To move a text**, drag its name: between two others, or onto another section in the list. A
  section is only a place to write in: moving a text changes nothing in the code.
- **To add a section**, press **+** over the list. Drag sections to put them in order.
- **To find a text**, press ⌘P (or ⌘F) and type its name, or words it says, in any language.

**The button at the top right is the language shown**: it goes from one to another, with how many
texts each still lacks, and adds, changes or removes one. In another language than the first, each
text has the original over it, to translate from. What is not translated yet is counted over the
page and by each section: press the count to go to the next one.

Play, from this page, is in the language shown; from any other, it is in your device's.

- A text with `{n}` has a line for each form its language needs, with the numbers it is for. One left
  empty reads as the last.
- When a font has no cell for a character of the texts, the page says which. **Add and draw** gives
  the font a cell for each, to draw them in ([Fonts](services.md#text-and-ui)).

## texts.json

A text on each line, in its section, its languages side by side:

```json
{
  "version": 2,
  "languages": ["en", "sv"],
  "texts": {
    "Title screen": {
      "new-game": { "about": "The first choice.", "en": "New game", "sv": "Nytt spel" }
    },
    "Shop": {
      "coins": { "en": { "one": "{n} coin", "other": "{n} coins" }, "sv": "{n} mynt" },
      "greeting": { "about": "When you come in.", "en": "Hello, {name}!", "sv": "Hej, {name}!" }
    }
  },
  "lines": {
    "Nice weather today.": { "sv": "Fint väder i dag." }
  }
}
```

- **To add a text**, add a line to a section: its name (lowercase letters, digits, `-` and `_`), and
  what it says in each language. The code says the name alone, so a name is in one section only.
- **`about`** is when the text shows, for whoever writes it. The game never shows it; the code editor
  does, over the name.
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

## What is written on the maps

An actor's `text('…')` and `lines('…')` ([Actors](actors.md)) are written on the World page in the
game's first language. Once the game has a second one, they are listed after the sections, under
**On the maps**, with only the translation to fill in. The actor shows them through the player who
looks:

```ts
draw() {
  screen.text(screen.viewer.line(this.says), 0, -24, '#f4f4f4')
}
```

A line with no translation shows as it was written. A line changed on its map is a new one: the
translation of the old one stays at the end of the list, to copy or delete. A line written as a name is
(`desert-chest`: lowercase, no space) is one the code goes by, and is not listed. For another that
is not translated, such as a person's name, **Same in Every Language** in its menu stops asking
(`"Bob": {}` in `lines`).

## In the code

- `player.text(name, values)` and `player.line(line)` give the words. Ask for them where they are
  drawn, in `ui()` or `draw()`, with `screen.viewer`: a dialogue keeps which line it shows, not its
  words, so that two players online each read their own.
- `player.language` is the language a player reads: the one that fits their device best, until the
  game sets another. A language menu is the game's own, as every menu: `languages` lists what the
  game is in, and `player.language = 'sv'` chooses. Keep the choice in the [saves](game.md), and
  set it again when the game starts; `null` is the device's again.
- `lucarne.language('sv')` tries a language from a script ([Testing](testing.md)).
