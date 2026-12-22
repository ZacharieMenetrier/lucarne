# Plugins

A plugin is a tool with a tab of its own in the editor, after Code: one that turns 3D models into
sprites, one that makes maps, anything a web page can do. Plugins are on your computer, for every
game you open, and never in a game. They need the app or `lucarne dev`.

**Plugins**, in the menu (☰), lists them. **Add .zip…** adds one someone made, and replaces the
one you have when it is a newer copy. **New plugin…** makes one. The ⋮ of each gives it as a
`.zip`, to share, or deletes it. **Open the folder** shows where they are.

## Making one

A plugin is a folder with a web page in it, and nothing else to declare:

```
~/.lucarne/plugins/        (C:\Users\you\.lucarne\plugins on Windows)
  model-to-sprite/
    index.html             its <title> is the name of the tab
    …                      whatever the page loads: scripts, styles, pictures
```

A folder put there, or made with **New plugin…**, is a tab at once, and the tab loads again each
time a file of the plugin changes. Name the folder with lowercase letters, digits, `-` and `_`. Any tool that
builds a static page works, when its addresses are relative (with Vite, `base: './'`). A `.zip` of the folder is what others add.

## The game

`lucarne` is there before the page's first script:

```js
lucarne.game                                      // the game's name: 'my-game'
await lucarne.list('sprites')                     // ['hero.json', 'hero.png', …]
await lucarne.read('sprites/hero.png')            // a Uint8Array, or null when there is none
await lucarne.readText('palette.json')            // the same, as text
await lucarne.write('sprites/hero.png', data)     // text, bytes or a Blob; replaces what is there
lucarne.onChange((path) => { … })                 // a file changed, whoever changed it
```

A plugin reaches what the editor's pages make: `game.json`, `palette.json`, `texts.json`,
`board.json`, and the files of `sprites/`, `tiles/`, `fonts/`, `maps/`, `instruments/`, `songs/`,
`sounds/` and `shaders/` ([The game folder](folder.md) says what each holds). What it writes shows
in the editor at once. Ask before replacing something the person drew: `write` does not.

It reaches nothing else: not the game's code, not other files, not the editor's page. The page has
no storage of its own either (`localStorage` throws): what it should remember, it asks again.
It can use the network, so add only plugins of people you trust with your game's art.

Opened on its own, outside the editor, the page has no `lucarne`: `if (window.lucarne)` lets one
page be both a plugin and a site.
