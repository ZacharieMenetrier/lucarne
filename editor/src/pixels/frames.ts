// The animation panel of the Pixels page, under the board: the frames of the sprite being drawn
// (or of an autotile), to pick, reorder (drag), add, duplicate or delete, and its speed. It is
// always there for a sprite, nothing to open; a tileset or a font, one image, has none. The
// animation plays on the board, where the sprite is.

import { fillSlider, h } from '../dialog'
import { MAX_FPS, MIN_FPS, type Editor } from './editor'
import { icon } from '../icons'
import { isStillImage } from '../sprite'
import { makeThumb } from '../thumbs'

/** The room of a frame's picture, in CSS pixels, inside its tile. */
const THUMB = 56

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

export class FramesPanel {
  /** What the strip shows: rebuilt when it changes. */
  private framesKey = ''
  /** The frame last brought into view. */
  private seen = ''
  /** A frame was just dragged: the click that follows must not select. */
  private frameDragged = false

  /** Wires the panel's buttons (in index.html). */
  constructor(private readonly editor: Editor, toggleOnion: () => void) {
    // Shown or hidden at once, before the next picture: a sprite opened from the list is then put
    // in the middle of the room the board has left.
    editor.subscribe(() => ($('frames').hidden = this.still))
    $('onion').innerHTML = icon('onion')
    $('onion').addEventListener('click', toggleOnion)
    $('frame-add').innerHTML = icon('add')
    $('frame-dup').innerHTML = icon('copy')
    $('frame-del').innerHTML = icon('trash')
    $('play').addEventListener('click', () => {
      this.editor.playing ? this.editor.stop() : this.editor.play()
    })
    const fps = $<HTMLInputElement>('fps')
    fps.addEventListener('input', () => {
      $('fps-value').textContent = fps.value
      fillSlider(fps)
    })
    fps.addEventListener('change', () => {
      this.editor.setFps(Number(fps.value))
      fps.value = String(this.editor.fps)
      $('fps-value').textContent = fps.value
      fillSlider(fps)
    })
    fps.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') fps.blur()
    })
    // The strip has no scrollbar: a plain mouse wheel moves it too.
    $('frame-strip').addEventListener('wheel', (e) => {
      if (!e.deltaX && !e.shiftKey) $('frame-strip').scrollLeft += e.deltaY
    }, { passive: true })
    $('frame-add').addEventListener('click', () => this.editor.addFrame())
    $('frame-dup').addEventListener('click', () => this.editor.duplicateFrame())
    $('frame-del').addEventListener('click', () => this.editor.deleteFrame())
  }

  /** Nothing to animate: no image, or one that is a single picture (a tileset, a font). */
  private get still() {
    const sprite = this.editor.sprite
    return !sprite || isStillImage(sprite)
  }

  /** Shows the panel for a sprite. Redraws the strip when the frames changed; otherwise only the
   * highlights. `onion`: whether onion skin is on. */
  render(onion: boolean) {
    const panel = $('frames')
    const ed = this.editor
    const sprite = ed.sprite
    panel.hidden = this.still
    if (!sprite || panel.hidden) return
    // The frames are seen on the board's color, as on the board; on the body, for the one dragged too.
    document.body.style.setProperty('--board', ed.background)
    const n = sprite.meta.frames.length
    const key = `${sprite.name}|${n}|${sprite.meta.frameWidth}x${sprite.meta.frameHeight}`
    const strip = $('frame-strip')
    if (key !== this.framesKey) {
      this.framesKey = key
      strip.replaceChildren()
      sprite.meta.frames.forEach((_, i) => {
        strip.append(
          h('div', {
            className: 'frame',
            'data-frame': i,
            title: 'Drag to reorder',
            onclick: () => {
              if (!this.frameDragged) this.editor.setFrameIndex(i)
            },
            onpointerdown: (e: PointerEvent) => this.startFrameDrag(e, i),
          },
            h('div', { className: 'frame-view' }),
            h('div', { className: 'frame-meta' }, String(i + 1))),
        )
      })
      this.refreshThumbs()
    }
    const shown = ed.playing ? ed.playIndex : ed.frame
    // Linked copies: the frames that have one are marked, the others dim (what to fix by hand).
    const linked = ed.link ? new Set(ed.link.copies.filter((c) => c.on && c.name === sprite.name).map((c) => c.f)) : null
    for (const el of strip.querySelectorAll<HTMLElement>('.frame')) {
      const i = Number(el.dataset.frame)
      el.classList.toggle('active', i === ed.frame)
      el.classList.toggle('playing', ed.playing && i === shown)
      el.classList.toggle('linked', !!linked?.has(i))
      el.classList.toggle('unlinked', !!linked && !linked.has(i))
    }
    // Another frame drawn is brought into view: a long animation runs off the strip.
    const seen = `${key}|${ed.frame}`
    if (seen !== this.seen) {
      this.seen = seen
      strip.children[ed.frame]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    const fpsInput = $<HTMLInputElement>('fps')
    if (document.activeElement !== fpsInput) {
      fpsInput.value = String(Math.min(MAX_FPS, Math.max(MIN_FPS, ed.fps)))
      $('fps-value').textContent = fpsInput.value
      fillSlider(fpsInput)
    }
    // Only touch the button when its state changes: replacing its icon on every
    // animation tick would swallow clicks (press and release on different nodes).
    const playState = ed.playing ? 'pause' : 'play'
    if ($('play').dataset.state !== playState) {
      $('play').dataset.state = playState
      $('play').innerHTML = icon(playState)
      $('play').setAttribute('aria-label', ed.playing ? 'Pause' : 'Play')
    }
    $<HTMLButtonElement>('play').disabled = n < 2
    $<HTMLButtonElement>('frame-del').disabled = n < 2
    // Onion skin needs a frame before: a sprite with one frame has none.
    $<HTMLButtonElement>('onion').disabled = n < 2
    $('onion').classList.toggle('active', onion)
    $('onion').setAttribute('aria-pressed', String(onion))
  }

  /** Drag and drop to reorder frames (pointer events, so it works with touch and stylus).
   * A ghost of the frame follows the pointer, the others slide aside to open a gap. */
  private startFrameDrag(e: PointerEvent, from: number) {
    if (e.button !== 0) return
    const strip = $('frame-strip')
    const cells = [...strip.querySelectorAll<HTMLElement>('.frame')]
    const cell = cells[from]
    const rects = cells.map((c) => c.getBoundingClientRect())
    const step = cells.length > 1 ? rects[1].left - rects[0].left : rects[0].width
    const grab = e.clientX - rects[from].left
    let ghost: HTMLElement | null = null
    let to = from

    const place = (x: number) => {
      // The slot whose middle is closest to the pointer.
      let best = 0
      rects.forEach((r, i) => {
        if (Math.abs(x - (r.left + r.width / 2)) < Math.abs(x - (rects[best].left + rects[best].width / 2))) best = i
      })
      to = best
      cells.forEach((c, i) => {
        let dx = 0
        if (i === from) dx = (to - from) * step
        else if (from < to && i > from && i <= to) dx = -step
        else if (from > to && i >= to && i < from) dx = step
        c.style.transform = dx ? `translateX(${dx}px)` : ''
      })
    }
    const start = () => {
      ghost = cell.cloneNode(true) as HTMLElement
      // A cloned canvas is blank: copy its pixels.
      const src = cell.querySelector('canvas')
      const dst = ghost.querySelector('canvas')
      if (src && dst) dst.getContext('2d')!.drawImage(src, 0, 0)
      ghost.classList.add('frame-ghost')
      ghost.style.width = `${rects[from].width}px`
      ghost.style.top = `${rects[from].top}px`
      document.body.append(ghost)
      cell.classList.add('dragging')
      strip.classList.add('reordering')
    }
    const move = (ev: PointerEvent) => {
      if (!ghost) {
        if (Math.abs(ev.clientX - e.clientX) < 6) return
        start()
      }
      ghost!.style.left = `${ev.clientX - grab}px`
      place(ev.clientX)
    }
    const end = () => {
      cell.removeEventListener('pointermove', move)
      cell.removeEventListener('pointerup', end)
      cell.removeEventListener('pointercancel', end)
      if (!ghost) return
      ghost.remove()
      // Back to the normal layout without animating, then apply the change.
      strip.classList.remove('reordering')
      cell.classList.remove('dragging')
      for (const c of cells) c.style.transform = ''
      this.frameDragged = true
      setTimeout(() => (this.frameDragged = false), 0)
      this.editor.moveFrameTo(from, to)
      this.refreshThumbs()
    }
    // Capture from the start so a fast drag outside the cell is still followed.
    cell.setPointerCapture(e.pointerId)
    cell.addEventListener('pointermove', move)
    cell.addEventListener('pointerup', end)
    cell.addEventListener('pointercancel', end)
  }

  refreshThumbs() {
    const panel = $('frames')
    const snap = panel.hidden ? null : this.editor.snapshot()
    if (!snap) return
    const views = $('frame-strip').querySelectorAll<HTMLElement>('.frame-view')
    views.forEach((view, i) => {
      const bmp = snap.frames[i]
      if (!bmp) return
      // Whole screen pixels when it can: every pixel of the art is as wide as the others.
      const side = Math.max(bmp.width, bmp.height)
      const fit = (THUMB / side) * devicePixelRatio
      view.replaceChildren(makeThumb(bmp, (side * (fit > 1 ? Math.floor(fit) : fit)) / devicePixelRatio))
    })
  }
}
