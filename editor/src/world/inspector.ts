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
// Each kind has its control (see runtime/values.ts): a number or a string is a field, a flag a switch at the
// right of its name, a oneOf a dropdown of its options, a sprite a picker of the game's sprites.
// ↺ follows the name it clears, so the controls alone keep the right edge, lined up from row to row.
//
// A text shows its words, only to read: a click on them opens it on the Texts page, where they are
// written. Its arrow lists the game's texts, to say another one or to name a new one.
//
// A place and a link are set on the maps: the row says where it leads (`house · 40, 32`, or
// the target `door · house`), with ↗ to show it and Pick to set it with a click on the maps.
//
// A value the code does not accept stops the game with an error naming it: the inspector
// shows it too, its name in red, to fix here (a link whose target was deleted among them). A
// value set for a name the header no longer declares (renamed, removed) is listed last,
// struck through, for ↺ to remove.

import { isFileValue, isPlace, type Declaration, type Place } from '../../../runtime/values'
import type { TextsFile } from '../../../server/texts.mjs'
import { h, textField } from '../dialog'
import { icon } from '../icons'

/** Where a link leads, as the world page finds it: the target's name, its map, its feet. */
export interface LinkTarget {
  actor: string
  map: string
  at: Place
}

/** The game's texts, as the Texts page has them, for what the actors on the maps say. */
export interface MapTexts {
  /** What a text says, in the game's first language; '' while it says nothing. */
  said(name: string): string
  /** Why an actor cannot say it, or null. */
  problem(name: string): string | null
  /** The texts an actor can say, by their names or by what they say. */
  choices(typed: string): { name: string; first: string }[]
  nameError(name: string): string | null
  /** Opens it on the Texts page. */
  open(name: string): void
  /** Makes one with that name, and opens it there to be written. */
  add(name: string): void
  file(): TextsFile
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
  /** The game's texts, for what an actor says; null until the Texts page has read them. */
  texts: MapTexts | null = null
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
    if (kind === 'text') return this.buildText(variable, root, label, reset)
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
    const field = h('input', {
      id,
      'aria-labelledby': label.id,
      // A number is typed as text: a number field follows the system's language (a comma
      // in French) and empties itself on a dot. A touch screen still shows a number pad.
      type: kind === 'flag' ? 'checkbox' : 'text',
      className: kind === 'flag' ? 'switch' : undefined,
      inputMode: kind === 'number' ? 'decimal' : undefined,
      autocomplete: 'off',
      spellcheck: false,
      onchange: () => {
        const v = readField(field, kind)
        if (v !== undefined) this.onSet(name, v)
        // Not a value (letters in a number): the field shows the value again, once left.
        else setTimeout(() => this.show(this.rows, this.stale))
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') (e.target as HTMLElement).blur()
      },
    })
    head.append(field)
    const fill = (r: Row) => {
      if (document.activeElement === field) return
      if (field.type === 'checkbox') {
        field.checked = r.value === true
        field.indeterminate = !!r.mixed
      } else {
        field.value = r.mixed ? '' : String(r.value)
        field.placeholder = r.mixed ? '—' : ''
      }
    }
    return { root, label, reset, fill }
  }

  /** A text's row: its words, which open it on the Texts page, and the list to say another. */
  private buildText(variable: Declaration, root: HTMLElement, label: HTMLLabelElement, reset: HTMLButtonElement): RowView {
    const { name } = variable
    /** The text said, when there is one to open. */
    let said: string | null = null
    const words = h('button', { type: 'button', className: 'text-said', 'aria-labelledby': label.id, onclick: () => (said === null ? open() : this.texts?.open(said)) })
    const find = textField({ placeholder: 'Find a text, or name a new one', 'aria-label': `Find a text for ${name}` })
    const list = h('div', { className: 'text-choices-list' })
    const choices = h('div', { className: 'text-choices', hidden: true }, find, list)
    const pick = h('button', {
      type: 'button',
      className: 'icon',
      title: 'Say another text',
      'aria-label': `Pick the text of ${name}`,
      'aria-expanded': 'false',
      html: icon('expand'),
      onclick: () => (choices.hidden ? open() : close()),
    })
    const close = () => {
      choices.hidden = true
      pick.setAttribute('aria-expanded', 'false')
    }
    const open = () => {
      choices.hidden = false
      pick.setAttribute('aria-expanded', 'true')
      find.value = ''
      fillList()
      find.focus()
    }
    const fillList = () => {
      const { texts } = this
      if (!texts) return
      const row = (className: string, run: () => void, ...what: (string | Node)[]) => h('button', { type: 'button', className, onclick: () => {
        close()
        run()
      } }, ...what)
      // Typed as words, it is a name all the same (as on the Texts page).
      const typed = find.value.trim().toLowerCase().replace(/\s+/g, '-')
      list.replaceChildren(
        ...texts.choices(find.value).map((t) => row(`text-choice${t.name === said ? ' active' : ''}`, () => this.onSet(name, t.name), h('span', { className: 'text-choice-said' }, t.first || 'Not written yet'), h('span', { className: 'text-choice-name' }, t.name))),
        ...(typed && !texts.nameError(typed) ? [row('text-choice text-new', () => {
          this.onSet(name, typed)
          texts.add(typed)
        }, `New text “${typed}”`)] : []))
    }
    find.addEventListener('input', fillList)
    find.addEventListener('keydown', (e) => {
      if (e.isComposing) return
      if (e.key === 'Enter') list.querySelector('button')?.click()
      else if (e.key === 'Escape') {
        close()
        pick.focus()
      } else return
      e.preventDefault()
      e.stopPropagation()
    })
    root.append(h('div', { className: 'place-field' }, words, pick), choices)
    const fill = (r: Row) => {
      said = !r.mixed && typeof r.value === 'string' && !r.problem ? r.value : null
      const shown = said === null ? '' : (this.texts?.said(said) ?? '')
      words.textContent = r.mixed ? '—' : shown || (typeof r.value === 'string' ? r.value : 'nothing')
      words.classList.toggle('muted', !shown)
      words.title = said === null ? 'Pick a text' : `${said}: write it on the Texts page`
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

/** A field's value as its variable's kind, or undefined when it holds none (not a number). A number takes a dot or a comma. */
function readField(f: HTMLInputElement, kind: Declaration['kind']): number | string | boolean | undefined {
  if (f.type === 'checkbox') return f.checked
  if (kind === 'string') return f.value
  const text = f.value.trim().replace(',', '.')
  const n = text === '' ? NaN : Number(text)
  return Number.isFinite(n) ? n : undefined
}
