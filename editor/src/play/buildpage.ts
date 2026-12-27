// The Build page (#build, with the server only): makes the game's web build, build/<folder>.zip in
// the game folder, its Android app, build/<folder>.apk and .aab, its Windows app,
// build/<folder>.exe, its Mac app, build/<folder>.app.zip, and its Linux app, build/<folder>.sh
// (see server/export.mjs), one platform at a time. The app tabs show the game's icon and open its
// sprite on the Pixels page, creating it first if needed. A build saves pending editor changes and reads the files on disk, as Play does.

import { confirmDialog, h } from '../dialog'
import type { App } from '../pixels/app'
import { createEditorSwitch, createMenu, onPage } from '../menu'
import { formatTypeErrors, type TypeError } from './play'
import type { Project } from '../project'
import { makeThumb } from '../thumbs'
import { ICON_SPRITE } from '../../../server/layout.mjs'
import type { Session } from '../session'
import { DEFAULT_SETTINGS, screenSize } from '../../../runtime/game'

/** What a game is built for: the platform's name, and its files by ending (PLATFORMS, server/export.mjs). */
const PLATFORMS = {
  web: { name: 'Web', files: ['zip'] },
  android: { name: 'Android', files: ['apk', 'aab'] },
  windows: { name: 'Windows', files: ['exe'] },
  mac: { name: 'Mac', files: ['app.zip'] },
  linux: { name: 'Linux', files: ['sh'] },
} as const
type Platform = keyof typeof PLATFORMS
type Kind = (typeof PLATFORMS)[Platform]['files'][number]
const ALL = Object.keys(PLATFORMS) as Platform[]

/** A file built, as the server says (GET /__lucarne/export); the .apk's says where its key is. */
interface Built {
  path: string
  size: number
  time: number
  key?: string
}

type Builds = Record<Kind, Built | null>
type ExportResult = ({ ok: true } & Builds) | { ok: false; error: string; typeErrors?: TypeError[] }

/**
 * The largest an itch.io page shows a game well: its column is 960 pixels wide. The viewport
 * suggested is the game times the largest whole number that fits, so it shows crisp.
 */
const ITCH_MAX = { width: 960, height: 720 }

export function buildBuildPage(project: Project, session: Session, pixels: App) {
  const button = h('button', { type: 'button', className: 'primary' }, 'Build')
  const reveal = h('button', { type: 'button', className: 'small build-reveal', hidden: true }, 'Show the file')
  const status = h('p', { className: 'build-status', role: 'status', hidden: true })
  const errors = h('pre', { className: 'build-errors', hidden: true })
  const zipName = h('strong', {})
  const apkName = h('strong', {})
  const aabName = h('strong', {})
  const exeName = h('strong', {})
  const macName = h('strong', {})
  const shName = h('strong', {})
  const keyFile = h('strong', {})
  const keyNote = h('p', { hidden: true }, 'Keep a copy of ', keyFile, ', the game’s key: without it, no new build installs over the app.')
  const viewport = h('strong', {})

  /** The builds in build/ now: a new one replaces the one of its platform. */
  let current: Builds = { zip: null, apk: null, aab: null, exe: null, 'app.zip': null, sh: null }

  let selected: Platform = 'web'
  const last = h('div', { className: 'build-last muted' })
  const tabs = ALL.map((platform, index) => h('button', {
    type: 'button', role: 'tab', id: `build-tab-${platform}`, 'aria-controls': 'build-platform',
    onclick: () => select(platform),
    onkeydown: (event: KeyboardEvent) => {
      const next = {
        ArrowLeft: (index + ALL.length - 1) % ALL.length,
        ArrowRight: (index + 1) % ALL.length,
        Home: 0,
        End: ALL.length - 1,
      }[event.key]
      if (next === undefined || button.disabled) return
      event.preventDefault()
      select(ALL[next])
      tabs[next].focus()
    },
  }, PLATFORMS[platform].name))

  const showLast = (builds: Builds) => {
    current = builds
    const built = PLATFORMS[selected].files.flatMap((kind) => builds[kind] ?? [])
    const lines = built.map((b) => `${b.path.split('/').pop()} · ${formatSize(b.size)} · ${formatTime(b.time)}`)
    last.replaceChildren(...(lines.length ? lines : ['No build yet']).map((line) => h('p', { title: line }, line)))
    reveal.hidden = !built.length
    keyFile.textContent = builds.apk?.key ?? ''
    keyNote.hidden = !builds.apk
  }
  const select = (platform: Platform) => {
    if (platform !== selected) status.hidden = errors.hidden = true
    selected = platform
    tabs.forEach((tab, index) => {
      const active = ALL[index] === platform
      tab.classList.toggle('active', active)
      tab.setAttribute('aria-selected', String(active))
      tab.tabIndex = active ? 0 : -1
    })
    panel.setAttribute('aria-labelledby', `build-tab-${platform}`)
    itch.hidden = platform !== 'web'
    phone.hidden = play.hidden = platform !== 'android'
    windows.hidden = platform !== 'windows'
    mac.hidden = platform !== 'mac'
    linux.hidden = steamDeck.hidden = platform !== 'linux'
    icon.hidden = platform === 'web'
    showIcon()
    showLast(current)
  }
  const showViewport = () => {
    const size = screenSize({ ...DEFAULT_SETTINGS, ...project.settings })
    const scale = Math.max(1, Math.floor(Math.min(ITCH_MAX.width / size.width, ITCH_MAX.height / size.height)))
    viewport.textContent = `${size.width * scale} × ${size.height * scale}`
  }
  const say = (text: string, kind: 'ok' | 'error' | 'pending') => {
    status.textContent = text
    status.dataset.kind = kind
    status.hidden = false
  }
  const fail = (text: string, typeErrors?: TypeError[]) => {
    say('Build failed.', 'error')
    errors.textContent = typeErrors?.length ? `${text}\n\n${formatTypeErrors(typeErrors)}` : text
    errors.hidden = false
  }

  button.addEventListener('click', async () => {
    if (button.disabled) return
    const platform = selected
    button.disabled = true
    for (const tab of tabs) tab.disabled = true
    try {
      const replaced = PLATFORMS[platform].files.flatMap((kind) => current[kind]?.path ?? [])
      if (replaced.length && !(await confirmDialog('Replace the build?', `${replaced.join(' and ')} will be replaced by the new build.`, 'Replace', true))) return
      const started = performance.now()
      errors.hidden = true
      say('Building…', 'pending')
      // What the pages hold but have not written yet goes to disk first: a build reads the folder.
      await session.saveAll()
      const res = await fetch(`/__lucarne/export?platform=${platform}`, { method: 'POST' })
      if (!res.ok) throw new Error((await res.text()) || `Error ${res.status}`)
      const result = (await res.json()) as ExportResult
      if (result.ok) {
        showLast(result)
        say(`Built in ${((performance.now() - started) / 1000).toFixed(1)} s.`, 'ok')
      } else fail(result.error, result.typeErrors)
    } catch (err) {
      fail(`The build failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      button.disabled = false
      for (const tab of tabs) tab.disabled = false
    }
  })
  reveal.addEventListener('click', () => {
    void fetch(`/__lucarne/export/reveal?platform=${selected}`, { method: 'POST' }).catch(() => {})
  })

  // The steps on itch.io's page for a new project, its settings named as it names them.
  const itch = h('section', { className: 'build-steps' },
    h('h2', {}, 'On itch.io'),
    h('ol', {},
      h('li', {}, 'Create a new project, with Kind of project: ', h('strong', {}, 'HTML'), '.'),
      h('li', {}, 'Upload ', zipName, ' and tick ', h('strong', {}, 'This file will be played in the browser'), '.'),
      h('li', {}, 'In Embed options, set the viewport to ', viewport, ' and tick ', h('strong', {}, 'Fullscreen button'), '.')))

  const phone = h('section', { className: 'build-steps' },
    h('h2', {}, 'On a phone'),
    h('ol', {},
      h('li', {}, 'Send ', apkName, ' to the phone or tablet: by cable, by email, or from a page it is downloaded from.'),
      h('li', {}, 'Open it there, and let the app it is opened from ', h('strong', {}, 'install unknown apps'), ' when Android asks.')),
    keyNote)

  // The steps in the Play Console, its buttons named as it names them.
  const play = h('section', { className: 'build-steps' },
    h('h2', {}, 'On Google Play'),
    h('ol', {},
      h('li', {}, 'In the Play Console, ', h('strong', {}, 'Create app'), '.'),
      h('li', {}, 'In ', h('strong', {}, 'Test and release'), ', create a release and upload ', aabName, '.')))

  // What Windows says the first time a program from the internet is opened, as it says it: the
  // exe is not signed (decisions/platforms.md).
  const windows = h('section', { className: 'build-steps' },
    h('h2', {}, 'On Windows'),
    h('ol', {},
      h('li', {}, 'Send ', exeName, ' to the computer, or upload it to itch.io as a Windows download.'),
      h('li', {}, 'Open it there. The first time, Windows protects the PC from an unknown app: choose ', h('strong', {}, 'More info'), ', then ', h('strong', {}, 'Run anyway'), '.')))

  // What macOS says the first time an app from the internet is opened, its buttons named as it
  // names them: the app is not known to Apple (decisions/platforms.md).
  const mac = h('section', { className: 'build-steps' },
    h('h2', {}, 'On a Mac'),
    h('ol', {},
      h('li', {}, 'Send ', macName, ' to the Mac, or upload it to itch.io as a macOS download.'),
      h('li', {}, 'Open it there, then the app it holds. The first time, macOS does not open an app from an unknown developer: in System Settings, under ', h('strong', {}, 'Privacy & Security'), ', choose ', h('strong', {}, 'Open Anyway'), '.')))

  // How a file is allowed to run, as KDE's and GNOME's file managers name it.
  const linux = h('section', { className: 'build-steps' },
    h('h2', {}, 'On Linux'),
    h('ol', {},
      h('li', {}, 'Send ', shName, ' to the computer, or upload it to itch.io as a Linux download.'),
      h('li', {}, 'In its Properties, under Permissions, let it run ', h('strong', {}, 'as a program'), '. Then open it.')),
    h('p', {}, 'The first Linux build downloads its player, about 120 MB, and keeps it for the next ones.'))

  const steamDeck = h('section', { className: 'build-steps' },
    h('h2', {}, 'On a Steam Deck'),
    h('ol', {},
      h('li', {}, 'In Desktop Mode, copy ', h('strong', {}, `${project.name}.sh`), ' to the Deck and let it run as a program.'),
      h('li', {}, 'In Steam, ', h('strong', {}, 'Add a Non-Steam Game'), ', then ', h('strong', {}, 'Browse'), ': show all files and choose it. It then plays from Game Mode, with no Proton.')))

  // The apps' icon: the sprite `icon` as the Pixels page holds it now, or Lucarne's logo.
  const iconPicture = h('div', { className: 'build-icon-picture' })
  const iconText = h('p', {})
  const iconButton = h('button', { type: 'button', className: 'small', onclick: () => void pixels.drawIcon() })
  const icon = h('section', { className: 'build-steps' },
    h('h2', {}, 'Icon'),
    h('div', { className: 'build-icon' }, iconPicture, iconText, iconButton))
  const showIcon = () => {
    const frame = pixels.iconFrame()
    iconPicture.replaceChildren(frame ? makeThumb(frame, 64) : h('img', { src: './icon-192.png', alt: '', width: 64, height: 64 }))
    iconText.replaceChildren(...(frame
      ? ['The sprite ', h('strong', {}, ICON_SPRITE), ', its first frame.']
      : ['Lucarne’s, until the game has a sprite named ', h('strong', {}, ICON_SPRITE), '.']))
    iconButton.textContent = frame ? 'Edit' : 'Draw'
  }

  zipName.textContent = `${project.name}.zip`
  apkName.textContent = `${project.name}.apk`
  aabName.textContent = `${project.name}.aab`
  exeName.textContent = `${project.name}.exe`
  macName.textContent = `${project.name}.app.zip`
  shName.textContent = `${project.name}.sh`
  const panel = h('div', { id: 'build-platform', className: 'build-platform', role: 'tabpanel' },
    h('div', { className: 'build-row' }, last, reveal),
    h('div', { className: 'build-actions' }, status, button),
    icon, itch, phone, play, windows, mac, linux, steamDeck, errors)
  const page = h('div', { id: 'build-page' },
    h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('h1', {}, 'Build')),
    h('div', { className: 'page-body' },
      h('div', { className: 'build-sheet' },
        h('div', { className: 'tabs', role: 'tablist', 'aria-label': 'Build platform' }, ...tabs),
        panel)),
  )
  select(selected)
  document.body.append(page)

  onPage(async (p) => {
    if (p !== 'build') return
    showViewport()
    showIcon()
    if (button.disabled) return
    try {
      const res = await fetch('/__lucarne/export', { cache: 'no-store' })
      if (res.ok) {
        const builds = (await res.json()) as Builds
        if (!button.disabled) showLast(builds)
      }
    } catch {
      // The server is gone: the build button says so when pressed.
    }
  })
}

/** When a build was made: the time today, else the day too. */
function formatTime(ms: number) {
  const d = new Date(ms)
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === new Date().toDateString()) return time
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
