// The Build page (#build, on the Mac only): makes the game's web build, build/<folder>.zip in
// the game folder (see server/export.mjs), and says how to put it on itch.io. A build is
// made from the files on disk: what the editor has not saved yet is saved first, as Play does.

import { h } from './dialog'
import { createEditorSwitch, createMenu, onPage } from './menu'
import { formatTypeErrors, type TypeError } from './play'
import type { Project } from './project'
import type { Session } from './session'
import { DEFAULT_SETTINGS, screenSize } from '../../runtime/game'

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
  const status = h('p', { className: 'settings-status', role: 'status' })
  const errors = h('pre', { className: 'build-errors', hidden: true })
  const last = h('p', { className: 'muted' })
  const viewport = h('strong', {})
  const zipName = h('code', {})

  const showLast = (built: Built | null) => {
    zipName.textContent = built?.path ?? `build/${project.name}.zip`
    last.textContent = built ? `${built.path}, ${formatSize(built.size)}, built ${new Date(built.time).toLocaleString()}.` : 'No build yet.'
  }
  const showViewport = () => {
    const size = screenSize({ ...DEFAULT_SETTINGS, ...project.settings })
    const scale = Math.max(1, Math.floor(Math.min(ITCH_MAX.width / size.width, ITCH_MAX.height / size.height)))
    viewport.textContent = `${size.width * scale} × ${size.height * scale}`
  }
  const setStatus = (text: string, kind: 'ok' | 'error' | '' = '') => {
    status.textContent = text
    status.dataset.kind = kind
  }

  button.addEventListener('click', async () => {
    button.disabled = true
    errors.hidden = true
    setStatus('Building…')
    try {
      // What the pages hold but have not written yet goes to disk first: a build reads the folder.
      await session.saveAll()
      const res = await fetch('/__lucarne/export', { method: 'POST' })
      if (!res.ok) throw new Error((await res.text()) || `Error ${res.status}`)
      const result = (await res.json()) as ExportResult
      if (result.ok) {
        showLast(result)
        setStatus('Built.', 'ok')
      } else {
        setStatus(result.error, 'error')
        if (result.typeErrors?.length) {
          errors.textContent = formatTypeErrors(result.typeErrors)
          errors.hidden = false
        }
      }
    } catch (err) {
      setStatus(`The build failed: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      button.disabled = false
    }
  })

  const web = h('section', { className: 'settings-form' },
    h('h2', {}, 'Web'),
    h('p', { className: 'muted' },
      'A page that plays the game and nothing else, in one zip: for itch.io, or any website. ',
      'It plays alone or in local coop; playing online needs ', h('code', {}, 'lucarne dev'), ' for now.'),
    h('div', { className: 'settings-actions' }, button),
    status,
    errors,
    last,
  )
  const itch = h('section', { className: 'settings-form' },
    h('h2', {}, 'On itch.io'),
    h('ol', { className: 'build-steps' },
      h('li', {}, 'Create a new project, with Kind of project: ', h('strong', {}, 'HTML'), '.'),
      h('li', {}, 'Upload ', zipName, ' and tick ', h('strong', {}, 'This file will be played in the browser'), '.'),
      h('li', {}, 'In Embed options, set the viewport to ', viewport, ' and tick ', h('strong', {}, 'Fullscreen button'), '.')),
    h('p', { className: 'muted' }, 'Each build replaces the one before. build/ holds builds, not the game: add it to the game’s .gitignore.'),
  )

  const page = h('div', { id: 'build-page' },
    h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('h1', {}, 'Build')),
    h('div', { className: 'page-body' }, web, itch),
  )
  document.body.append(page)

  onPage(async (p) => {
    if (p !== 'build') return
    setStatus('')
    errors.hidden = true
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

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
