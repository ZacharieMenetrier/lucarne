// A side list's New button (New sprite, New sound, New map, Add an instrument…): the list's
// last row while the whole list shows, so that it follows what it makes; once the list scrolls,
// a last row would scroll out of sight, so it leaves the list for the foot of the panel, under
// the list and always in view. One rule for every list, decided by measuring: it goes into the
// list, and back out if the list then overflows. Trying it in first, every time, makes the
// outcome depend on the rows and the panel only, so it never flips back and forth.

/**
 * Keeps `button` in `list()` (the list shown: the Pixels page has one per tab, shown by
 * `hidden`) while it fits. The button's place in the markup is its place at the foot.
 */
export function dockNew(button: HTMLElement, list: () => HTMLElement) {
  const foot = document.createComment('New')
  button.before(foot)
  const panel = foot.parentElement!

  const fit = () => {
    const el = list()
    // Moved only when it must: a moved button loses the keyboard's focus.
    if (el.lastChild !== button) el.append(button)
    // A hidden page measures 0 by 0: the button stays in, and the panel's resize when the page
    // shows checks again.
    if (el.scrollHeight > el.clientHeight) foot.after(button)
    // Its own moves are not changes to the list.
    rows.takeRecords()
  }
  // The rows change (a render empties the list and the button with it: it comes back here,
  // before the frame is drawn), a row is hidden or a group of the tree opens.
  const rows = new MutationObserver(fit)
  rows.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] })
  // The panel changes size: the window, the page shown, the instruments above the songs.
  new ResizeObserver(fit).observe(panel)
  fit()
}
