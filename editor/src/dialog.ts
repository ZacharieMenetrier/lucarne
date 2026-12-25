// Small modal dialogs and toast messages.

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || (v === false && !(k in el))) continue
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener)
    else if (k === 'html') el.innerHTML = String(v)
    else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of children) if (c !== null && c !== undefined) el.append(c)
  return el
}

/** A text field for a name or a code: nothing capitalized, completed or spell-checked. */
export function textField(props: Record<string, unknown> = {}): HTMLInputElement {
  return h('input', { type: 'text', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, ...props })
}

/**
 * Lights a slider's track up to its thumb (style.css reads --f, how far along it is, 0 to 1):
 * after its value is set, by the page or as it moves.
 */
export function fillSlider(input: HTMLInputElement) {
  const min = +input.min || 0, max = input.max === '' ? 100 : +input.max
  input.style.setProperty('--f', String(max > min ? (+input.value - min) / (max - min) : 0))
}

export interface DialogButton {
  label: string
  value: string
  /** 'left' puts a plain button on the left, like 'danger'. */
  kind?: 'primary' | 'danger' | 'left'
}

/**
 * Opens a modal dialog. Resolves with the chosen button's value, or null if it
 * is dismissed. `validate` can block closing by returning an error message.
 */
export function openDialog(
  title: string,
  body: HTMLElement,
  buttons: DialogButton[],
  validate?: (value: string) => string | null,
  className = '',
): Promise<string | null> {
  return new Promise((resolve) => {
    const error = h('p', { className: 'dialog-error' })
    const form = h('form', { method: 'dialog' }, h('h2', {}, title), body, error)
    const actions = h('div', { className: 'dialog-actions' })
    // The primary button comes first in the DOM (Enter triggers it); the CSS
    // reverses the order so it shows on the right.
    const ordered = [...buttons].reverse().sort((a, b) => Number(b.kind === 'primary') - Number(a.kind === 'primary'))
    for (const b of ordered) {
      actions.append(h('button', { type: 'submit', value: b.value, className: b.kind ?? '' }, b.label))
    }
    form.append(actions)
    const dialog = h('dialog', { className }, form)
    document.body.append(dialog)

    form.addEventListener('submit', (e) => {
      const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null
      const value = submitter?.value ?? buttons.find((b) => b.kind === 'primary')?.value ?? ''
      e.preventDefault()
      if (value !== 'cancel' && validate) {
        const message = validate(value)
        if (message) {
          error.textContent = message
          return
        }
      }
      dialog.close(value)
    })
    dialog.addEventListener('close', () => {
      const v = dialog.returnValue
      dialog.remove()
      resolve(v && v !== 'cancel' ? v : null)
    })
    dialog.showModal()
    body.querySelector<HTMLInputElement>('input')?.select()
  })
}

export async function confirmDialog(title: string, message: string, ok: string, danger = false) {
  const res = await openDialog(title, h('p', {}, message), [
    { label: 'Cancel', value: 'cancel' },
    { label: ok, value: 'ok', kind: danger ? 'danger' : 'primary' },
  ])
  return res === 'ok'
}

/**
 * Asks for a name, starting from `value` (selected): the name typed, trimmed, or null when
 * cancelled. `error` says what is wrong with a name, or null, and keeps the dialog open.
 */
export async function askName(title: string, value: string, action: string, error: (name: string) => string | null, label = 'Name'): Promise<string | null> {
  const input = textField({ value })
  const res = await openDialog(title, h('div', { className: 'fields' }, h('label', {}, label, input)), [
    { label: 'Cancel', value: 'cancel' },
    { label: action, value: 'ok', kind: 'primary' },
  ], () => error(input.value.trim()))
  return res === 'ok' ? input.value.trim() : null
}

let toastTimer = 0

/**
 * Says something for a moment at the bottom of the screen. With `actions` (Show, Undo), it stays
 * long enough to press one, and goes when one is pressed.
 */
export function toast(message: string, actions: readonly { label: string; run: () => void }[] = []) {
  const el = document.getElementById('toast')!
  const hide = () => el.classList.remove('visible')
  el.replaceChildren(h('span', {}, message), ...actions.map(({ label, run }) => h('button', { type: 'button', className: 'small', onclick: () => {
    hide()
    run()
  } }, label)))
  el.classList.toggle('with-actions', actions.length > 0)
  el.classList.add('visible')
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(hide, actions.length ? 8000 : 2200)
}

/** Does something to a file, and says so when it fails ("Could not rename: …"). Returns whether it was done. */
export async function attempt(what: string, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run()
    return true
  } catch (err) {
    toast(`Could not ${what}: ${(err as Error).message}`)
    return false
  }
}

/** "1 error", "3 errors". */
export function counted(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}
