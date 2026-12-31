// The editor's entry: opens the game folder (the local server, or the browser's storage), builds
// every page and the menu between them.
//
// ?play (?play&seed=42 with that seed) is the game alone, what an AI plays to test it while the
// person draws and the AI writes: no page is built, and nothing is written (`playOnly`), so it
// never saves an older copy of anything over theirs. Stop opens the editor.

import { App } from './pixels/app'
import { keepIOSEdge } from './iosedge'
import { followTitlebar } from './titlebar'
import { MusicPage } from './music/musicpage'
import { Project } from './project'
import { Session } from './session'
import { isTileset } from './sprite'
import { buildSettingsPage } from './settings'
import { SoundsPage } from './sounds/sfxpage'
import { buildStorePage } from './store/storepage'
import { enableSubmit, storeUrl } from './store/submit'
import { openStorage, playOnly } from './storage'
import { WorldPage } from './world/worldpage'
import { CodePage } from './code/codepage'
import { enablePages } from './menu'
import { buildBuildPage } from './play/buildpage'
import { enableSearch } from './search/searchwindow'
import { Player } from './play/play'
import { TextsPage } from './texts/textspage'
import { buildPluginsPage, loadPlugins } from './plugins/pluginspage'
import { openCode, setOpenCode } from './code/codelinks'
import { makeResizable } from './sidebar'

async function main() {
  keepIOSEdge()
  followTitlebar()
  const params = new URLSearchParams(location.search)
  if (params.has('play')) return playAlone(params)
  const storage = await openStorage()
  const project = new Project(storage)
  await project.load()
  const store = storeUrl()
  // Known before the bars are built: the plugins have a tab in each.
  const plugins = storage.kind === 'server' ? await loadPlugins() : []
  enablePages(storage.kind === 'server', plugins)
  const session = new Session(project)
  const app = new App(project, session)
  // The docked bars of the Pixels page: the sprites' list, the palette and card on the right.
  makeResizable(document.getElementById('images-panel')!, 'left')
  makeResizable(document.getElementById('side')!, 'right')
  await app.start()
  const world = new WorldPage(project, app, session)
  await world.load()
  const music = new MusicPage(project, session)
  await music.load()
  const sounds = new SoundsPage(project, session, music.instruments)
  await sounds.load()
  const texts = new TextsPage(project, session, app, world)
  await texts.load()
  enableSubmit(project, session, app, sounds)
  buildStorePage(store, project, session, { app, world, music, sounds })
  let code: CodePage | null = null
  if (storage.kind === 'server') {
    code = new CodePage(project, session, world)
    await code.load()
    openPlace(params)
    buildBuildPage(project, session, app)
    buildPluginsPage(project, session, plugins)
  }
  enableSearch(project, { app, world, music, sounds, texts, code })
  buildSettingsPage(storage, () => session.refreshSync(), {
    settings: () => project.settings,
    maps: () => world.mapSizes,
    tilesets: () => [...app.editor.sprites.keys()].filter(isTileset),
    save: async (s) => {
      await project.saveSettings(s)
      app.setTileSize(s.tileSize)
    },
    layers: {
      list: () => ({ layers: [...app.editor.layers], defaultLayer: app.editor.defaultLayer }),
      add: (name) => app.editor.addLayer(name),
      rename: (from, to) => app.editor.renameLayer(from, to),
      remove: (name) => app.editor.deleteLayer(name),
      move: (name, up) => app.editor.moveLayer(name, up),
      makeDefault: (name) => app.editor.makeDefaultLayer(name),
    },
  })
}

/** ?open=actors/hero.ts:5:3, where ?play sends a click on a line of code: opens it, once. */
function openPlace(params: URLSearchParams) {
  const m = /^(.+):(\d+):(\d+)$/.exec(params.get('open') ?? '')
  if (!m) return
  history.replaceState(null, '', location.pathname)
  openCode?.(m[1], Number(m[2]), Number(m[3]))
}

/** ?play: the game alone, from files it only reads. */
async function playAlone(params: URLSearchParams) {
  const project = new Project(playOnly(await openStorage()))
  await project.load()
  const player = new Player(project, async () => {}, () => location.assign(location.pathname))
  // A line of the code opens in the editor, which is another page here (see `openPlace`).
  setOpenCode((path, line = 1, col = 1) => location.assign(`${location.pathname}?open=${encodeURIComponent(`${path}:${line}:${col}`)}`))
  const seed = Number(params.get('seed'))
  // ?play&host: this page is a server with nobody at it (`lucarne host`, server/host.mjs).
  await player.play({ ...(params.has('seed') && Number.isInteger(seed) && seed >= 0 ? { seed } : {}), host: params.has('host') })
}

main().catch((err: Error) => {
  document.body.innerHTML = ''
  const p = document.createElement('p')
  p.className = 'fatal'
  p.textContent = `Lucarne could not start: ${err.message}`
  document.body.append(p)
  console.error(err)
})

// Installed version (without the server): works offline thanks to the service worker.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {})
}
