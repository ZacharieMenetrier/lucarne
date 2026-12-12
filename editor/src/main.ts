// The editor's entry: opens the game folder (the local server, or the browser's storage), builds
// every page and the menu between them, and opens straight into the game with ?play.

import { App } from './pixels/app'
import { keepIOSEdge } from './iosedge'
import { followTitlebar } from './titlebar'
import { MusicPage } from './music/musicpage'
import { Project } from './project'
import { Session } from './session'
import { isTileset } from './sprite'
import { buildSettingsPage } from './settings'
import { SoundsPage } from './sounds/sfxpage'
import { openStorage } from './storage'
import { WorldPage } from './world/worldpage'
import { CodePage } from './code/codepage'
import { enableServerPages } from './menu'
import { buildBuildPage } from './play/buildpage'

async function main() {
  keepIOSEdge()
  followTitlebar()
  const storage = await openStorage()
  const project = new Project(storage)
  await project.load()
  // The Code and Build pages need the server: without it there are no source files, only game.js.
  enableServerPages(storage.kind === 'server')
  const session = new Session(project)
  const app = new App(project, session)
  await app.start()
  const world = new WorldPage(project, app, session)
  await world.load()
  await new MusicPage(project, session).load()
  await new SoundsPage(project, session).load()
  if (storage.kind === 'server') {
    await new CodePage(project, session, world).load()
    buildBuildPage(project, session)
  }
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
  // ?play opens straight into the game (what an AI uses to test it); ?play&seed=42 with that seed.
  const params = new URLSearchParams(location.search)
  if (params.has('play')) {
    const seed = Number(params.get('seed'))
    session.play(params.has('seed') && Number.isInteger(seed) && seed >= 0 ? { seed } : {})
  }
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
