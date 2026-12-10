// The settings page (#settings): the game's own settings (game.json), its layers, its
// collision matrix, and GitHub sync. Each is a section, its title over a card of rows (what a
// row sets on the left, its field on the right); an index on the left goes to each and shows
// which one is in view.

import { h } from './dialog'
import {
  REPO_RE,
  isConfigured,
  lastSyncTime,
  loadSettings,
  normalizeFolder,
  saveSettings,
  testConnection,
  type GitHubSettings,
} from './github'
import { DEFAULT_SETTINGS, SETTING_LIMITS, screenSize, settingsError, type GameSettings } from '../../runtime/game'
import { normalCollide } from '../../runtime/tags'
import { createEditorSwitch, createMenu, onPage } from './menu'
import { icon } from './icons'
import { tagColor } from './tagcolors'
import type { Storage } from './storage'

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new'

/** The game's settings, as the page reads and writes them. */
export interface GameSettingsAccess {
  settings(): GameSettings
  /** Every map's size, in tiles. */
  maps(): { name: string; width: number; height: number }[]
  /** The tilesets' names. */
  tilesets(): string[]
  save(settings: GameSettings): Promise<void>
  /**
   * The game's layers, bottom first, and what changes them: through the Pixels page's editor,
   * which renames them in the art too and saves game.json. Each change returns why not, or null.
   */
  layers: {
    list(): { layers: string[]; defaultLayer: string }
    add(name: string): string | null
    rename(from: string, to: string): string | null
    remove(name: string): string | null
    move(name: string, up: boolean): void
    makeDefault(name: string): void
  }
}

/**
 * Builds the page and adds it to the document. `onSaved` runs after the
 * GitHub settings change (the editor shows or hides its sync button).
 */
export function buildSettingsPage(storage: Storage, onSaved: () => void, game: GameSettingsAccess) {
  const gameForm = buildGameForm(game)
  const layers = buildLayers(game)
  const matrix = buildCollisionMatrix(game)
  const field = (props: Record<string, unknown>) =>
    h('input', { type: 'text', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, ...props })

  const token = field({ type: 'password', name: 'token', placeholder: 'github_pat_…' })
  const repo = field({ name: 'repo', placeholder: 'owner/my-game' })
  const branch = field({ name: 'branch', placeholder: 'main' })
  const folder = field({ name: 'folder', placeholder: 'Repository root' })
  const status = h('p', { className: 'settings-status', role: 'status' })
  const last = h('p', { className: 'settings-after' })
  const save = h('button', { type: 'submit', className: 'primary' }, 'Save')
  const test = h('button', { type: 'button' }, 'Test connection')
  const remove = h('button', { type: 'button', className: 'danger' }, 'Remove token')

  const read = (): GitHubSettings => ({
    token: token.value.trim(),
    repo: repo.value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, ''),
    branch: branch.value.trim() || 'main',
    folder: normalizeFolder(folder.value).replace(/\/$/, ''),
  })
  const fill = () => {
    const s = loadSettings()
    token.value = s.token
    repo.value = s.repo
    branch.value = s.branch
    folder.value = s.folder
    remove.hidden = !s.token
    const time = isConfigured(s) ? lastSyncTime(s) : 0
    last.textContent = time ? `Last sync on this device: ${new Date(time).toLocaleString()}.` : ''
  }
  const setStatus = (text: string, kind: 'ok' | 'error' | '' = '') => {
    status.textContent = text
    status.dataset.kind = kind
  }
  const check = (s: GitHubSettings) => {
    if (s.repo && !REPO_RE.test(s.repo)) return 'Repository: use the owner/name form, e.g. zac/my-game.'
    if (/\s/.test(s.branch)) return 'Branch: no spaces.'
    return null
  }

  const form = h('form', { className: 'settings-rows', autocomplete: 'off' },
    row('Token', [
      'A fine-grained personal access token, limited to the game’s repository, with the permission Contents: Read and write. ',
      h('a', { href: TOKEN_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Create one on GitHub'),
      '. It stays in this browser, on this device only.',
    ], token),
    row('Repository', ['Its owner and name.'], repo),
    row('Branch', ['The one to sync with.'], branch),
    row('Game folder', ['Where the game is in the repository.'], folder),
    h('div', { className: 'settings-foot' }, status, remove, test, save),
  )
  const github = section('github', 'GitHub sync', [
    'Keeps the game’s palette, board and sprites in sync with a GitHub repository, for an editor that works without lucarne dev, from the browser’s storage. ',
    'Sync runs when you press the sync button in the top bar.',
  ],
  storage.kind === 'server'
    ? h('p', { className: 'settings-note' },
      'This editor is working directly on the game folder of this computer (lucarne dev). Use git there: ',
      'the sync button only shows when the editor saves to the browser’s storage.')
    : null,
  form,
  last)

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const s = read()
    const err = check(s)
    if (err) return setStatus(err, 'error')
    try {
      saveSettings(s)
    } catch {
      return setStatus('Could not save: this browser blocks local storage.', 'error')
    }
    fill()
    setStatus(isConfigured(s) ? 'Saved.' : 'Saved. Fill in the token and the repository to turn sync on.', 'ok')
    onSaved()
  })
  test.addEventListener('click', async () => {
    const s = read()
    const err = check(s) ?? (isConfigured(s) ? null : 'Fill in the token and the repository first.')
    if (err) return setStatus(err, 'error')
    test.disabled = true
    setStatus('Checking…')
    try {
      setStatus(await testConnection(s), 'ok')
    } catch (e) {
      setStatus((e as Error).message, 'error')
    } finally {
      test.disabled = false
    }
  })
  remove.addEventListener('click', () => {
    saveSettings({ ...read(), token: '' })
    fill()
    setStatus('Token removed from this device.', 'ok')
    onSaved()
  })

  const sections = [gameForm.el, layers.el, matrix.el, github]
  const index = buildIndex(sections)
  const body = h('div', { className: 'page-body' },
    h('div', { className: 'settings-layout' }, index.el, h('div', { className: 'settings-sections' }, ...sections)))
  const page = h('div', { id: 'settings-page' },
    h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('h1', {}, 'Settings')),
    body,
  )
  document.body.append(page)
  body.addEventListener('scroll', index.follow, { passive: true })

  onPage((p) => {
    if (p !== 'settings') return
    gameForm.fill()
    layers.fill()
    matrix.fill()
    fill()
    setStatus('')
    index.follow()
  })
}

/**
 * The index on the left: a button per section, which scrolls to it. The one lit is the last
 * whose title has gone past the top of the page, or the last section once the page is at its
 * end (it may be too short to reach the top). After a click, the one clicked stays lit until
 * the page is scrolled again, even if it could not scroll up to it.
 */
function buildIndex(sections: HTMLElement[]) {
  let clicked: HTMLElement | null = null
  let quiet = 0
  const buttons = sections.map((s) => h('button', {
    type: 'button',
    onclick: () => {
      clicked = s
      light(s)
      release()
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches
      s.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
    },
  }, s.querySelector('h2')?.textContent ?? ''))
  const light = (on: HTMLElement) => buttons.forEach((b, i) => {
    if (sections[i] === on) b.setAttribute('aria-current', 'true')
    else b.removeAttribute('aria-current')
  })
  /** The clicked section stops being kept lit once nothing has scrolled for a moment. */
  const release = () => {
    clearTimeout(quiet)
    quiet = window.setTimeout(() => (clicked = null), 150)
  }
  const follow = () => {
    const scroller = sections[0].closest('.page-body')
    if (!scroller) return
    if (clicked) return release()
    const top = scroller.getBoundingClientRect().top + 80
    const end = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
    light(end ? sections[sections.length - 1] : sections.filter((s) => s.getBoundingClientRect().top <= top).pop() ?? sections[0])
  }
  const el = h('nav', { className: 'settings-index', 'aria-label': 'Sections' }, ...buttons)
  return { el, follow }
}

/** A section of the page: its title, what it is, then its card and what goes with it. */
function section(id: string, title: string, about: (Node | string)[], ...content: (Node | null)[]) {
  return h('section', { id: `settings-${id}`, className: 'settings-section', 'aria-labelledby': `settings-${id}-title` },
    h('header', {},
      h('h2', { id: `settings-${id}-title` }, title),
      about.length ? h('p', {}, ...about) : null),
    ...content)
}

/**
 * A row of a card: what it sets and how, then its field. A label, so that a click anywhere on
 * it goes to the field; a row of several fields is a plain row, each field named on its own.
 */
function row(title: string, about: (Node | string)[], field: HTMLElement, label = true) {
  return h(label ? 'label' : 'div', { className: 'settings-field' },
    h('span', { className: 'settings-field-text' },
      h('span', { className: 'settings-field-title' }, title),
      about.length ? h('small', {}, ...about) : null),
    field)
}

/**
 * The game's settings: its screen, in tiles, and its tile size (game.json). Maps are never
 * smaller than the screen, so the screen cannot grow beyond the smallest map; and the tile size
 * cannot change once a map exists, since every map would be cut differently.
 */
function buildGameForm(game: GameSettingsAccess) {
  const number = (name: keyof typeof SETTING_LIMITS, label: string) => {
    const { min, max } = SETTING_LIMITS[name]
    return h('input', { type: 'number', name, min, max, inputMode: 'numeric', 'aria-label': label })
  }
  const columns = number('columns', 'Columns')
  const rows = number('rows', 'Rows')
  const tileSize = number('tileSize', 'Tile size')
  const tileNote = h('span', {})
  const pixels = h('span', {})
  /** The screen in pixels, under its title, as the fields are typed. */
  const showPixels = () => {
    const s = read()
    pixels.textContent = settingsError(s) ? '' : `: ${screenSize(s).width} × ${screenSize(s).height} game pixels`
  }
  const status = h('p', { className: 'settings-status', role: 'status' })
  const save = h('button', { type: 'submit', className: 'primary' }, 'Save')
  const setStatus = (text: string, kind: 'ok' | 'error' | '' = '') => {
    status.textContent = text
    status.dataset.kind = kind
  }
  const fill = () => {
    const s = game.settings()
    columns.value = String(s.columns)
    rows.value = String(s.rows)
    tileSize.value = String(s.tileSize)
    showPixels()
    // Tilesets are drawn tile by tile, 8 tiles wide, and maps are counted in tiles: once
    // either exists, another size would cut them wrong.
    const maps = game.maps().length > 0
    const tilesets = game.tilesets().length > 0
    tileSize.disabled = maps || tilesets
    tileNote.textContent = maps || tilesets
      ? `The game has ${maps ? 'maps' : 'tilesets'}: ${maps ? 'their tiles are' : 'they are drawn'} at this size, so it can no longer change.`
      : `Tilesets are cut in squares of this size (${DEFAULT_SETTINGS.tileSize} unless set).`
    setStatus('')
  }
  function read(): GameSettings {
    return { ...game.settings(), columns: Number(columns.value), rows: Number(rows.value), tileSize: Number(tileSize.value) }
  }
  const check = (s: GameSettings) => {
    const err = settingsError(s)
    if (err) return err
    const small = game.maps().filter((m) => m.width < s.columns || m.height < s.rows).map((m) => `“${m.name}”`)
    if (small.length) {
      return `A map is never smaller than the screen: make ${small.join(', ')} bigger in the world editor first.`
    }
    return null
  }
  const form = h('form', { className: 'settings-rows', autocomplete: 'off' },
    row('Screen', ['Columns × rows, in tiles. Every display shows exactly this much, scaled up', pixels, '.'],
      h('span', { className: 'settings-pair' }, columns, h('span', { 'aria-hidden': 'true' }, '×'), rows), false),
    row('Tile size', [tileNote], tileSize),
    h('div', { className: 'settings-foot' }, status, save),
  )
  const el = section('game', 'Game', ['What the game is, saved in ', h('code', {}, 'game.json'), ' in the game folder.'], form)
  form.addEventListener('input', showPixels)
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const s = read()
    const err = check(s)
    if (err) return setStatus(err, 'error')
    save.disabled = true
    game.save(s).then(
      () => setStatus('Saved.', 'ok'),
      (err: Error) => setStatus(`Could not save: ${err.message}`, 'error'),
    ).finally(() => (save.disabled = false))
  })
  return { el, fill }
}

/**
 * The game's layers (game.json's `layers`, see runtime/layers.ts), the one place they are made:
 * top first, as they are drawn over one another. A row's name is a field (renamed in the whole
 * game), its radio makes it the default layer, its arrows move it, its trash deletes it (refused
 * while a tile or a sprite is on it, and for the default one). Each change is saved at once.
 */
function buildLayers(game: GameSettingsAccess) {
  const list = h('div', { className: 'layer-list', role: 'list' })
  const status = h('p', { className: 'settings-after', role: 'status' })
  const say = (why: string | null) => {
    status.textContent = why ?? ''
    status.dataset.kind = why ? 'error' : ''
  }
  const iconButton = (name: string, title: string, run: () => void, disabled = false) =>
    h('button', { type: 'button', className: 'icon', title, 'aria-label': title, html: icon(name), disabled, onclick: run })
  const fill = () => {
    const { layers, defaultLayer } = game.layers.list()
    list.replaceChildren(...[...layers].reverse().map((name) => {
      const place = layers.indexOf(name)
      const isDefault = name === defaultLayer
      const field = h('input', {
        type: 'text',
        value: name,
        autocapitalize: 'off',
        autocomplete: 'off',
        spellcheck: false,
        'aria-label': `Name of the layer ${name}`,
        onchange: () => {
          const to = field.value.trim()
          const why = to ? game.layers.rename(name, to) : null
          say(why)
          fill()
        },
        onkeydown: (e: KeyboardEvent) => {
          if (e.key === 'Enter') field.blur()
          else if (e.key === 'Escape') {
            field.value = name
            field.blur()
          }
        },
      })
      const radio = h('input', {
        type: 'radio',
        name: 'default-layer',
        checked: isDefault,
        onchange: () => {
          game.layers.makeDefault(name)
          say(null)
          fill()
        },
      })
      return h('div', { className: 'layer-row', role: 'listitem' },
        field,
        h('label', { className: 'layer-default', title: 'What has no layer of its own is on it: the actors, most tiles' }, radio, h('span', {}, 'Default')),
        iconButton('up', `Move ${name} up: over ${layers[place + 1] ?? ''}`, () => (game.layers.move(name, true), say(null), fill()), place === layers.length - 1),
        iconButton('down', `Move ${name} down: under ${layers[place - 1] ?? ''}`, () => (game.layers.move(name, false), say(null), fill()), place === 0),
        iconButton('trash', isDefault ? `${name} is the default layer: make another the default first` : `Delete the layer ${name}`, () => {
          say(game.layers.remove(name))
          fill()
        }, isDefault))
    }))
  }
  const name = h('input', { type: 'text', placeholder: 'New layer: roofs, water, sky…', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, 'aria-label': 'New layer' })
  const add = h('form', { className: 'layer-add', autocomplete: 'off' }, name, h('button', { type: 'submit' }, 'Add'))
  add.addEventListener('submit', (e) => {
    e.preventDefault()
    const n = name.value.trim()
    if (!n) return
    const why = game.layers.add(n)
    say(why)
    if (!why) name.value = ''
    fill()
  })
  const el = section('layers', 'Layers',
    ['The top layer is drawn over the others. What has no layer of its own is on the default one: the actors, most tiles.'],
    h('div', { className: 'settings-rows layer-rows' }, list, add),
    status)
  return { el, fill }
}

/**
 * The collision matrix (game.json's `collide`, see runtime/tags.ts): which tags block each
 * other when actors move. One check per pair of named tags, half a grid since it is symmetric;
 * each change is saved at once. Tags are named in the image card's Boxes, on the Pixels page.
 */
function buildCollisionMatrix(game: GameSettingsAccess) {
  const grid = h('div', { className: 'settings-rows collide-grid' })
  const status = h('p', { className: 'settings-after', role: 'status' })
  const fill = () => {
    const s = game.settings()
    const named = s.tags.map((name, slot) => ({ name, slot })).filter((t) => t.name)
    const on = new Set(s.collide.map(([a, b]) => `${a},${b}`))
    const table = h('table', { className: 'collide-table' })
    // The columns go from the last tag to the first, so the checks make a triangle under them.
    const cols = [...named].reverse()
    table.append(h('tr', {}, h('th', {}), ...cols.map((t) => h('th', { className: 'collide-col', title: t.name }, h('span', {}, h('i', { style: `background: ${tagColor(t.slot)}` }), t.name)))))
    for (const row of named) {
      const tr = h('tr', {}, h('th', { className: 'collide-row' }, h('span', {}, row.name, h('i', { style: `background: ${tagColor(row.slot)}` }))))
      for (const col of cols) {
        if (col.slot < row.slot) {
          tr.append(h('td', {}))
          continue
        }
        const a = Math.min(row.slot, col.slot)
        const b = Math.max(row.slot, col.slot)
        const box = h('input', {
          type: 'checkbox',
          checked: on.has(`${a},${b}`),
          title: row.slot === col.slot ? `${row.name} blocks ${row.name}` : `${row.name} and ${col.name} block each other`,
          'aria-label': `${row.name} collides with ${col.name}`,
          onchange: () => {
            const now = game.settings()
            const pairs = now.collide.filter(([x, y]) => x !== a || y !== b)
            if (box.checked) pairs.push([a, b])
            status.textContent = ''
            game.save({ ...now, collide: normalCollide(pairs) }).catch((err: Error) => {
              status.textContent = `Could not save: ${err.message}`
              status.dataset.kind = 'error'
            })
          },
        })
        tr.append(h('td', {}, box))
      }
      table.append(tr)
    }
    grid.replaceChildren(named.length
      ? table
      : h('p', { className: 'collide-none' }, 'No tag is named yet: name them in the image card’s Boxes, on the Pixels page.'))
    status.textContent = ''
  }
  const el = section('collisions', 'Collisions', ['Which tags block each other when actors move.'], grid, status)
  return { el, fill }
}
