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

## What the actors say

An actor points to a text, as it does to a sprite: its header declares one
([Actors](actors.md#declarations-the-code-declares-the-editor-sets)), each one placed on a map may
have another, and those with the same text say the same thing.

```ts
export default class Guard extends Actor.with({ says: text('guard-halt') }) {
  draw() {
    screen.text(screen.viewer.text(this.says), 0, -24, '#f4f4f4')
  }
}
```

The World page shows the words of the actor selected. **Click them** to write them, here, on the
Texts page. **The arrow beside them** lists the texts, to find one by its name or by what it says;
type a name no text has, and **New text** makes it and opens it. It goes in the section its name
starts with, or in the one last open.

- Prefer this to words typed in a `string()`, which only their map holds and nothing translates.
- A text renamed on the Texts page is renamed on every map. One said on a map is not deleted: pick
  another there first.
- A text that takes a value (`{n} coins`) is not in that list: only the code can give the value.
- A map that names a text the game does not have stops the game with an error naming the actor.

## In the code

- `player.text(name, values)` gives the words. Ask for them where they are drawn, in `ui()` or
  `draw()`, with `screen.viewer`: a dialogue keeps which text it shows, not its words, so that two
  players online each read their own.
- A dialogue is given names, `say(text: TextName)`: a misspelled one is a type error there too. How
  a long text is cut into boxes is the game's: one for each of its lines, for instance (the dialogue
  of [the UI](services.md#the-ui)).
- `player.language` is the language a player reads: the one that fits their device best, until the
  game sets another. A language menu is the game's own, as every menu: `languages` lists what the
  game is in, and `player.language = 'sv'` chooses. Keep the choice in the [saves](game.md), and
  set it again when the game starts; `null` is the device's again.
- `lucarne.language('sv')` tries a language from a script ([Testing](testing.md)).
