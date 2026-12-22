// The plugins (with the server only, see server/plugins.mjs): the Plugins page of the menu, which
// makes, adds and removes them, and a page for each, its tab after the editor's own. A plugin's
// page is loaded the first time its tab opens, and stays: going back to it finds it as it was.
// It loads again when its files change, so it is written with its tab open.

import { confirmDialog, askName, h, toast } from '../dialog'
import { nameError } from '../../../server/names.mjs'
import { isEditorFile } from '../../../server/layout.mjs'
import { createActionsMenu, createEditorSwitch, createMenu, currentPlugin, goToPlugin, onPage, setPlugins, type Plugin } from '../menu'
import type { Project } from '../project'
import type { Session } from '../session'
import { answer } from './bridge'

const ROUTE = '/__lucarne/plugins'

/** Every plugin of this computer. */
export async function loadPlugins(): Promise<Plugin[]> {
  const res = await fetch(ROUTE, { cache: 'no-store' })
  if (!res.ok) throw new Error((await res.text()) || `Error ${res.status}`)
  return (await res.json()) as Plugin[]
}

export function buildPluginsPage(project: Project, session: Session, first: Plugin[]) {
  let plugins = first
  const list = h('div', { className: 'plugin-list' })
  const frames = new Map<string, HTMLIFrameElement>()
  const stage = h('div', { className: 'plugin-stage' })
  /** What the pages held is on disk before a plugin reads or replaces it: settled each time a tab opens. */
  let saved: Promise<void> = Promise.resolve()

  const post = (route: string, init: RequestInit = {}) => fetch(`${ROUTE}${route}`, { method: 'POST', ...init })
  const failed = async (res: Response) => toast((await res.text()) || `Error ${res.status}`)

  const refresh = async () => {
    plugins = await loadPlugins()
    for (const [name, frame] of frames) {
      if (plugins.some((p) => p.name === name)) continue
      frame.remove()
      frames.delete(name)
    }
    showList()
    setPlugins(plugins)
  }

  const add = async (file: File, replace = false): Promise<void> => {
    const res = await post(`/add?file=${encodeURIComponent(file.name)}${replace ? '&replace' : ''}`, { body: file })
    if (res.status === 409) {
      const name = await res.text()
      if (await confirmDialog('Replace the plugin?', `There is a plugin named ${name}. Everything in its folder will be replaced.`, 'Replace', true)) await add(file, true)
      return
    }
    if (!res.ok) return failed(res)
    const { name } = (await res.json()) as { name: string }
    await refresh()
    goToPlugin(name)
  }

  const make = async () => {
    const name = await askName('New plugin', 'my-plugin', 'Create', (n) => nameError(n, 'plugin', 'model-to-sprite', (x) => plugins.some((p) => p.name === x)))
    if (!name) return
    const res = await post(`/new?name=${name}`)
    if (!res.ok) return failed(res)
    await refresh()
    goToPlugin(name)
  }

  const remove = async ({ name, title }: Plugin) => {
    if (!(await confirmDialog(`Delete ${title}?`, `Its folder, plugins/${name}, is deleted from this computer. The games keep what it made.`, 'Delete', true))) return
    const res = await fetch(`${ROUTE}?name=${name}`, { method: 'DELETE' })
    if (!res.ok) return failed(res)
    await refresh()
  }

  const file = h('input', { type: 'file', accept: '.zip', hidden: true, onchange: () => {
    const chosen = file.files?.[0]
    file.value = ''
    if (chosen) void add(chosen)
  } })

  const showList = () => {
    list.replaceChildren(...(plugins.length ? plugins.map((p) => h('div', { className: 'plugin-row' },
      h('button', { type: 'button', className: 'plugin-open', onclick: () => goToPlugin(p.name) }, h('strong', {}, p.title), h('span', { className: 'muted' }, p.name)),
      createActionsMenu(`${p.title}: actions`, [
        { label: 'Download .zip', run: () => h('a', { href: `${ROUTE}/zip?name=${p.name}`, download: `${p.name}.zip` }).click() },
        { label: 'Delete', run: () => void remove(p), danger: true, separated: true },
      ]).el)) : [h('p', { className: 'muted' }, 'No plugins yet.')]))
  }

  document.body.append(
    h('div', { id: 'plugins-page' },
      h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('span', { className: 'spacer' }), ...session.barEnd()),
      h('div', { className: 'page-body' }, h('div', { className: 'plugins' },
        h('header', {}, h('h1', {}, 'Plugins'), h('p', { className: 'muted' }, 'Tools with a tab of their own, in every game on this computer.')),
        h('div', { className: 'plugins-actions' },
          h('button', { type: 'button', className: 'primary', onclick: () => file.click() }, 'Add .zip…'),
          h('button', { type: 'button', onclick: () => void make() }, 'New plugin…'),
          h('button', { type: 'button', onclick: () => void post('/reveal').then((res) => (res.ok ? undefined : failed(res))) }, 'Open the folder')),
        list,
        file))),
    h('div', { id: 'plugin-page' },
      h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('span', { className: 'spacer' }), ...session.barEnd()),
      stage))

  const load = (frame: HTMLIFrameElement, name: string) => {
    frame.src = `/__lucarne/plugin/${name}/`
  }

  window.addEventListener('message', async (e) => {
    const frame = [...frames.values()].find((f) => f.contentWindow === e.source)
    const asked = e.data as { lucarne?: unknown; call?: unknown; args?: unknown } | null
    if (!frame || typeof asked?.lucarne !== 'number') return
    let reply: object
    try {
      await saved
      reply = { value: await answer(project.storage, asked.call, Array.isArray(asked.args) ? asked.args : []) }
    } catch (err) {
      reply = { error: err instanceof Error ? err.message : String(err) }
    }
    // To any origin: a sandboxed page's own has no name.
    frame.contentWindow?.postMessage({ lucarne: asked.lucarne, ...reply }, '*')
  })

  project.storage.watch((path) => {
    if (isEditorFile(path)) for (const frame of frames.values()) frame.contentWindow?.postMessage({ lucarneChange: path }, '*')
  })

  import.meta.hot?.on('lucarne:plugins', ({ name }: { name: string }) => {
    const frame = frames.get(name)
    if (frame) load(frame, name)
    void refresh().catch((err: Error) => toast(err.message))
  })

  showList()
  onPage((page) => {
    if (page !== 'plugin') return
    const name = currentPlugin()!
    saved = session.saveAll()
    let frame = frames.get(name)
    if (!frame) {
      frames.set(name, (frame = h('iframe', {
        title: plugins.find((p) => p.name === name)?.title ?? name,
        // The page's own answers say the same (server/plugins.mjs): an origin of its own, whoever opens it.
        sandbox: 'allow-scripts allow-forms allow-modals allow-downloads allow-pointer-lock allow-popups allow-popups-to-escape-sandbox',
        allow: 'clipboard-write; fullscreen',
      })))
      load(frame, name)
      stage.append(frame)
    }
    for (const [n, f] of frames) f.hidden = n !== name
  })
}
