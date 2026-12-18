// The Build page (#build, with the server only): makes the game's web build, build/<folder>.zip in
// the game folder, and its Android app, build/<folder>.apk (see server/export.mjs): those ticked.
// It shows them in their folder, and says what to do with each. A build is made from the files
// on disk: what the editor has not saved yet is saved first, as Play does.

import { confirmDialog, h } from '../dialog'
import { createEditorSwitch, createMenu, onPage } from '../menu'
import { formatTypeErrors, type TypeError } from './play'
import type { Project } from '../project'
import type { Session } from '../session'
import { DEFAULT_SETTINGS, screenSize } from '../../../runtime/game'

/** What a game is built into, by the ending of its file, as a person knows it. */
const KINDS = { zip: 'Web', apk: 'Android' } as const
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

/** What was ticked last on this computer, for every game: where a person shares their games. */
const KINDS_KEY = 'lucarne-build-kinds'

/** The kinds ticked last: all of them the first time. */
function lastKinds(): Kind[] {
  try {
    const kept = localStorage.getItem(KINDS_KEY)
    if (kept !== null) return ALL.filter((kind) => kept.split(',').includes(kind))
  } catch {}
  return ALL
}

/**
 * The largest an itch.io page shows a game well: its column is 960 pixels wide. The viewport
 * suggested is the game times the largest whole number that fits, so it shows crisp.
 */
const ITCH_MAX = { width: 960, height: 720 }

export function buildBuildPage(project: Project, session: Session) {
  const button = h('button', { type: 'button', className: 'primary' }, 'Build')
  const reveal = h('button', { type: 'button', className: 'small', hidden: true }, 'Show the file')
  const status = h('p', { className: 'build-status', role: 'status', hidden: true })
  const errors = h('pre', { className: 'build-errors', hidden: true })
  const zipName = h('strong', {})
  const apkName = h('strong', {})
  const keyFile = h('strong', {})
  const keyNote = h('p', { hidden: true }, 'Keep a copy of ', keyFile, ', the game’s key: without it, no new build installs over the app.')
  const viewport = h('strong', {})

  /** The builds in build/ now: a new one replaces the one of its kind. */
  let current: Builds = { zip: null, apk: null }

  // One line for each kind: ticked or not, its name, and its last build.
  const lines = ALL.map((kind) => {
    const tick = h('input', { type: 'checkbox', checked: lastKinds().includes(kind) })
    const last = h('span', { className: 'muted' })
    tick.addEventListener('change', () => {
      button.disabled = !ticked().length
      try {
        localStorage.setItem(KINDS_KEY, ticked().join(','))
      } catch {}
    })
    return { kind, tick, last, row: h('label', { className: 'build-kind' }, tick, h('strong', {}, KINDS[kind]), last) }
  })
  const ticked = () => lines.filter((l) => l.tick.checked).map((l) => l.kind)
  button.disabled = !ticked().length

  const showLast = (builds: Builds) => {
    current = builds
    zipName.textContent = `${project.name}.zip`
    apkName.textContent = `${project.name}.apk`
    for (const { kind, last } of lines) {
      const built = builds[kind]
      last.textContent = built ? `${built.path.split('/').pop()} · ${formatSize(built.size)} · ${formatTime(built.time)}` : 'No build yet'
    }
    reveal.hidden = ALL.every((kind) => !builds[kind])
    keyFile.textContent = builds.apk?.key ?? ''
    keyNote.hidden = !builds.apk
  }
  const showViewport = () => {
    const size = screenSize({ ...DEFAULT_SETTINGS, ...project.settings })
    const scale = Math.max(1, Math.floor(Math.min(ITCH_MAX.width / size.width, ITCH_MAX.height / size.height)))
    viewport.textContent = `${size.width * scale} × ${size.height * scale}`
  }
  const say = (text: string, kind: 'ok' | 'error') => {
    status.textContent = text
    status.dataset.kind = kind
    status.hidden = false
  }
  const fail = (text: string, typeErrors?: TypeError[]) => {
    say(text, 'error')
    if (typeErrors?.length) {
      errors.textContent = formatTypeErrors(typeErrors)
      errors.hidden = false
    }
  }

  button.addEventListener('click', async () => {
    const kinds = ticked()
    const replaced = kinds.flatMap((kind) => current[kind]?.path ?? [])
    if (replaced.length) {
      const replace = await confirmDialog('Replace the build?', `${replaced.join(' and ')} will be replaced by the new build.`, 'Replace', true)
      if (!replace) return
    }
    button.disabled = true
    for (const { tick } of lines) tick.disabled = true
    button.textContent = 'Building…'
    const started = performance.now()
    status.hidden = errors.hidden = true
    try {
      // What the pages hold but have not written yet goes to disk first: a build reads the folder.
      await session.saveAll()
      const res = await fetch(`/__lucarne/export?kinds=${kinds.join(',')}`, { method: 'POST' })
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
      for (const { tick } of lines) tick.disabled = false
      button.textContent = 'Build'
    }
  })
  reveal.addEventListener('click', () => {
    void fetch('/__lucarne/export/reveal', { method: 'POST' }).catch(() => {})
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
    h('p', {}, 'A phone has no keys: the game needs touch controls of its own, drawn on its screen.'),
    keyNote)

  const page = h('div', { id: 'build-page' },
    h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('h1', {}, 'Build')),
    h('div', { className: 'page-body' },
      h('div', { className: 'build-sheet' },
        ...lines.map((l) => l.row),
        h('div', { className: 'build-row' }, button, reveal),
        status,
        errors,
        itch,
        android)),
  )
  document.body.append(page)

  onPage(async (p) => {
    if (p !== 'build') return
    status.hidden = errors.hidden = true
    showViewport()
    showLast({ zip: null, apk: null })
    try {
      const res = await fetch('/__lucarne/export', { cache: 'no-store' })
      if (res.ok) showLast((await res.json()) as Builds)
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
