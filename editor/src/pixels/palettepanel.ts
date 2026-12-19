// The palette on the Pixels page: its colors to draw with (1 to 9 on the keyboard), see-through
// ones (#rrggbbaa) shown over the checkerboard, and the dialogs that change the palette (a
// color and its shadow, rows of 8, a palette imported from Lospec or sampled from the images,
// the palette simplified to fewer colors (see simplify.ts), its shadows guessed again).
//
// Every change of the palette is a step of the board's undo, with the pixels it changed
// (`Editor.changePalette`): undo brings back the palette and the sprites as they were together.
//
// Each color has a shadow, any color of the palette (see runtime/palette.ts): art data, which
// the pencil's Darker and Lighter follow and a game may draw its shadows with. Every swatch
// shows it as a band along its bottom, as a shadow lies at the foot of what casts it, so the
// palette's ramps, and a shadow that leaves its hue, are seen at a glance. A color's dialog
// picks it; a swatch's title names it.

import { TRANSPARENT, colorToHex, hexToColor, isHex, type Color } from '../color'
import { confirmDialog, h, openDialog, textField, toast } from '../dialog'
import type { Editor } from './editor'
import { icon } from '../icons'
import { createActionsMenu } from '../menu'
import { fetchLospecPalette, lospecSlug, type LospecPalette } from './lospec'
import { BUNDLED_PALETTES, bundledColors } from './palettes'
import { PALETTE_WARNING, normalizeHex, type Project } from '../project'
import { shadowsOf } from '../../../runtime/palette'
import { mergeOrder, simplify, simplifiedShadows } from './simplify'

/** Tiles per palette row. A palette always holds whole rows. */
const PALETTE_COLS = 8

/** The fewest colors Simplify leaves: one row. Fewer, a palette has no ramps left to shade with. */
const SIMPLIFY_MIN = PALETTE_COLS

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

export class PalettePanel {
  constructor(
    private readonly project: Project,
    private readonly editor: Editor,
  ) {
    $('palette-edit').innerHTML = icon('pencil')
    $('palette-edit').addEventListener('click', () => void this.edit())
    // A change, an undo or a redo: the project's palette follows, saved and shown.
    this.editor.onPalette = (p) => {
      this.project.setPalette(p.colors, p.shadows)
      void this.savePalette()
      this.render()
    }
  }

  /** The palette dialog: pick a color to edit, fill a free slot, add or remove rows of 8. */
  async edit() {
    const grid = h('div', { className: 'palette-edit-grid' })
    const count = h('span', { className: 'rows-count' })
    const less = h('button', { type: 'button', className: 'small icon-btn', title: 'Remove the last row', 'aria-label': 'Remove a row', html: icon('remove') })
    const more = h('button', { type: 'button', className: 'small icon-btn', title: 'Add a row', 'aria-label': 'Add a row', html: icon('add') })
    // The colors are what the dialog is for. What changes the whole palette at once is rare:
    // in one menu, on the title's line (another palette in its place, then this one reworked).
    const then = (run: () => Promise<unknown>) => () => void run().then(fill)
    const menu = createActionsMenu('Palette actions', [
      { label: 'Import from Lospec…', run: then(() => this.importLospec()) },
      { label: 'Use image colors…', run: then(() => this.sample()) },
      { label: 'Simplify…', run: then(() => this.simplify()), separated: true },
      { label: 'Regenerate shadows…', run: then(() => this.autoShadows()) },
    ])
    menu.el.classList.add('palette-menu')
    const simpler = [...menu.el.querySelectorAll<HTMLElement>('.menu-item')][2]
    const rowsControl = h('div', { className: 'rows-control' }, less, count, more)
    const fill = () => {
      const palette = this.project.palette
      const rows = this.paletteRows
      count.textContent = rows === 1 ? '1 row' : `${rows} rows`
      less.disabled = rows <= 1
      simpler.hidden = palette.length <= SIMPLIFY_MIN
      grid.replaceChildren()
      palette.forEach((hex, i) => {
        grid.append(h('button', { type: 'button', className: 'swatch', title: this.titleOf(hex), style: this.styleOf(hex), onclick: () => void this.editColor(i).then(fill) }))
      })
      for (let k = palette.length; k < rows * PALETTE_COLS; k++) {
        grid.append(h('button', { type: 'button', className: 'swatch add', title: 'Add a color', html: icon('add'), onclick: () => void this.editColor(null).then(fill) }))
      }
    }
    more.addEventListener('click', () => {
      this.change(this.project.palette, this.project.shadows, this.paletteRows + 1)
      fill()
    })
    less.addEventListener('click', async () => {
      const rows = this.paletteRows
      const kept = (rows - 1) * PALETTE_COLS
      const lost = this.project.palette.length - kept
      if (lost > 0 && !(await confirmDialog('Remove the last row?', `Its ${lost} color${lost > 1 ? 's' : ''} will be removed from the palette.`, 'Remove', true))) return
      this.change(this.project.palette.slice(0, kept), this.project.shadows, rows - 1)
      fill()
    })
    fill()
    const body = h('div', { className: 'fields' }, menu.el, grid)
    const done = openDialog('Palette', body, [{ label: 'Done', value: 'ok', kind: 'primary' }], undefined, 'palette-dialog')
    // The rows at the foot, across from Done.
    document.querySelector('dialog.palette-dialog .dialog-actions')?.append(rowsControl)
    // No button should look selected when it opens.
    const dialog = document.querySelector<HTMLElement>('dialog.palette-dialog')
    if (dialog) {
      dialog.tabIndex = -1
      dialog.focus()
    }
    await done
  }

  /** Replaces the palette with a bundled popular one, or any palette fetched from Lospec, after showing what it is. */
  private async importLospec() {
    const input = textField({ placeholder: 'https://lospec.com/palette-list/sweetie-16' })
    const list = h('div', { className: 'palette-library' })
    let picked: string | null = null
    for (const p of BUNDLED_PALETTES) {
      const strip = h('span', { className: 'strip' })
      for (const hex of bundledColors(p).slice(0, 12)) strip.append(h('i', { style: `background: ${hex}` }))
      list.append(
        h('button', {
          type: 'button',
          className: 'library-item',
          onclick: (e: Event) => {
            picked = p.slug
            ;(e.currentTarget as HTMLElement).closest('form')!.querySelector<HTMLButtonElement>('button.primary')!.click()
          },
        },
          h('span', { className: 'library-name' }, p.name, h('small', {}, `${bundledColors(p).length} colors${p.author ? ` · ${p.author}` : ''}`)),
          strip,
        ),
      )
    }
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Most popular on Lospec (offline)', list),
      h('label', {}, 'Or any palette from lospec.com: link or name', input),
    )
    const res = await openDialog('Import a palette', body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Find', value: 'ok', kind: 'primary' },
    ], () => (picked || lospecSlug(input.value) ? null : 'Pick a palette, or paste a link like lospec.com/palette-list/sweetie-16.'))
    if (!res) return

    let found: LospecPalette
    const bundled = picked ? BUNDLED_PALETTES.find((p) => p.slug === picked) : undefined
    if (bundled) {
      found = { name: bundled.name, author: bundled.author, colors: bundledColors(bundled) }
    } else {
      const slug = lospecSlug(input.value)
      if (!slug) return
      try {
        found = await fetchLospecPalette(slug)
      } catch (err) {
        toast(err instanceof TypeError ? 'Could not reach Lospec.' : (err as Error).message)
        return
      }
    }
    const preview = h('div', { className: 'palette-edit-grid' })
    for (const hex of found.colors) preview.append(h('span', { className: 'swatch', title: hex, style: `--c: ${hex}` }))
    const by = found.author ? ` by ${found.author}` : ''
    const ok = await openDialog(
      'Replace the palette?',
      h('div', { className: 'fields' },
        h('p', {}, `${found.name}${by}: ${found.colors.length} colors, from lospec.com.`),
        preview,
        h('p', { className: 'muted' }, 'Sprites keep their pixels, even those not in the new palette.'),
      ),
      [{ label: 'Cancel', value: 'cancel' }, { label: 'Replace', value: 'ok', kind: 'primary' }],
    )
    if (!ok) return

    // Another palette: its shadows are guessed afresh, to be picked from there.
    this.change(found.colors, {}, null)
    toast(`Palette "${found.name}" imported`)
  }

  /** Replaces the palette with every color the images are drawn in, once confirmed. */
  private async sample() {
    const colors = this.editor.imageColors()
    if (!colors.length) return toast('Nothing is drawn yet: no colors to sample')
    const ok = await confirmDialog(
      'Replace the palette?',
      `Your whole palette is replaced by the ${plural(colors.length, 'color')} of your sprites, tilesets and fonts. Undo (⌘Z) brings it back.`,
      'Replace',
    )
    if (!ok) return
    // The colors that stay keep the shadow picked for them; `change` guesses the others'.
    this.change(colors, this.project.shadows, null)
    toast(`Palette sampled: ${plural(colors.length, 'color')}`)
  }

  /** Guesses every shadow again (`shadowsOf`) from the colors as they are now, over those picked
   * or guessed when the palette was another, once confirmed. */
  private async autoShadows() {
    const { palette, shadows } = this.project
    const guessed = shadowsOf(palette)
    const changed = palette.filter((c) => guessed[c] !== shadows[c]).length
    if (!changed) return toast('Every shadow is already the automatic one')
    const ok = await confirmDialog(
      'Regenerate the shadows?',
      `${plural(changed, 'color')} of the palette ${changed === 1 ? 'gets another shadow' : 'get another shadow'}: a darker color of a close hue, over any you picked. Undo (⌘Z) brings them back.`,
      'Regenerate',
    )
    if (!ok) return
    this.change(palette, {}, this.paletteRows)
    toast(`Shadows regenerated: ${plural(changed, 'color')} changed`)
  }

  /**
   * A color's dialog: the color (#rrggbb, or #rrggbbaa for a see-through one), its shadow
   * (picked among the palette's colors, see-through ones too), and, for a color already in
   * the palette, whether a new value replaces it in every sprite.
   */
  private async editColor(index: number | null) {
    const old = index === null ? null : this.project.palette[index]
    const initial = old ?? colorToHex(this.editor.color)
    const picker = h('input', { type: 'color', value: initial.slice(0, 7) })
    const hex = textField({ value: initial })

    // The shadow picked: another color of the palette, or `ITSELF`, whatever the color is
    // typed as. None picked yet (a new color): the guess for the color typed, which follows
    // it until one is picked.
    const ITSELF = 'itself'
    let picked: string | null = old ? (this.project.shadows[old] ?? old) === old ? ITSELF : this.project.shadows[old] : null
    // As pixels write it: an opacity of ff is no opacity.
    const typed = () => (isHex(hex.value) ? colorToHex(hexToColor(hex.value)) : initial)
    const shadow = () =>
      picked === ITSELF ? typed() : picked ?? shadowsOf([...this.project.palette, typed()])[typed()] ?? typed()
    // The color's well: the color picker, hidden over the swatch as the palette will show it,
    // its shadow as the band along its bottom.
    const well = h('span', { className: 'swatch color-well' }, picker)
    const named = h('span', { className: 'shadow-name' })
    const choice = (c: string, title: string) =>
      h('button', {
        type: 'button',
        className: 'swatch',
        'data-hex': c,
        title,
        style: `--c: ${c}`,
        onclick: () => {
          picked = c
          show()
        },
      })
    // The color itself comes first, new or not: it is not in the palette yet when it is new,
    // and its swatch shows the color as typed.
    const self = choice(ITSELF, 'Itself: Darker leaves it as it is')
    const choices = [self, ...this.project.palette.filter((c) => c !== old).map((c) => choice(c, c))]
    const show = () => {
      const color = typed()
      const s = shadow()
      const itself = s === color
      self.setAttribute('style', `--c: ${color}`)
      well.setAttribute('style', this.styleOf(color, s))
      named.textContent = itself ? 'Itself' : s
      for (const b of choices) b.classList.toggle('active', b.dataset.hex === (itself ? ITSELF : s))
    }
    picker.addEventListener('input', () => {
      // The picker has no opacity: a see-through color keeps its own.
      hex.value = picker.value + typed().slice(7)
      show()
    })
    hex.addEventListener('input', () => {
      if (isHex(hex.value)) picker.value = normalizeHex(hex.value).slice(0, 7)
      show()
    })
    show()

    const replace = h('input', { type: 'checkbox', className: 'switch', checked: true })
    const body = h('div', { className: 'fields' },
      h('div', { className: 'color-row' }, well, hex),
      h('div', { className: 'shadow-field' },
        h('div', { className: 'shadow-head' }, h('span', {}, 'In shadow'), named),
        h('div', { className: 'shadow-pick' }, ...choices),
      ),
      old ? h('label', { className: 'switch-row' }, 'Also replace in every sprite', replace) : null,
    )
    const buttons = [
      ...(old ? [{ label: 'Remove', value: 'delete', kind: 'danger' as const }] : []),
      { label: 'Cancel', value: 'cancel' },
      { label: old ? 'Save' : 'Add', value: 'ok', kind: 'primary' as const },
    ]
    const res = await openDialog(old ? 'Palette color' : 'New color', body, buttons, (v) => {
      if (v === 'delete') return null
      if (!isHex(hex.value)) return 'Use the #rrggbb format, or #rrggbbaa for a see-through color.'
      if (hexToColor(hex.value) === TRANSPARENT) return 'A color with no opacity is empty: that is the eraser.'
      const value = typed()
      if (value !== old && this.project.palette.includes(value)) return 'This color is already in the palette.'
      return null
    })
    if (!res) return

    const palette = [...this.project.palette]
    let shadows = { ...this.project.shadows }
    const recolor = new Map<Color, Color>()
    if (res === 'delete' && index !== null) {
      // The colors it was the shadow of get a guess again (`setPalette`).
      palette.splice(index, 1)
      delete shadows[old!]
    } else {
      const value = typed()
      const s = shadow()
      if (index === null) palette.push(value)
      else palette[index] = value
      if (old && old !== value) {
        // Renamed: it stays the shadow of the colors it was the shadow of.
        shadows = Object.fromEntries(Object.entries(shadows).filter(([c]) => c !== old).map(([c, t]) => [c, t === old ? value : t]))
        if (replace.checked) recolor.set(hexToColor(old), hexToColor(value))
      }
      shadows[value] = s
    }
    const count = this.change(palette, shadows, this.editor.paletteRows, recolor).length
    if (count) toast(`Color replaced in ${count} image${count > 1 ? 's' : ''}`)
  }

  /**
   * Simplify: how many colors to keep (at least a row), with the palette they leave shown as
   * it will be, then a warning before every image changes. Opened from the palette dialog, or
   * from the warning under a palette of too many colors.
   */
  async simplify() {
    const palette = this.project.palette
    const usage: Record<string, number> = {}
    for (const [c, n] of this.editor.colorUsage()) if (c >>> 24 === 255) usage[colorToHex(c)] = n
    const order = mergeOrder(palette, usage)
    // See-through colors are not merged: they stay, and count.
    const fewest = Math.max(SIMPLIFY_MIN, palette.length - order.length)
    if (palette.length <= fewest) return
    // Down to the warning's count when past it, else a row less.
    let count = palette.length > PALETTE_WARNING ? PALETTE_WARNING : Math.max(fewest, Math.floor((palette.length - 1) / PALETTE_COLS) * PALETTE_COLS)

    // How many colors to keep, the dialog's one choice, first under its title: − and + a color
    // at a time, or the number typed (↑ and ↓ step it too).
    const max = palette.length - 1
    const less = h('button', { type: 'button', title: 'One color less', 'aria-label': 'One color less', html: icon('remove') })
    const more = h('button', { type: 'button', title: 'One color more', 'aria-label': 'One color more', html: icon('add') })
    const field = textField({ inputmode: 'numeric', value: String(count), 'aria-label': 'Colors to keep' })
    const control = h('div', { className: 'simplify-count' },
      h('span', { className: 'muted' }, 'Colors to keep'),
      h('span', { className: 'stepper' }, less, field, more),
      h('span', { className: 'muted' }, `of ${palette.length}`),
    )
    // The palette left, in as many slots as the most colors it can keep, those left over
    // empty: the dialog keeps its size, so nothing in it moves as the count changes.
    const grid = h('div', { className: 'palette-edit-grid' })
    const slots = Math.ceil(max / PALETTE_COLS) * PALETTE_COLS
    const told = h('p', { className: 'muted palette-hint simplify-told' })
    const result = () => {
      const s = simplify(palette, order, count)
      return { s, shadows: shadowsOf(s.colors, simplifiedShadows(this.project.shadows, s)) }
    }
    const typed = () => {
      const n = Number(field.value.trim())
      return Number.isInteger(n) && n >= fewest && n <= max ? n : null
    }
    const show = () => {
      const { s, shadows } = result()
      if (typed() !== count) field.value = String(count)
      less.disabled = count <= fewest
      more.disabled = count >= max
      // Each color kept, as the palette will show it, named with the colors turning into it.
      grid.replaceChildren()
      for (const c of s.colors) {
        const from = [...s.merged].filter(([, to]) => to === c).map(([removed]) => removed)
        const shadow = shadows[c]
        const named = shadow && shadow !== c ? `${c}, in shadow ${shadow}` : c
        grid.append(h('span', {
          className: 'swatch',
          title: from.length ? `${named}, and ${from.join(', ')} turning into it` : named,
          style: this.styleOf(c, shadow),
        }))
      }
      for (let k = s.colors.length; k < slots; k++) grid.append(h('span', { className: 'swatch empty' }))
      const pixels = [...s.merged.keys()].reduce((n, c) => n + (usage[c] ?? 0), 0)
      told.textContent = `${plural(s.merged.size, 'color')} removed · ${pixels ? `${plural(pixels, 'pixel')} change` : 'no pixel changes'}`
    }
    const step = (by: number) => {
      count = Math.min(max, Math.max(fewest, count + by))
      show()
    }
    less.addEventListener('click', () => step(-1))
    more.addEventListener('click', () => step(1))
    // Typing: each whole number in range shows at once; anything else waits, and leaving the
    // field puts back the count shown. Simplify takes the count the palette shows, as the
    // warning after it says: no error line, which would make the dialog grow.
    field.addEventListener('input', () => {
      const n = typed()
      if (n === null || n === count) return
      count = n
      show()
    })
    field.addEventListener('blur', () => show())
    field.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      e.preventDefault()
      step(e.key === 'ArrowUp' ? 1 : -1)
    })
    show()
    const body = h('div', { className: 'fields' }, control, grid,
      h('p', { className: 'muted palette-hint' }, 'Each color removed turns into the closest color kept, in every image.'),
      told,
    )
    const done = openDialog('Simplify the palette', body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Simplify', value: 'ok', kind: 'primary' },
    ], undefined, 'palette-dialog simplify-dialog')
    // Nothing looks selected when it opens.
    const dialog = document.querySelector<HTMLElement>('dialog.simplify-dialog')
    if (dialog) {
      dialog.tabIndex = -1
      dialog.focus()
    }
    const res = await done
    if (!res) return

    const { s, shadows } = result()
    const recolor = new Map<Color, Color>()
    for (const [from, to] of s.merged) if (usage[from]) recolor.set(hexToColor(from), hexToColor(to))
    const pixels = [...s.merged.keys()].reduce((n, c) => n + (usage[c] ?? 0), 0)
    const ok = await confirmDialog(
      `Simplify to ${count} colors?`,
      pixels
        ? `${plural(s.merged.size, 'color')} leave the palette, and ${plural(pixels, 'pixel')} of your sprites, tilesets and fonts change to the closest color kept. Undo (⌘Z) brings back the palette and the images.`
        : `${plural(s.merged.size, 'color')} leave the palette; no image uses them. Undo (⌘Z) brings them back.`,
      'Simplify',
    )
    if (!ok) return
    this.change(s.colors, shadows, null, recolor)
    toast(`Palette simplified to ${count} colors`)
  }

  /** Saves palette.json; a failure is said, and the palette stays as it is here. */
  private async savePalette() {
    try {
      await this.project.savePalette()
    } catch (err) {
      toast(`Palette not saved: ${(err as Error).message}`)
    }
  }

  /**
   * Changes the palette (its colors, their shadows, its rows), and colors in every image
   * (`recolor`), as one undo step; `onPalette` saves it. A color whose shadow is not given gets
   * the guess (`shadowsOf`), kept from then on. The images changed, by name.
   */
  private change(colors: string[], shadows: Record<string, string>, rows: number | null, recolor?: Map<Color, Color>) {
    return this.editor.changePalette({ colors, shadows: shadowsOf(colors, shadows), rows }, recolor)
  }

  /** A swatch's colors: its own, and its shadow as a band along its bottom (none when it is its own). */
  private styleOf(hex: string, shadow = this.project.shadows[hex]) {
    return shadow && shadow !== hex ? `--c: ${hex}; --s: ${shadow}` : `--c: ${hex}`
  }

  private titleOf(hex: string) {
    const s = this.project.shadows[hex]
    return s && s !== hex ? `${hex}, in shadow ${s}` : hex
  }

  /** Rows in the palette: enough for every color, at least what the user asked for. */
  private get paletteRows() {
    return Math.max(1, Math.ceil(this.project.palette.length / PALETTE_COLS), this.editor.paletteRows ?? 0)
  }

  render() {
    const grid = $('palette-grid')
    grid.replaceChildren()
    this.project.palette.forEach((hex, i) => {
      grid.append(
        h('button', {
          className: 'swatch',
          title: i < 9 ? `${this.titleOf(hex)} (${i + 1})` : this.titleOf(hex),
          'data-hex': hex,
          style: this.styleOf(hex),
          onclick: () => this.editor.setColor(hexToColor(hex)),
        }),
      )
    })
    // Free slots of the last rows, so the palette always shows whole rows.
    for (let k = this.project.palette.length; k < this.paletteRows * PALETTE_COLS; k++) grid.append(h('span', { className: 'swatch empty' }))
    const n = this.project.palette.length
    const warn = $('palette-warning')
    warn.hidden = n <= PALETTE_WARNING
    warn.replaceChildren(
      `${n} colors: beyond ${PALETTE_WARNING}, a palette gets hard to keep consistent. `,
      h('button', { type: 'button', className: 'link', onclick: () => void this.simplify() }, 'Simplify…'),
    )
    this.mark()
  }

  /** Marks the color drawn with (none with the eraser). */
  mark() {
    const current = colorToHex(this.editor.color)
    const drawing = this.editor.tool !== 'eraser'
    for (const el of $('palette-grid').querySelectorAll<HTMLElement>('.swatch[data-hex]')) {
      el.classList.toggle('active', el.dataset.hex === current && drawing)
    }
  }
}

/** "1 pixel", "1,840 pixels". */
function plural(n: number, word: string) {
  return `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`
}
