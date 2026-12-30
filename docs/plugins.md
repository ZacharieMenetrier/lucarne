# Plugins

A plugin is a tool with a page of its own in the editor: one that turns 3D models into
sprites, one that makes maps, anything a web page can do. Plugins are on your computer, for every
game you open, and never in a game. They need the app or `lucarne dev`.

**Plugins**, in the menu (☰), lists them: a click on one opens it. **Pin** puts its tab in the top
bar, after Code, in every game, and **Unpin** takes it out; none is pinned until you pin it.
**Add .zip…** adds one someone made, and replaces the one you have when it is a newer copy.
**Open the folder** shows where they are, to make one. The ⋮ of each gives it as a `.zip`, to
share, or deletes it.

## Making one

A plugin is a folder with a web page in it, and nothing else to declare:

```
~/.lucarne/plugins/        (C:\Users\you\.lucarne\plugins on Windows)
  model-to-sprite/
    index.html             its <title> is the plugin's name, on the Plugins page and its tab
    …                      whatever the page loads: scripts, styles, pictures
```

A folder put there is on the Plugins page at once, and its page loads again each time a file of
the plugin changes. Name the folder with lowercase letters, digits, `-` and `_`. Any tool that builds a static
page works, when its addresses are relative (with Vite, `base: './'`). A `.zip` of the folder is
what others add.

A whole plugin, which counts the game's sprites and draws one:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Model to sprite</title>
  <style>
    body { margin: 0; padding: 24px; background: #161616; color: #eee; font: 14px system-ui; }
  </style>
</head>
<body>
  <p id="sprites"></p>
  <button id="make">Make a sprite</button>
  <script type="module">
    async function show() {
      const files = await lucarne.list('sprites')
      document.querySelector('#sprites').textContent = files.filter((f) => f.endsWith('.png')).length + ' sprites in ' + lucarne.game
    }
    document.querySelector('#make').onclick = async () => {
      const canvas = new OffscreenCanvas(16, 16)
      const c = canvas.getContext('2d')
      c.fillStyle = '#e43b44'
      c.fillRect(4, 4, 8, 8)
      await lucarne.write('sprites/from-plugin.png', await canvas.convertToBlob())
    }
    lucarne.onChange(show)
    show()
  </script>
</body>
</html>
```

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
