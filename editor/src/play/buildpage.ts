// The Build page (#build, with the server only): makes the game's web build, build/<folder>.zip in
// the game folder, its Android app, build/<folder>.apk, and its Windows app, build/<folder>.exe
// (see server/export.mjs), one platform at a time.
// It shows them in their folder, and says what to do with each. The apps show the game's icon,
// the sprite `icon`, with a button that opens it on the Pixels page (made first when missing). A build is made from the files
// on disk: what the editor has not saved yet is saved first, as Play does.

import { confirmDialog, h } from '../dialog'
import type { App } from '../pixels/app'
import { createEditorSwitch, createMenu, onPage } from '../menu'
import { formatTypeErrors, type TypeError } from './play'
import type { Project } from '../project'
import { makeThumb } from '../thumbs'
import { ICON_SPRITE } from '../../../server/layout.mjs'
import type { Session } from '../session'
import { DEFAULT_SETTINGS, screenSize } from '../../../runtime/game'

/** What a game is built into, by the ending of its file, as a person knows it. */
const KINDS = { zip: 'Web', apk: 'Android', exe: 'Windows' } as const
type Kind = keyof typeof KINDS
const ALL = Object.keys(KINDS) as Kind[]

/** A build, as the server says (GET /__lucarne/export); the Android app's says where its key is. */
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
  const exeName = h('strong', {})
  const keyFile = h('strong', {})
  const keyNote = h('p', { hidden: true }, 'Keep a copy of ', keyFile, ', the game’s key: without it, no new build installs over the app.')
  const viewport = h('strong', {})

  /** The builds in build/ now: a new one replaces the one of its kind. */
  let current: Builds = { zip: null, apk: null, exe: null }

  let selected: Kind = 'zip'
  const last = h('p', { className: 'build-last muted' })
  const tabs = ALL.map((kind, index) => h('button', {
    type: 'button', role: 'tab', id: `build-tab-${kind}`, 'aria-controls': 'build-platform',
    onclick: () => select(kind),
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
  }, KINDS[kind]))

  const showLast = (builds: Builds) => {
    current = builds
    const built = builds[selected]
    last.textContent = built ? `${built.path.split('/').pop()} · ${formatSize(built.size)} · ${formatTime(built.time)}` : 'No build yet'
    last.title = last.textContent
    reveal.hidden = !built
    keyFile.textContent = builds.apk?.key ?? ''
    keyNote.hidden = !builds.apk
  }
  const select = (kind: Kind) => {
    if (kind !== selected) status.hidden = errors.hidden = true
    selected = kind
    tabs.forEach((tab, index) => {
      const active = ALL[index] === kind
      tab.classList.toggle('active', active)
      tab.setAttribute('aria-selected', String(active))
      tab.tabIndex = active ? 0 : -1
    })
    panel.setAttribute('aria-labelledby', `build-tab-${kind}`)
    itch.hidden = kind !== 'zip'
    android.hidden = kind !== 'apk'
    windows.hidden = kind !== 'exe'
    icon.hidden = kind === 'zip'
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
    const kind = selected
    button.disabled = true
    for (const tab of tabs) tab.disabled = true
    try {
      const replaced = current[kind]?.path
      if (replaced && !(await confirmDialog('Replace the build?', `${replaced} will be replaced by the new build.`, 'Replace', true))) return
      const started = performance.now()
      errors.hidden = true
      say('Building…', 'pending')
      // What the pages hold but have not written yet goes to disk first: a build reads the folder.
      await session.saveAll()
      const res = await fetch(`/__lucarne/export?kinds=${kind}`, { method: 'POST' })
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
    void fetch(`/__lucarne/export/reveal?kind=${selected}`, { method: 'POST' }).catch(() => {})
  })

  // The steps on itch.io's page for a new project, its settings named as it names them.
  const itch = h('section', { className: 'build-steps' },
    h('h2', {}, 'On itch.io'),
    h('ol', {},
      h('li', {}, 'Create a new project, with Kind of project: ', h('strong', {}, 'HTML'), '.'),
      h('li', {}, 'Upload ', zipName, ' and tick ', h('strong', {}, 'This file will be played in the browser'), '.'),
      h('li', {}, 'In Embed options, set the viewport to ', viewport, ' and tick ', h('strong', {}, 'Fullscreen button'), '.')))

  const android = h('section', { className: 'build-steps' },
    h('h2', {}, 'On Android'),
    h('ol', {},
      h('li', {}, 'Send ', apkName, ' to the phone or tablet: by cable, by email, or from a page it is downloaded from.'),
      h('li', {}, 'Open it there, and let the app it is opened from ', h('strong', {}, 'install unknown apps'), ' when Android asks.')),
    keyNote)

  // What Windows says the first time a program from the internet is opened, as it says it: the
  // exe is not signed (decisions/platforms.md).
  const windows = h('section', { className: 'build-steps' },
    h('h2', {}, 'On Windows'),
    h('ol', {},
      h('li', {}, 'Send ', exeName, ' to the computer, or upload it to itch.io as a Windows download.'),
      h('li', {}, 'Open it there. The first time, Windows protects the PC from an unknown app: choose ', h('strong', {}, 'More info'), ', then ', h('strong', {}, 'Run anyway'), '.')))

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
  exeName.textContent = `${project.name}.exe`
  const panel = h('div', { id: 'build-platform', className: 'build-platform', role: 'tabpanel' },
    h('div', { className: 'build-row' }, last, reveal),
    h('div', { className: 'build-actions' }, status, button),
    icon, itch, android, windows, errors)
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
