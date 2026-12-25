// The burger menu (top left) and the pages it switches between: the engine's
// tools, the build, the community page and the settings. The editor stays loaded underneath
// other pages.

import { h } from './dialog'
import { icon } from './icons'

export type Page = 'editor' | 'world' | 'music' | 'sounds' | 'texts' | 'code' | 'store' | 'build' | 'plugins' | 'plugin' | 'settings'

const PAGES: Record<Page, string> = { editor: '', world: '#world', music: '#music', sounds: '#sounds', texts: '#texts', code: '#code', store: '#store', build: '#build', plugins: '#plugins', plugin: '#plugin/', settings: '#settings' }

/**
 * The engine's editors, in the switch at the left of every top bar, in the order a game is
 * made: the pixels, the world the actors are placed in, its music and sounds, its
 * texts.
 */
const EDITORS: { page: Page; label: string; title: string }[] = [
  { page: 'editor', label: 'Pixels', title: 'Pixel art editor: sprites and tilesets' },
  { page: 'world', label: 'World', title: 'World editor: maps and actors' },
  { page: 'music', label: 'Music', title: 'Music: songs, played by instruments' },
  { page: 'sounds', label: 'Sounds', title: 'Sounds: sound effects, drawn' },
  { page: 'texts', label: 'Texts', title: 'Texts: everything the game says, in each of its languages' },
  { page: 'code', label: 'Code', title: 'Code: the services, actors and code of the game' },
]

/**
 * The Code, Build and Plugins pages exist with the local server only: without it there are no
 * source files, a build is written to the game folder, and plugins are folders of the computer.
 */
let serverPages = false

/** A plugin of this computer (see server/plugins.mjs): its folder, and what its tab says. */
export interface Plugin {
  name: string
  title: string
}

let plugins: Plugin[] = []
const switches: (() => void)[] = []

/** Called before the pages are built: whether the pages of the server are there, and the plugins. */
export function enablePages(server: boolean, found: Plugin[]) {
  serverPages = server
  plugins = found
  // The page shown was read before this was known: #code showed the pixels.
  document.body.dataset.page = currentPage()
}

export function currentPage(): Page {
  if (location.hash === PAGES.settings) return 'settings'
  if (location.hash === PAGES.world) return 'world'
  if (location.hash === PAGES.music) return 'music'
  if (location.hash === PAGES.sounds) return 'sounds'
  if (location.hash === PAGES.texts) return 'texts'
  if (location.hash === PAGES.code && serverPages) return 'code'
  if (location.hash === PAGES.store) return 'store'
  if (location.hash === PAGES.build && serverPages) return 'build'
  if (location.hash === PAGES.plugins && serverPages) return 'plugins'
  if (location.hash.startsWith(PAGES.plugin) && serverPages) return currentPlugin() ? 'plugin' : 'plugins'
  return 'editor'
}

/** The name of the plugin shown, or null. */
export function currentPlugin(): string | null {
  const name = location.hash.startsWith(PAGES.plugin) ? location.hash.slice(PAGES.plugin.length) : null
  return plugins.some((p) => p.name === name) ? name : null
}

/** The plugins there now: their tabs follow, on every page. */
export function setPlugins(found: Plugin[]) {
  plugins = found
  for (const show of switches) show()
  emit()
}

const listeners: ((page: Page) => void)[] = []

/** Calls `fn` now and on every page change (menu, back button). */
export function onPage(fn: (page: Page) => void) {
  listeners.push(fn)
  fn(currentPage())
}

function emit() {
  const page = currentPage()
  document.body.dataset.page = page
  for (const fn of listeners) fn(page)
}

export function goTo(page: Page) {
  if (page === currentPage()) return
  history.pushState(null, '', PAGES[page] || location.pathname + location.search)
  emit()
}

export function goToPlugin(name: string) {
  if (name === currentPlugin()) return
  history.pushState(null, '', PAGES.plugin + name)
  emit()
}

/**
 * Opens something on the page shown once the page has it (`has`): written a moment ago, as
 * another app writes (the Community page's Add), a page reads it a little later. Gives up after a few
 * seconds. Called after the page is shown, `open` also finds it laid out.
 */
export function openWhenThere(has: () => boolean, open: () => void) {
  const until = performance.now() + 3000
  const step = () => {
    if (has()) open()
    else if (performance.now() < until) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

window.addEventListener('popstate', emit)
window.addEventListener('hashchange', emit)
document.body.dataset.page = currentPage()

/** A burger button with its drop-down menu, for the start of a top bar. `actions` go under the tools. */
export function createMenu(actions: MenuAction[] = []): HTMLElement {
  const items = h('div', { className: 'menu-list', role: 'menu', hidden: true })
  const button = h('button', {
    type: 'button',
    className: 'icon menu-button',
    title: 'Menu',
    'aria-label': 'Menu',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    html: icon('menu'),
  })
  const wrap = h('div', { className: 'menu' }, button, items)

  const item = (page: Page, label: string): HTMLElement =>
    h('button', {
      type: 'button',
      role: 'menuitemradio',
      className: 'menu-item',
      'data-page': page,
      onclick: () => {
        close()
        goTo(page)
      },
    }, label)

  items.append(
    ...actions.map((a) =>
      h('button', {
        type: 'button',
        role: 'menuitem',
        className: 'menu-item',
        onclick: () => {
          close()
          a.run()
        },
      }, a.label),
    ),
    ...(actions.length ? [h('hr')] : []),
    // Only in this menu: building is done once in a while, never next to the editors.
    ...(serverPages ? [item('build', 'Build')] : []),
    item('store', 'Community'),
    ...(serverPages ? [item('plugins', 'Plugins')] : []),
    item('settings', 'Settings'),
  )

  const close = dropdown(wrap, button, items, () => {
    const page = currentPage()
    for (const el of items.querySelectorAll<HTMLElement>('[data-page]')) {
      const on = el.dataset.page === page
      el.classList.toggle('current', on)
      el.setAttribute('aria-checked', String(on))
    }
  })
  return wrap
}

/**
 * The switch between the editors (Pixels | World | Music | Sounds | Texts | Code, then the plugins), next to the menu:
 * going from one to the other is what is done most, so it is always in view (on a phone, it
 * scrolls). On another page (build, community, settings), none is lit, and any goes back.
 */
export function createEditorSwitch(): HTMLElement {
  const el = h('div', { className: 'editor-switch', role: 'radiogroup', 'aria-label': 'Editor' })
  const tab = (id: string, label: string, title: string, go: () => void) =>
    h('button', { type: 'button', role: 'radio', title, 'data-editor': id, onclick: go }, label)
  const light = () => {
    const page = currentPage()
    const lit = page === 'plugin' ? PAGES.plugin + currentPlugin() : page
    for (const b of el.querySelectorAll<HTMLElement>('button')) {
      const on = b.dataset.editor === lit
      b.classList.toggle('active', on)
      b.setAttribute('aria-checked', String(on))
    }
  }
  const show = () => {
    el.replaceChildren(
      ...EDITORS.filter((e) => e.page !== 'code' || serverPages).map((e) => tab(e.page, e.label, e.title, () => goTo(e.page))),
      ...plugins.map((p) => tab(PAGES.plugin + p.name, p.title, `Plugin: ${p.title}`, () => goToPlugin(p.name))),
    )
    light()
  }
  switches.push(show)
  show()
  onPage(light)
  // The lit one is in view whenever the bar shows or changes size (its page opens, a phone turns).
  new ResizeObserver(() => el.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })).observe(el)
  return el
}

export interface MenuAction {
  label: string
  run: () => void
  danger?: boolean
  /** A line above it, where another kind of action starts. */
  separated?: boolean
  /** The key that does the same, shown at its right, or a count. */
  key?: string
  /** It is one of a choice: whether it is the one chosen. */
  current?: boolean
}

/** A ⋮ button with a drop-down list of actions, opening below it towards the left,
 *  or above it when there is no room below (a row at the bottom of the screen). */
export function createActionsMenu(title: string, actions: MenuAction[]): { el: HTMLElement; button: HTMLButtonElement } {
  const items = h('div', { className: 'menu-list end', role: 'menu', hidden: true })
  const button = h('button', {
    type: 'button',
    className: 'small icon-btn',
    title,
    'aria-label': title,
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    html: icon('more'),
  })
  const wrap = h('div', { className: 'menu' }, button, items)
  // Fixed, so a scrolling list around the button does not clip it.
  const close = dropdown(wrap, button, items, () => {
    placeMenu(items, button)
    items.style.right = `${window.innerWidth - button.getBoundingClientRect().right}px`
  })
  fillMenu(items, actions, () => close())
  return { el: wrap, button }
}

/**
 * Opens a list of actions at the pointer (a right click) or under a button, which closes it too,
 * until one is chosen or anything else is clicked; `escaped`: closed with Escape, the keyboard
 * goes back where it was.
 */
export function openMenuAt(at: { x: number; y: number } | HTMLElement, actions: MenuAction[], escaped: () => void) {
  if (!actions.length) return
  const items = h('div', { className: 'menu-list end', role: 'menu' })
  const stop = new AbortController()
  const { signal } = stop
  const button = at instanceof HTMLElement ? at : null
  const opened = (open: boolean) => {
    button?.classList.toggle('active', open)
    button?.setAttribute('aria-expanded', String(open))
  }
  const close = () => {
    stop.abort()
    items.remove()
    opened(false)
  }
  fillMenu(items, actions, close)
  document.body.append(items)
  opened(true)
  const x = at instanceof HTMLElement ? at.getBoundingClientRect().right - items.offsetWidth : at.x
  items.style.left = `${Math.max(8, Math.min(x, window.innerWidth - items.offsetWidth - 8))}px`
  if (at instanceof HTMLElement) placeMenu(items, at)
  else items.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - items.offsetHeight - 8))}px`
  document.addEventListener('pointerdown', (e) => {
    const on = e.target as Node
    if (!items.contains(on) && !button?.contains(on)) close()
  }, { signal, capture: true })
  button?.addEventListener('click', (e) => {
    e.stopPropagation()
    close()
  }, { signal })
  window.addEventListener('blur', close, { signal })
  document.addEventListener('keydown', (e) => {
    const all = [...items.querySelectorAll<HTMLElement>('.menu-item')]
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (step) {
      const i = all.indexOf(document.activeElement as HTMLElement)
      all[i < 0 ? (step > 0 ? 0 : all.length - 1) : (i + step + all.length) % all.length].focus()
    } else if (e.key === 'Escape') {
      close()
      escaped()
    } else {
      // The action chosen with the keyboard is pressed, whatever these keys do on the page.
      if ((e.key === 'Enter' || e.key === ' ') && items.contains(document.activeElement)) e.stopPropagation()
      return
    }
    e.preventDefault()
    e.stopPropagation()
  }, { signal, capture: true })
}

/** Puts a fixed menu under its button, or above it when there is no room below. */
function placeMenu(items: HTMLElement, button: HTMLElement) {
  const r = button.getBoundingClientRect()
  const height = items.offsetHeight
  const below = r.bottom + 4
  const fits = below + height <= window.innerHeight - 8
  items.style.top = `${fits ? below : Math.max(8, r.top - 4 - height)}px`
}

function fillMenu(items: HTMLElement, actions: MenuAction[], close: () => void) {
  items.append(
    ...actions.flatMap((a) => [
      ...(a.separated ? [h('hr')] : []),
      h('button', {
        type: 'button',
        role: a.current === undefined ? 'menuitem' : 'menuitemradio',
        'aria-checked': a.current === undefined ? null : String(a.current),
        className: `menu-item${a.danger ? ' danger' : ''}${a.current ? ' current' : ''}`,
        onclick: () => {
          close()
          a.run()
        },
      }, a.label, ...(a.key ? [h('kbd', {}, a.key)] : [])),
    ]),
  )
}

/** Opens and closes `items` under `button` (outside click and Escape close it). Returns `close`.
 *  `onOpen` runs once `items` shows, so it can measure it. */
export function dropdown(wrap: HTMLElement, button: HTMLButtonElement, items: HTMLElement, onOpen?: () => void) {
  const onOutside = (e: PointerEvent) => {
    if (!wrap.contains(e.target as Node) && !button.contains(e.target as Node)) close()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // Only the menu closes, not a dialog it is in.
      e.preventDefault()
      close()
      button.focus()
    }
  }
  function open() {
    items.hidden = false
    onOpen?.()
    button.setAttribute('aria-expanded', 'true')
    button.classList.add('active')
    document.addEventListener('pointerdown', onOutside, true)
    document.addEventListener('keydown', onKey, true)
  }
  function close() {
    items.hidden = true
    button.setAttribute('aria-expanded', 'false')
    button.classList.remove('active')
    document.removeEventListener('pointerdown', onOutside, true)
    document.removeEventListener('keydown', onKey, true)
  }
  button.addEventListener('click', () => (items.hidden ? open() : close()))
  return close
}
