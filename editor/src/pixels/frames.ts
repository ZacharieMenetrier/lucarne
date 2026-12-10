// The animation panel of the Pixels page: the frames of the sprite being drawn, to pick,
// reorder (drag), add, duplicate or delete, and its speed. On a tileset, with an animation
// chosen in its card (the Animation tool), the same panel shows that animation: its tiles in
// turn (a click on a tile of the tileset adds one), to pick, reorder, repeat or delete, and
// its speed.

import { fillSlider, h } from '../dialog'
import { MAX_FPS, MIN_FPS, type Editor } from './editor'
import { icon } from '../icons'
import { extract } from '../bitmap'
import { isStillImage, isTileset } from '../sprite'
import { makeThumb } from '../thumbs'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

export class FramesPanel {
  /** Whether it was opened (A, or Animation in the sprite's card): it shows for a sprite,
   * never for a tileset or a font, which are one image. */
  private open = false
  /** What the strip shows: rebuilt when it changes. */
  private framesKey = ''
  /** A frame was just dragged: the click that follows must not select. */
  private frameDragged = false
  /** A tileset's animation playing in the panel: the frame shown, and its timer. */
  private animPlaying: { index: number; timer: ReturnType<typeof setInterval> } | null = null

  /** Wires the panel's buttons (in index.html). */
  constructor(private readonly editor: Editor) {
    $('frame-add').innerHTML = icon('add')
    $('frame-dup').innerHTML = icon('copy')
    $('frame-del').innerHTML = icon('trash')
    $('play').addEventListener('click', () => {
      if (this.tileAnimation) return this.toggleAnimation()
      this.editor.playing ? this.editor.stop() : this.editor.play()
    })
    const fps = $<HTMLInputElement>('fps')
    fps.addEventListener('input', () => {
      $('fps-value').textContent = fps.value
      fillSlider(fps)
    })
    fps.addEventListener('change', () => {
      if (this.tileAnimation) {
        this.editor.setAnimationFps(Number(fps.value))
        fps.value = String(this.tileAnimation?.fps ?? fps.value)
        if (this.animPlaying) this.toggleAnimation(true)
      } else {
        this.editor.setFps(Number(fps.value))
        fps.value = String(this.editor.fps)
      }
      $('fps-value').textContent = fps.value
      fillSlider(fps)
    })
    fps.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') fps.blur()
    })
    $('frame-add').addEventListener('click', () => this.editor.addFrame())
    $('frame-dup').addEventListener('click', () => (this.tileAnimation ? this.editor.repeatAnimationFrame() : this.editor.duplicateFrame()))
    $('frame-del').addEventListener('click', () => (this.tileAnimation ? this.editor.deleteAnimationFrame() : this.editor.deleteFrame()))
  }

  /** The tileset's animation the panel shows: the one chosen in its card, with the Animation tool. */
  private get tileAnimation() {
    const ed = this.editor
    return ed.sprite && isTileset(ed.sprite.name) && ed.tool === 'animation' ? ed.chosenAnimation : null
  }

  /** Plays the tileset's animation in the panel, or stops it (`again`: starts it again, at its new speed). */
  private toggleAnimation(again = false) {
    const running = this.animPlaying
    if (running) clearInterval(running.timer)
    this.animPlaying = null
    if (running && !again) return this.render()
    const a = this.tileAnimation
    if (!a || a.frames.length < 2) return this.render()
    const state = { index: running?.index ?? 0, timer: setInterval(() => {
      const now = this.tileAnimation
      if (!now || now.frames.length < 2) return this.toggleAnimation()
      state.index = (state.index + 1) % now.frames.length
      this.render()
    }, 1000 / a.fps) }
    this.animPlaying = state
    this.render()
  }

  /** The panel for a tileset's animation: its tiles in turn, as thumbs. */
  private renderAnimation(a: { name: string; frames: { column: number; row: number }[]; fps: number }) {
    const ed = this.editor
    const sprite = ed.sprite!
    const panel = $('frames')
    if (panel.hidden) {
      panel.hidden = false
      this.framesKey = ''
    }
    const strip = $('frame-strip')
    const key = `${sprite.name}|${a.name}|${JSON.stringify(a.frames)}|${ed.tileSize}`
    if (key !== this.framesKey) {
      this.framesKey = key
      const t = ed.tileSize
      strip.replaceChildren(...a.frames.map((f, i) => h('div', {
        className: 'frame',
        'data-frame': i,
        title: 'Drag to reorder',
        onclick: () => {
          if (!this.frameDragged) ed.setAnimationFrame(i)
        },
        onpointerdown: (e: PointerEvent) => this.startFrameDrag(e, i),
      },
        h('div', { className: 'frame-view' }, makeThumb(extract(sprite.frames[0], { x: f.column * t, y: f.row * t, w: t, h: t }), 56)),
        h('div', { className: 'frame-meta' }, String(i + 1)))))
      if (!a.frames.length) strip.append(h('div', { className: 'frame-hint' }, 'Click tiles of the tileset to add them, in turn'))
    }
    const shown = this.animPlaying?.index ?? -1
    for (const el of strip.querySelectorAll<HTMLElement>('.frame')) {
      const i = Number(el.dataset.frame)
      el.classList.toggle('active', i === ed.animationFrame)
      el.classList.toggle('playing', i === shown)
      el.classList.remove('linked', 'unlinked')
    }
    const fpsInput = $<HTMLInputElement>('fps')
    fpsInput.disabled = false
    if (document.activeElement !== fpsInput) {
      fpsInput.value = String(Math.min(MAX_FPS, Math.max(MIN_FPS, a.fps)))
      $('fps-value').textContent = fpsInput.value
      fillSlider(fpsInput)
    }
    const playState = this.animPlaying ? 'pause' : 'play'
    if ($('play').dataset.state !== playState) {
      $('play').dataset.state = playState
      $('play').innerHTML = icon(playState)
      $('play').setAttribute('aria-label', this.animPlaying ? 'Pause' : 'Play')
    }
    $<HTMLButtonElement>('play').disabled = a.frames.length < 2
    // Frames are added by clicking tiles: no blank one. Duplicate shows the frame once more.
    $<HTMLButtonElement>('frame-add').disabled = true
    $<HTMLButtonElement>('frame-dup').disabled = !a.frames.length
    $<HTMLButtonElement>('frame-del').disabled = !a.frames.length
  }

  get opened() {
    return this.open
  }

  /** The panel shows a sprite's frames (not a tileset's animation): onion skin is shown. */
  get showsFrames() {
    return !$('frames').hidden && !this.tileAnimation
  }

  toggle() {
    this.open = !this.open
    this.render()
  }

  /** Shows the panel when it is open on a sprite. Redraws the strip when the frames changed;
   * otherwise only the highlights. */
  render() {
    const panel = $('frames')
    const ed = this.editor
    const animation = this.tileAnimation
    if (animation) return this.renderAnimation(animation)
    if (this.animPlaying) {
      clearInterval(this.animPlaying.timer)
      this.animPlaying = null
    }
    const sprite = ed.sprite
    const hidden = !this.open || !sprite || isStillImage(sprite)
    if (panel.hidden !== hidden) {
      panel.hidden = hidden
      // The stage changed size: the canvas follows by itself (ResizeObserver).
      this.framesKey = ''
    }
    if (hidden) return
    const n = sprite?.meta.frames.length ?? 0
    const key = sprite ? `${sprite.name}|${n}|${sprite.meta.frameWidth}x${sprite.meta.frameHeight}` : ''
    const strip = $('frame-strip')
    if (key !== this.framesKey) {
      this.framesKey = key
      strip.replaceChildren()
      sprite?.meta.frames.forEach((_, i) => {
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
    const linked = ed.link && sprite ? new Set(ed.link.copies.filter((c) => c.on && c.name === sprite.name).map((c) => c.f)) : null
    for (const el of strip.querySelectorAll<HTMLElement>('.frame')) {
      const i = Number(el.dataset.frame)
      el.classList.toggle('active', i === ed.frame)
      el.classList.toggle('playing', ed.playing && i === shown)
      el.classList.toggle('linked', !!linked?.has(i))
      el.classList.toggle('unlinked', !!linked && !linked.has(i))
    }
    const fpsInput = $<HTMLInputElement>('fps')
    fpsInput.disabled = !sprite || isStillImage(sprite)
    if (document.activeElement !== fpsInput) {
      fpsInput.value = sprite ? String(Math.min(MAX_FPS, Math.max(MIN_FPS, ed.fps))) : ''
      $('fps-value').textContent = sprite ? fpsInput.value : ''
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
    // A tileset or a font is one image: no animation.
    const still = !sprite || isStillImage(sprite)
    $<HTMLButtonElement>('frame-add').disabled = still
    $<HTMLButtonElement>('frame-dup').disabled = still
    $<HTMLButtonElement>('frame-del').disabled = n < 2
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
      if (this.tileAnimation) this.editor.moveAnimationFrame(from, to)
      else {
        this.editor.moveFrameTo(from, to)
        this.refreshThumbs()
      }
    }
    // Capture from the start so a fast drag outside the cell is still followed.
    cell.setPointerCapture(e.pointerId)
    cell.addEventListener('pointermove', move)
    cell.addEventListener('pointerup', end)
    cell.addEventListener('pointercancel', end)
  }

  refreshThumbs() {
    if (this.tileAnimation) {
      // The tiles may have been drawn: their thumbs are made again.
      this.framesKey = ''
      return this.render()
    }
    const panel = $('frames')
    const snap = panel.hidden ? null : this.editor.snapshot()
    if (!snap) return
    const views = $('frame-strip').querySelectorAll<HTMLElement>('.frame-view')
    views.forEach((view, i) => {
      const bmp = snap.frames[i]
      if (bmp) view.replaceChildren(makeThumb(bmp, 56))
    })
  }
}
