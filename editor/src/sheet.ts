// A sheet: a card floating over the work (the image being drawn, the selection on the maps),
// its name and what it says beside it at the top, then a section a hairline apart for each
// thing it shows (the look is `.sheet` in style.css). A click on its name folds it to that
// line, for room on the work: a heading holding a button, as a disclosure is. Its chevron,
// where the sections' buttons end, is always there but quiet, brighter while the head is
// hovered: the head reads as a title first. What opens it elsewhere (an actor's code) may
// go before the name: a button cannot hold another, so it is beside the name's button, and
// so is the chevron, folding it too. Folded or not is kept by this browser, for each sheet: how one
// likes the page, not what the game is.

import { h } from './dialog'
import { icon } from './icons'

export interface Sheet {
  card: HTMLElement
  /** The sheet's name, at its top left. */
  name: HTMLElement
  /** What it says beside its name, small and quiet (a size); empty: nothing. */
  aside: HTMLElement
  /** Where a button goes on the line of its name, before the name. */
  actions: HTMLElement
}

/** A sheet with these attributes and sections, folded as `key` last kept it. */
export function sheet(props: Record<string, unknown>, key: string, ...sections: (Node | null)[]): Sheet {
  const name = h('span', { className: 'sheet-name' })
  const aside = h('span', { className: 'sheet-aside' })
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
  const actions = h('span', { className: 'sheet-actions' })
  const chevron = h('span', { className: 'sheet-chevron', 'aria-hidden': 'true', html: icon('expand'), onclick: () => fold.click() })
  const head = h('h2', { className: 'sheet-head' }, actions, fold, chevron)
  const card = h('section', { ...props, className: `float-card sheet ${String(props.className ?? '')}`.trim() }, head, ...sections)
  const show = () => {
    card.classList.toggle('folded', folded)
    fold.setAttribute('aria-expanded', String(!folded))
  }
  show()
  return { card, name, aside, actions }
}
