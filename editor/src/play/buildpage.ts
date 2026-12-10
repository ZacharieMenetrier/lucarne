// The Build page (#build, with the server only): makes the game's web build, build/<folder>.zip in
// the game folder (see server/export.mjs), shows it in its folder, and gives the settings it
// takes on itch.io. A build is made from the files on disk: what the editor has not saved yet
// is saved first, as Play does.

import { confirmDialog, h } from '../dialog'
import { createEditorSwitch, createMenu, onPage } from '../menu'
import { formatTypeErrors, type TypeError } from './play'
import type { Project } from '../project'
import type { Session } from '../session'
import { DEFAULT_SETTINGS, screenSize } from '../../../runtime/game'

/** The last build, as the server says (GET /__lucarne/export). */
interface Built {
  path: string
  size: number
  time: number
}

type ExportResult = ({ ok: true } & Built) | { ok: false; error: string; typeErrors?: TypeError[] }

/**
 * The largest an itch.io page shows a game well: its column is 960 pixels wide. The viewport
 * suggested is the game times the largest whole number that fits, so it shows crisp.
 */
const ITCH_MAX = { width: 960, height: 720 }

export function buildBuildPage(project: Project, session: Session) {
  const button = h('button', { type: 'button', className: 'primary' }, 'Build')
  const file = h('span', { className: 'build-file' })
  const reveal = h('button', { type: 'button', className: 'small', hidden: true }, 'Show the file')
  const status = h('p', { className: 'build-status', role: 'status', hidden: true })
  const errors = h('pre', { className: 'build-errors', hidden: true })
  const zipName = h('strong', {})
  const viewport = h('strong', {})

  /** The build in build/ now, if any: a new one replaces it. */
  let current: Built | null = null

  const showLast = (built: Built | null) => {
    current = built
    const name = (built?.path ?? `build/${project.name}.zip`).split('/').pop()!
    zipName.textContent = name
    file.replaceChildren(...(built
      ? [h('strong', {}, name), h('span', { className: 'muted' }, `${formatSize(built.size)} · ${formatTime(built.time)}`)]
      : [h('span', { className: 'muted' }, 'No build yet')]))
    reveal.hidden = !built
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
    if (current) {
      const replace = await confirmDialog('Replace the build?', `${current.path} will be deleted and replaced by the new one.`, 'Replace', true)
      if (!replace) return
    }
    button.disabled = true
    button.textContent = 'Building…'
    const started = performance.now()
    status.hidden = errors.hidden = true
    try {
      // What the pages hold but have not written yet goes to disk first: a build reads the folder.
      await session.saveAll()
      const res = await fetch('/__lucarne/export', { method: 'POST' })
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
      button.textContent = 'Build'
    }
  })
  reveal.addEventListener('click', () => {
    void fetch('/__lucarne/export/reveal', { method: 'POST' }).catch(() => {})
  })

  // The steps on itch.io's page for a new project, its settings named as it names them.
  const itch = h('section', { className: 'build-itch' },
    h('h2', {}, 'On itch.io'),
    h('ol', {},
      h('li', {}, 'Create a new project, with Kind of project: ', h('strong', {}, 'HTML'), '.'),
      h('li', {}, 'Upload ', zipName, ' and tick ', h('strong', {}, 'This file will be played in the browser'), '.'),
      h('li', {}, 'In Embed options, set the viewport to ', viewport, ' and tick ', h('strong', {}, 'Fullscreen button'), '.')))

  const page = h('div', { id: 'build-page' },
    h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('h1', {}, 'Build')),
    h('div', { className: 'page-body' },
      h('div', { className: 'build-sheet' },
        h('div', { className: 'build-row' }, button, file, reveal),
        status,
        errors,
        itch)),
  )
  document.body.append(page)

  onPage(async (p) => {
    if (p !== 'build') return
    status.hidden = errors.hidden = true
    showViewport()
    showLast(null)
    try {
      const res = await fetch('/__lucarne/export', { cache: 'no-store' })
      if (res.ok) showLast((await res.json()) as Built | null)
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
