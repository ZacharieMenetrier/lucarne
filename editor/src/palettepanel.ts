// The palette on the Pixels page: its colors to draw with (1 to 9 on the keyboard), the
// shade ink for shadows (S, see runtime/shade.ts), and the dialogs that change the palette
// (a color, rows of 8, a palette imported from Lospec).

import { SHADE, colorToHex, hexToColor, isHex } from './color'
import { confirmDialog, h, openDialog, toast } from './dialog'
import type { Editor } from './editor'
import { icon } from './icons'
import { fetchLospecPalette, lospecSlug, type LospecPalette } from './lospec'
import { BUNDLED_PALETTES, bundledColors } from './palettes'
import { PALETTE_WARNING, normalizeHex, type Project } from './project'

/** Tiles per palette row. A palette always holds whole rows. */
const PALETTE_COLS = 8

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

export class PalettePanel {
  constructor(
    private readonly project: Project,
    private readonly editor: Editor,
    /** Rows were added or removed (they are saved in board.json). */
    private readonly onRows: () => void,
  ) {
    $('palette-edit').innerHTML = icon('pencil')
    $('palette-edit').addEventListener('click', () => void this.edit())
    $('palette-shade').addEventListener('click', () => this.editor.setColor(SHADE))
  }

  /** The palette dialog: pick a color to edit, fill a free slot, add or remove rows of 8. */
  async edit() {
    const grid = h('div', { className: 'palette-edit-grid' })
    const count = h('span', { className: 'rows-count' })
    const less = h('button', { type: 'button', className: 'small icon-btn', title: 'Remove the last row', 'aria-label': 'Remove a row', html: icon('remove') })
    const more = h('button', { type: 'button', className: 'small icon-btn', title: 'Add a row', 'aria-label': 'Add a row', html: icon('add') })
    const fill = () => {
      const palette = this.project.palette
      const rows = this.paletteRows
      count.textContent = rows === 1 ? '1 row' : `${rows} rows`
      less.disabled = rows <= 1
      grid.replaceChildren()
      palette.forEach((hex, i) => {
        grid.append(h('button', { type: 'button', className: 'swatch', title: hex, style: `--c: ${hex}`, onclick: () => void this.editColor(i).then(fill) }))
      })
      for (let k = palette.length; k < rows * PALETTE_COLS; k++) {
        grid.append(h('button', { type: 'button', className: 'swatch add', title: 'Add a color', html: icon('add'), onclick: () => void this.editColor(null).then(fill) }))
      }
    }
    const setRows = (rows: number) => {
      this.editor.paletteRows = rows
      this.onRows()
      this.render()
      fill()
    }
    more.addEventListener('click', () => setRows(this.paletteRows + 1))
    less.addEventListener('click', async () => {
      const rows = this.paletteRows
      const kept = (rows - 1) * PALETTE_COLS
      const lost = this.project.palette.length - kept
      if (lost > 0) {
        if (!(await confirmDialog('Remove the last row?', `Its ${lost} color${lost > 1 ? 's' : ''} will be removed from the palette.`, 'Remove', true))) return
        const palette = this.project.palette.slice(0, kept)
        this.project.palette = palette
        this.editor.setPalette(palette)
        try {
          await this.project.savePalette()
        } catch (err) {
          toast(`Palette not saved: ${(err as Error).message}`)
        }
      }
      setRows(rows - 1)
    })
    fill()
    const lospec = h('button', { type: 'button', className: 'ghost left', title: 'Import a palette: popular ones or any from lospec.com', onclick: () => void this.importLospec().then(fill) }, 'Import…')
    const body = h('div', { className: 'fields' },
      h('div', { className: 'rows-control' }, less, count, more),
      grid,
    )
    const done = openDialog('Palette', body, [{ label: 'Done', value: 'ok', kind: 'primary' }], undefined, 'palette-dialog')
    // The import button sits in the footer, on the left, opposite Done.
    document.querySelector('dialog.palette-dialog .dialog-actions')?.append(lospec)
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
    const input = h('input', { type: 'text', placeholder: 'https://lospec.com/palette-list/sweetie-16', autocapitalize: 'off', autocomplete: 'off', spellcheck: false })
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

    this.project.palette = found.colors
    this.editor.setPalette(found.colors)
    this.editor.paletteRows = null
    this.onRows()
    try {
      await this.project.savePalette()
    } catch (err) {
      toast(`Palette not saved: ${(err as Error).message}`)
    }
    this.render()
    toast(`Palette "${found.name}" imported`)
  }

  private async editColor(index: number | null) {
    const old = index === null ? null : this.project.palette[index]
    const initial = old ?? colorToHex(this.editor.color).slice(0, 7)
    const picker = h('input', { type: 'color', value: initial })
    const hex = h('input', { type: 'text', value: initial, autocapitalize: 'off', autocomplete: 'off', spellcheck: false })
    picker.addEventListener('input', () => (hex.value = picker.value))
    hex.addEventListener('input', () => {
      if (isHex(hex.value)) picker.value = normalizeHex(hex.value).slice(0, 7)
    })
    const replace = h('input', { type: 'checkbox', checked: true })
    const body = h('div', { className: 'fields' },
      h('div', { className: 'color-row' }, picker, hex),
      old ? h('label', { className: 'check' }, replace, 'Also replace in every sprite') : null,
    )
    const buttons = [
      ...(old ? [{ label: 'Remove', value: 'delete', kind: 'danger' as const }] : []),
      { label: 'Cancel', value: 'cancel' },
      { label: old ? 'Save' : 'Add', value: 'ok', kind: 'primary' as const },
    ]
    const res = await openDialog(old ? 'Palette color' : 'New color', body, buttons, (v) => {
      if (v === 'delete') return null
      if (!isHex(hex.value) || normalizeHex(hex.value).length !== 7) return 'Use the #rrggbb format.'
      const value = normalizeHex(hex.value)
      if (value !== old && this.project.palette.includes(value)) return 'This color is already in the palette.'
      return null
    })
    if (!res) return

    const palette = [...this.project.palette]
    if (res === 'delete' && index !== null) {
      palette.splice(index, 1)
    } else {
      const value = normalizeHex(hex.value)
      if (index === null) palette.push(value)
      else palette[index] = value
      if (old && old !== value && replace.checked) this.replaceEverywhere(old, value)
    }
    this.project.palette = palette
    this.editor.setPalette(palette)
    try {
      await this.project.savePalette()
    } catch (err) {
      toast(`Palette not saved: ${(err as Error).message}`)
    }
    this.render()
  }

  private replaceEverywhere(fromHex: string, toHex: string) {
    const from = hexToColor(fromHex)
    const to = hexToColor(toHex)
    if (this.editor.color === from) this.editor.color = to
    // Every sprite, as a single undo step.
    const count = this.editor.replaceColorEverywhere(from, to).length
    if (count) toast(`Color replaced in ${count} sprite${count > 1 ? 's' : ''}`)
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
          title: i < 9 ? `${hex} (${i + 1})` : hex,
          'data-hex': hex,
          style: `--c: ${hex}`,
          onclick: () => this.editor.setColor(hexToColor(hex)),
        }),
      )
    })
    // Free slots of the last rows, so the palette always shows whole rows.
    for (let k = this.project.palette.length; k < this.paletteRows * PALETTE_COLS; k++) grid.append(h('span', { className: 'swatch empty' }))
    const n = this.project.palette.length
    const warn = $('palette-warning')
    warn.hidden = n <= PALETTE_WARNING
    warn.textContent = `${n} colors: beyond ${PALETTE_WARNING}, a palette gets hard to keep consistent.`
    this.mark()
  }

  /** Marks the color drawn with (none with the eraser). */
  mark() {
    const current = colorToHex(this.editor.color)
    const drawing = this.editor.tool !== 'eraser'
    for (const el of $('palette-grid').querySelectorAll<HTMLElement>('.swatch[data-hex]')) {
      el.classList.toggle('active', el.dataset.hex === current && drawing)
    }
    $('palette-shade').classList.toggle('active', this.editor.color === SHADE && drawing)
  }
}
