// The inspector: what an actor's header declares, one row each, to set its values in the
// editor. The world page uses it for the actors selected on the maps (each one alone).
//
// Each row shows the value the game will see. A value set here has its name bright, the
// others quiet, and, under the pointer, ↺ next to it to clear it (the code's default comes back).
//
// A row is selected by clicking it (its name too: no keyboard comes up on a touch screen) or a
// field of it: the row being worked on, lit softly across the panel (fainter on hover).
// Escape leaves it. Nothing is selected at first.
//
// Each kind has its control (see runtime/values.ts): a number or a text is a field, a flag a
// switch at the right of its name, lines a box of text under it, a oneOf a dropdown of its
// options, a sprite a picker of the game's sprites. ↺ follows the name it clears, so the
// controls alone keep the right edge, lined up from row to row.
//
// A place and a link are set on the maps: the row says where it leads (`house · 40, 32`, or
// the target `door · house`), with ↗ to show it and Pick to set it with a click on the maps.
//
// A value the code does not accept stops the game with an error naming it: the inspector
// shows it too, its name in red, to fix here (a link whose target was deleted among them). A
// value set for a name the header no longer declares (renamed, removed) is listed last,
// struck through, for ↺ to remove.

import { isFileValue, isPlace, type Declaration, type Place } from '../../../runtime/values'
import { h } from '../dialog'
import { icon } from '../icons'

/** Where a link leads, as the world page finds it: the target's name, its map, its feet. */
export interface LinkTarget {
  actor: string
  map: string
  at: Place
}

export interface Row {
  variable: Declaration
  /** A link's target, when its id is a placed actor's (null: unset, or no such actor). */
  target?: LinkTarget | null
  /** The value the game will see (with `mixed`: one of them). */
  value: unknown
  /** Set here: ↺ clears it. Otherwise it is the code's default. */
  own: boolean
  /** Several actors are edited at once, and their values differ. */
  mixed?: boolean
  /** What is wrong with the value, though of the right kind (a place in a map that is gone). */
  problem?: string | null
}

type Field = HTMLInputElement | HTMLTextAreaElement

interface RowView {
  root: HTMLElement
  label: HTMLLabelElement
  reset: HTMLButtonElement
  /** Shows the row's value in its fields, unless one is being typed in. */
  fill: (r: Row) => void
  /** A place's Pick button. */
  pick?: HTMLButtonElement
}

export class Inspector {
  readonly root = h('div', { className: 'inspector' })
  /** A value set at this layer, or cleared (undefined). */
  onSet: (name: string, value: unknown) => void = () => {}
  /** Pick where a place or a link leads, with a click on the maps (again: cancel). */
  onPick: (name: string) => void = () => {}
  /** Show where a place or a link leads. */
  onGo: (place: Place) => void = () => {}
  /** The game's sprites, for a sprite's picker: each name with its thumbnail. */
  sprites: () => { name: string; thumb: () => HTMLElement }[] = () => []
  /** The place variable being picked, if any: its Pick button is lit. */
  aiming: string | null = null
  /** The row worked on, if any. */
  selected: string | null = null
  private views = new Map<string, RowView>()
  private key = ''
  private rows: readonly Row[] = []
  private stale: readonly string[] = []
  private readonly staleList = h('div', { className: 'inspector-stale' })

  /**
   * Shows these rows, then the values set at this layer that the code does not declare
   * (`stale`). Rows for the same variables are updated in place: a field being typed in
   * keeps its focus and its text.
   */
  show(rows: readonly Row[], stale: readonly string[] = []) {
    this.rows = rows
    this.stale = stale
    const key = rows.map((r) => `${r.variable.name}:${r.variable.kind}`).join(',')
    if (key !== this.key || !this.root.contains(this.staleList)) {
      this.key = key
      this.views = new Map(rows.map((r) => [r.variable.name, this.build(r.variable)]))
      this.root.replaceChildren(...[...this.views.values()].map((v) => v.root), this.staleList)
      if (this.selected && !this.views.has(this.selected)) this.select(null)
    }
    for (const r of rows) this.update(this.views.get(r.variable.name)!, r)
    for (const [n, v] of this.views) v.pick?.classList.toggle('active', n === this.aiming)
    this.staleList.replaceChildren(...stale.map((name) =>
      h('div', { className: 'inspector-row invalid stale' },
        h('div', { className: 'inspector-head' },
          h('label', { title: 'Not in the code: ↺ removes it' }, name),
          h('button', {
            type: 'button',
            className: 'icon inspector-reset',
            title: `Remove ${name}: the code declares no such variable`,
            'aria-label': `Remove ${name}`,
            html: icon('undo'),
            onclick: () => this.onSet(name, undefined),
          })))))
  }

  /** Selects a row (null: none), and says so. */
  select(name: string | null) {
    if (name === this.selected) return
    this.selected = name
    for (const [n, v] of this.views) v.root.classList.toggle('selected', n === name)
  }

  private build(variable: Declaration): RowView {
    const { name, kind } = variable
    const reset = h('button', {
      type: 'button',
      className: 'icon inspector-reset',
      title: "Clear it: take the code's default again",
      'aria-label': `Clear ${name}`,
      html: icon('undo'),
      onclick: () => this.onSet(name, undefined),
    })
    const label = h('label', {}, name)
    // ↺ follows the name it clears; the controls keep the right edge, lined up row to row.
    const head = h('div', { className: 'inspector-head' }, label, reset, h('span', { className: 'spacer' }))
    const root = h('div', { className: `inspector-row kind-${kind}` }, head)
    root.addEventListener('pointerdown', () => this.select(name))
    root.addEventListener('focusin', () => this.select(name))
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return
      ;(e.target as HTMLElement).blur()
      this.select(null)
      e.stopPropagation()
    })

    // The name is not the field's <label>: clicking it selects the row without typing.
    const id = `var-${name}`
    label.id = `${id}-name`
    if (kind === 'place' || kind === 'link') return this.buildPlace(variable, root, label, reset)
    if (kind === 'sprite') return this.buildSprite(name, head, root, label, reset)
    if (kind === 'oneOf') {
      const select = h('select', { id, className: 'card-select', 'aria-labelledby': label.id, onchange: () => this.onSet(name, select.value) },
        ...variable.options!.map((o) => h('option', { value: o }, o)))
      head.append(select)
      const fill = (r: Row) => {
        if (document.activeElement === select) return
        select.value = r.mixed || !variable.options!.includes(r.value as string) ? '' : String(r.value)
      }
      return { root, label, reset, fill }
    }
    let field: Field
    const commit = () => {
      const v = readField(field, kind)
      if (v !== undefined) this.onSet(name, v)
      // Not a value (letters in a number): the field shows the value again, once left.
      else setTimeout(() => this.show(this.rows, this.stale))
    }
    if (kind === 'lines') {
      field = h('textarea', { id, rows: 3, spellcheck: false, 'aria-labelledby': label.id, onchange: commit })
    } else {
      field = h('input', {
        id,
        'aria-labelledby': label.id,
        // A number is typed as text: a number field follows the system's language (a comma
        // in French) and empties itself on a dot. A touch screen still shows a number pad.
        type: kind === 'flag' ? 'checkbox' : 'text',
        className: kind === 'flag' ? 'switch' : undefined,
        inputMode: kind === 'number' ? 'decimal' : undefined,
        autocomplete: 'off',
        spellcheck: false,
        onchange: commit,
        onkeydown: (e: KeyboardEvent) => {
          if (e.key === 'Enter') (e.target as HTMLElement).blur()
        },
      })
    }
    // Lines go under their name; any other field sits on its name's line, at the right.
    if (kind === 'lines') root.append(field)
    else head.append(field)
    const fill = (r: Row) => {
      if (document.activeElement === field) return
      if (field instanceof HTMLInputElement && field.type === 'checkbox') {
        field.checked = r.value === true
        field.indeterminate = !!r.mixed
      } else {
        field.value = r.mixed ? '' : kind === 'lines' && Array.isArray(r.value) ? r.value.join('\n') : String(r.value)
        field.placeholder = r.mixed ? '—' : ''
        if (field instanceof HTMLTextAreaElement) field.rows = Math.max(2, Math.min(8, field.value.split('\n').length + 1))
      }
    }
    return { root, label, reset, fill }
  }

  /** A sprite's row: its thumbnail and name, a click lists the game's sprites to pick another. */
  private buildSprite(name: string, head: HTMLElement, root: HTMLElement, label: HTMLLabelElement, reset: HTMLButtonElement): RowView {
    const list = h('div', { className: 'sprite-choices', hidden: true })
    const shown = h('span', { className: 'sprite-choice-name' })
    const thumb = h('span', { className: 'sprite-choice-thumb' })
    const button = h('button', {
      type: 'button',
      className: 'sprite-choice',
      'aria-labelledby': label.id,
      onclick: () => {
        if (!list.hidden) {
          list.hidden = true
          return
        }
        list.replaceChildren(...this.sprites().map((s) => h('button', {
          type: 'button',
          className: 'sprite-choice',
          title: s.name,
          onclick: () => {
            list.hidden = true
            this.onSet(name, s.name)
          },
        }, s.thumb(), h('span', {}, s.name))))
        list.hidden = false
      },
    }, thumb, shown)
    head.append(button)
    root.append(list)
    const fill = (r: Row) => {
      shown.textContent = r.mixed ? '—' : String(r.value)
      const found = this.sprites().find((s) => s.name === r.value)
      thumb.replaceChildren(...(found && !r.mixed ? [found.thumb()] : []))
    }
    return { root, label, reset, fill }
  }

  /** A place's or a link's row: where it leads (set on the maps), ↗ to show it, and Pick. */
  private buildPlace(variable: Declaration, root: HTMLElement, label: HTMLLabelElement, reset: HTMLButtonElement): RowView {
    const { name, kind } = variable
    let shown: Place | null = null
    const text = h('span', { className: 'place-text', 'aria-labelledby': label.id })
    const go = h('button', {
      type: 'button',
      className: 'icon',
      title: 'Show where it leads',
      'aria-label': `Show where ${name} leads`,
      html: icon('goto'),
      onclick: () => {
        if (shown) this.onGo(shown)
      },
    })
    const pick = h('button', {
      type: 'button',
      className: 'icon inspector-pick',
      title: kind === 'link'
        ? 'Pick what it links to: click an actor on the maps (Esc: cancel).'
        : 'Pick where it leads: click a spot on the maps, or an actor (Esc: cancel). Or drag the end of its arrow; ⌥ on another of the same kind links both ways.',
      'aria-label': `Pick where ${name} leads`,
      html: icon('origin'),
      onclick: (e: MouseEvent) => {
        // Esc cancels the pick from the page: a focused button would keep it.
        ;(e.currentTarget as HTMLElement).blur()
        this.onPick(name)
      },
    })
    root.append(h('div', { className: 'place-field' }, text, go, pick))
    const fill = (r: Row) => {
      if (kind === 'link') {
        const t = r.mixed ? null : (r.target ?? null)
        shown = t?.at ?? null
        text.textContent = r.mixed ? '—' : t ? `${t.actor} · ${t.map}` : r.value ? `${r.value} (deleted)` : 'none'
      } else {
        shown = r.mixed || !isPlace(r.value) ? null : r.value
        text.textContent = r.mixed ? '—' : isPlace(r.value) ? `${r.value.map} · ${r.value.x}, ${r.value.y}` : 'nowhere'
      }
      text.classList.toggle('muted', shown === null)
      go.disabled = shown === null
    }
    return { root, label, reset, fill, pick }
  }

  private update(v: RowView, r: Row) {
    const problem = r.mixed ? null : r.problem
    const invalid = !r.mixed && (!isFileValue(r.variable, r.value) || !!problem)
    v.root.classList.toggle('own', r.own)
    v.root.classList.toggle('invalid', invalid)
    const where = r.own ? 'set here' : "the code's default"
    v.label.title = r.mixed ? 'differs between the actors selected' : problem ? problem : invalid ? `wrong kind of value, ${where}` : where
    v.reset.hidden = !r.own
    v.fill(r)
  }
}

/** A field's value as its variable's kind, or undefined when it holds none (not a number).
 * A number takes a dot or a comma. A list of lines has one line of text per line of the field. */
function readField(f: Field, kind: Declaration['kind']): unknown {
  if (f instanceof HTMLInputElement && f.type === 'checkbox') return f.checked
  if (kind === 'number') {
    const text = f.value.trim().replace(',', '.')
    const n = text === '' ? NaN : Number(text)
    return Number.isFinite(n) ? n : undefined
  }
  if (kind === 'lines') return f.value === '' ? [] : f.value.split('\n')
  return f.value
}
