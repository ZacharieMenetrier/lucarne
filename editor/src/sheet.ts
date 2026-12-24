// A sheet: a card floating over the work or docked under a palette (the image being drawn, the selection on the maps),
// its name and what it says beside it at the top, then a section a hairline apart for each
// thing it shows (the look is `.sheet` in style.css). A click on its name folds it to that
// line, for room on the work: a heading holding a button, as a disclosure is. Its chevron,
// where the sections' buttons end, is always there but quiet, brighter while the head is
// hovered: the head reads as a title first. A
// button cannot hold another, so the chevron is beside the name's button, folding it too. Folded or not is kept by this browser, for each sheet: how one
// likes the page, not what the game is.

import { h } from './dialog'
import { icon } from './icons'

export interface Sheet {
  card: HTMLElement
  /** The sheet's name, at its top left. */
  name: HTMLElement
  /** What it says beside its name, small and quiet (a size); empty: nothing. */
  aside: HTMLElement
}

/**
 * A sheet with these attributes and sections, folded as `key` last kept it; without a key it is
 * docked, over nothing, so it never folds: its head is only its title.
 */
export function sheet(props: Record<string, unknown>, key: string | null, ...sections: (Node | null)[]): Sheet {
  const name = h('span', { className: 'sheet-name' })
  const aside = h('span', { className: 'sheet-aside' })
  const make = (...head: Node[]) =>
    h('section', { ...props, className: `float-card sheet ${key === null ? 'docked ' : ''}${String(props.className ?? '')}`.trim() }, h('h2', { className: 'sheet-head' }, ...head), ...sections)
  if (key === null) return { card: make(h('span', { className: 'sheet-fold' }, name, aside)), name, aside }
  let folded = false
  try {
    folded = localStorage.getItem(key) === '1'
  } catch {}
  const fold = h('button', {
    type: 'button',
    className: 'sheet-fold',
    onclick: () => {
      folded = !folded
      try {
        localStorage.setItem(key, folded ? '1' : '')
      } catch {}
      show()
    },
  }, name, aside)
  const chevron = h('span', { className: 'sheet-chevron', 'aria-hidden': 'true', html: icon('expand'), onclick: () => fold.click() })
  const card = make(fold, chevron)
  const show = () => {
    card.classList.toggle('folded', folded)
    fold.setAttribute('aria-expanded', String(!folded))
  }
  show()
  return { card, name, aside }
}
