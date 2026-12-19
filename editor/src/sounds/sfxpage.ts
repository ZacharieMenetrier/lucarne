// The Sounds page (#sounds), after Music: the game's sound effects, drawn. Like the other
// pages, the tools on the left, the sound in the middle with Play under it, and on the right
// the sound's settings and the list of sounds.
//
// A sound is drawn on a grid of 24 columns (time) by 24 rows (pitch, a lighter row at every
// C): one pixel per column at most. The volume tool sets how loud each column is, as bars. A
// pixel is heard as it is placed; a setting changed plays the sound. Loop, next to Play, plays
// it over and over, as a game can: it goes on as the sound is changed, to hear it change. It is
// how the editor plays, not part of the sound. Each texture has its own
// color, so a sound's look tells its texture: its pixels and thumbnails take it, never the
// settings' controls, which are the rest of the editor's (the sunken tabs, the switch).
//
// The settings, top down: what the sound is made of (Texture, then Grit and Glide, which
// change its grain and line), then how it unfolds (Speed, Echo, Ring, Volume), each a slider
// of its few steps. Random and Clear act on the whole drawing, so they are icons in the
// panel's head, as the palette's Edit.

import type { Session } from '../session'
import { renderOnChange } from '../model'
import { Autosave, showSaveStatus, type SaveStatus } from '../autosave'
import { askName, confirmDialog, fillSlider, h, openDialog, textField, toast } from '../dialog'
import { icon } from '../icons'
import { dockNew } from '../listnew'
import { createActionsMenu, createEditorSwitch, createMenu, currentPage, goTo, onPage, openWhenThere } from '../menu'
import { isPlaying } from '../play/play'
import { soundBase, type Project } from '../project'
import { submitToStore } from '../store/submit'
import { SoundEditor, randomSound, type Setting, type SoundTool } from './sfx'
import { nameError, uniqueName } from '../../../server/names.mjs'
import { RATE } from '../../../runtime/sound/sound'
import { audioContext, bufferOf, renewAudio } from '../../../runtime/sound/audio'
import {
  COLUMNS,
  ECHOES,
  GRITS,
  LOUDEST,
  RINGS,
  ROWS,
  SPEEDS,
  SPEED_SECONDS,
  TEXTURES,
  drawnSeconds,
  emptySound,
  lastColumn,
  parseSound,
  renderDry,
  renderLoop,
  renderSound,
  volumeGain,
  type Sound,
  type Texture,
} from '../../../runtime/sound/sfx'

const PRESET_FILES = import.meta.glob('../../sounds/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/**
 * The presets, by name: what a new sound can start from. Only the editor has them: a game
 * plays only its own sounds, so the list shows exactly what is in its folder.
 */
const PRESETS = new Map(Object.entries(PRESET_FILES).map(([path, text]) => [path.replace(/^.*\//, '').replace(/\.json$/, ''), parseSound(text)] as const))

const TOOLS: { id: SoundTool; label: string; key: string; icon: string }[] = [
  { id: 'pencil', label: 'Pencil', key: 'B', icon: 'pencil' },
  { id: 'volume', label: 'Volume', key: 'V', icon: 'volume' },
  { id: 'eraser', label: 'Eraser', key: 'E', icon: 'eraser' },
]

/** Each texture's color: the grid's pixels and the thumbnails take it. */
const COLORS: Record<Texture, string> = {
  soft: '#6fe3b2',
  pluck: '#ff9f5a',
  glass: '#6cc6ff',
  retro: '#ffd23f',
  noise: '#ff7aa8',
  wood: '#c98a52',
  water: '#22c3d6',
  metal: '#a9b6c8',
  click: '#c4a6ff',
  buzz: '#d6f53c',
  voice: '#ff5c5c',
  twang: '#e2c46b',
  slime: '#8be04a',
  bird: '#ff8de0',
  sparkle: '#b77dff',
  stream: '#4a7dff',
  creak: '#8c6b52',
  wind: '#e4eef5',
  fire: '#ff6a1f',
  rustle: '#a8a05a',
}

const words = (s: string) => s[0].toUpperCase() + s.slice(1).replace(/-/g, ' ')

/** The whole sound's volume, in dB under the loudest (the scale volumeGain uses). */
const levelName = (v: number) => (v === LOUDEST ? 'Loudest' : `−${Math.round((40 * (LOUDEST - v)) / LOUDEST)} dB`)

/** A pixel's opacity for its volume: a quiet one is faint, never invisible. */
const opacity = (v: number) => 0.3 + (0.7 * v) / LOUDEST

/** A sound drawn small, for the list. */
function thumbnail(s: Sound): string {
  let r = ''
  for (let c = 0; c < COLUMNS; c++) {
    const p = s.pitch[c]
    if (p !== null) r += `<rect x="${c}" y="${ROWS - 1 - p}" width="1" height="1" fill="${COLORS[s.texture]}" opacity="${opacity(s.volume[c])}"/>`
  }
  return `<svg class="sound-thumb" viewBox="0 0 ${COLUMNS} ${ROWS}" aria-hidden="true">${r}</svg>`
}

export class SoundsPage {
  readonly editor = new SoundEditor()
  /** The game's sounds (sounds/). */
  private readonly own = new Map<string, Sound>()
  private readonly root: HTMLElement
  private readonly grid: HTMLElement
  private readonly cells: HTMLElement[] = []
  private readonly playhead: HTMLElement
  private readonly empty: HTMLElement
  private readonly settings: HTMLElement
  private readonly list: HTMLElement
  private readonly status: HTMLElement
  private readonly length: HTMLElement
  private readonly playButton: HTMLButtonElement
  private readonly loopButton: HTMLButtonElement
  /** Play loops the sound (the Loop button): how the editor plays, not saved. */
  private looping = false
  /** When the loop playing started its first time round (audio time). */
  private loopStarted = 0
  /** The sliders: each shows its step of the open sound (`at`) and names it. */
  private readonly sliders: { input: HTMLInputElement; value: HTMLElement; at: (s: Sound) => number; name: (i: number) => string }[] = []
  private readonly segments = new Map<'texture' | 'grit', HTMLButtonElement[]>()
  private readonly glide: HTMLInputElement
  /** Saves the sounds, by name. */
  private readonly autosave: Autosave
  private source: AudioBufferSourceNode | null = null
  private frame = 0
  private lastBlip = 0
  private listKey = ''
  /** Each row's thumbnail, by name: the open sound's is drawn again as it changes. */
  private readonly thumbs = new Map<string, HTMLElement>()

  constructor(
    private readonly project: Project,
    private readonly session: Session,
  ) {
    this.autosave = new Autosave({
      save: (name) => {
        const sound = this.own.get(name)
        return sound ? () => this.project.saveSound(name, sound) : null
      },
      reload: (name, refused) => this.reloadSound(name, refused),
      status: (s) => this.setStatus(s),
    })
    this.editor.onEdit = (name) => {
      this.autosave.edited(name)
      // A loop playing goes on with the sound as it is now.
      if (this.loopPlaying) this.play(true)
    }
    project.onChange((path) => {
      const file = project.kindOf(path)
      if (file?.kind === 'sound') this.autosave.changed(file.name)
    })
    this.editor.onPlace = (row, volume) => this.blip(row, volume)
    renderOnChange(this.editor, () => this.render())

    this.grid = h('div', { className: 'sound-grid', role: 'img', 'aria-label': 'The sound: time from left to right, pitch from bottom to top' })
    for (let i = 0; i < COLUMNS * ROWS; i++) {
      const cell = h('i', {})
      // A lighter row at every C (5 rows an octave).
      if ((ROWS - 1 - Math.floor(i / COLUMNS)) % 5 === 0) cell.className = 'octave'
      this.cells.push(cell)
      this.grid.append(cell)
    }
    this.playhead = h('div', { className: 'sound-playhead', hidden: true })
    this.grid.append(this.playhead)
    this.empty = h('div', { className: 'music-empty' }, h('p', {}, 'No sound open.'))
    this.status = h('span', { className: 'save-status', 'data-status': 'saved' }, 'Saved')
    this.length = h('span', { className: 'music-length' })
    this.playButton = h('button', { type: 'button', className: 'small icon-btn music-play', title: 'Play (Space)', 'aria-label': 'Play', html: icon('play'), onclick: () => {
      this.playOrStop()
      this.playButton.blur()
    } })
    this.loopButton = h('button', { type: 'button', className: 'small icon-btn sound-loop', title: 'Loop: play it over and over (L)', 'aria-label': 'Loop', 'aria-pressed': 'false', html: icon('loop'), onclick: () => {
      this.toggleLoop()
      this.loopButton.blur()
    } })

    const segment = (key: 'texture' | 'grit', values: readonly string[], columns: number) => {
      const buttons = values.map((v) => h('button', { type: 'button', 'data-value': v, onclick: () => this.setting(key, v as never) }, words(v)))
      this.segments.set(key, buttons)
      return h('div', { className: 'sound-segment', role: 'group', 'aria-label': words(key), style: `grid-template-columns: repeat(${columns}, minmax(0, 1fr))` }, ...buttons)
    }
    const field = (label: string, control: HTMLElement) => h('div', { className: 'sound-field' }, h('span', { className: 'sound-key' }, label), control)
    /**
     * A setting of a few steps, as a slider. Its value is named over it as it moves; the sound
     * changes (and plays) when it is let go.
     */
    const slider = <K extends Setting>(label: string, key: K, values: readonly Sound[K][], name: (i: number) => string) => {
      const value = h('span', { className: 'sound-value' })
      // A few steps are notches on the track (style.css).
      const few = values.length <= 6
      const input = h('input', {
        type: 'range', min: 0, max: values.length - 1, step: 1, 'aria-label': label,
        className: few ? 'notched' : undefined,
        style: few ? `--steps: ${values.length - 1}` : undefined,
        oninput: () => {
          value.textContent = name(+input.value)
          fillSlider(input)
        },
        onchange: () => this.setting(key, values[+input.value]),
      })
      this.sliders.push({ input, value, name, at: (s) => values.indexOf(s[key]) })
      return h('label', { className: 'sound-field' }, h('span', { className: 'sound-key' }, label, value), input)
    }
    const levels = Array.from({ length: LOUDEST + 1 }, (_, i) => i)
    this.glide = h('input', { type: 'checkbox', className: 'switch', onchange: () => this.setting('glide', this.glide.checked) })
    const headButton = (iconName: string, label: string, title: string, run: () => void) =>
      h('button', { type: 'button', className: 'small icon-btn', title, 'aria-label': label, html: icon(iconName), onclick: run })
    this.settings = h('section', { className: 'sound-settings' },
      h('div', { className: 'panel-head' },
        h('h2', {}, 'Sound'),
        h('div', { className: 'panel-actions' },
          headButton('dice', 'Random', 'Random: make one up', () => this.random()),
          headButton('sweep', 'Clear', 'Clear: take every pixel away', () => this.editor.clear()))),
      field('Texture', segment('texture', TEXTURES, 4)),
      field('Grit', segment('grit', GRITS, 3)),
      h('label', { className: 'sound-check', title: 'Pitch slides between neighbouring pixels' }, h('span', { className: 'sound-key' }, 'Glide'), this.glide),
      h('div', { className: 'sound-sliders' },
        slider('Speed', 'speed', SPEEDS, (i) => words(SPEEDS[i])),
        slider('Echo', 'echo', ECHOES, (i) => words(ECHOES[i])),
        slider('Ring', 'ring', RINGS, (i) => words(RINGS[i])),
        slider('Volume', 'level', levels, levelName)))
    this.list = h('div', { className: 'world-list' })

    const newSound = h('button', { type: 'button', className: 'list-new', html: `${icon('add')}<span>New sound</span>`, onclick: () => void this.newSound() })
    this.root = h('div', { id: 'sounds-page' },
      h('header', { className: 'page-bar' },
        createMenu(),
        createEditorSwitch(),
        h('span', { className: 'spacer' }),
        this.status,
        ...this.session.barEnd()),
      h('div', { className: 'music-body' },
        h('nav', { className: 'world-tools', 'aria-label': 'Tools' },
          ...TOOLS.map((t) => h('button', {
            className: 'tool',
            title: `${t.label} (${t.key})`,
            'aria-label': t.label,
            'data-sound-tool': t.id,
            html: icon(t.icon),
            onclick: () => this.editor.setTool(t.id),
          }))),
        h('main', { className: 'music-stage sound-stage' }, this.grid, this.empty),
        h('div', { className: 'music-transport' },
          h('div', { className: 'bar-side' }),
          h('div', { className: 'music-buttons' }, this.playButton, this.loopButton),
          h('div', { className: 'bar-side end' }, this.length)),
        h('aside', { className: 'world-side' },
          this.settings,
          h('section', { className: 'music-songs' },
            h('div', { className: 'panel-head' }, h('h2', {}, 'Sounds')),
            this.list,
            newSound))))
    document.body.append(this.root)
    dockNew(newSound, () => this.list)

    this.bindPointer()
    this.bindKeys()
    session.onSave(async () => {
      this.stop()
      await this.flush()
    })
  }

  /** Reads the game's sounds, then follows the page. */
  async load() {
    for (const [name, sound] of await this.project.loadSounds()) {
      if (sound.value instanceof Error) toast(sound.value.message)
      else {
        this.own.set(name, sound.value)
        sound.hold()
      }
    }
    this.autosave.start()
    onPage((page) => {
      if (page !== 'sounds') {
        this.stop()
        return void this.flush()
      }
      if (!this.editor.sound) this.openSound(this.lastSound ?? this.names()[0] ?? null)
    })
  }

  // --- Sounds -----------------------------------------------------------------

  /** Opens a sound on this page, as the Community page's Show does with what it added. */
  showSound(name: string) {
    goTo('sounds')
    openWhenThere(() => this.has(name), () => this.openSound(name))
  }

  private names() {
    return [...this.own.keys()].sort()
  }

  private has(name: string) {
    return this.own.has(name)
  }

  private soundOf(name: string): Sound | null {
    return this.own.get(name) ?? null
  }

  private get lastKey() {
    return `lucarne:last-sound:${this.project.name}`
  }

  private get lastSound(): string | null {
    try {
      const name = localStorage.getItem(this.lastKey)
      return name && this.has(name) ? name : null
    } catch {
      return null
    }
  }

  private openSound(name: string | null) {
    this.stop()
    this.editor.open(name, name ? this.soundOf(name) : null)
    try {
      if (name) localStorage.setItem(this.lastKey, name)
    } catch {}
  }

  private unique(base: string) {
    return uniqueName(base, (n) => this.has(n))
  }

  private nameError(name: string, current?: string) {
    return nameError(name, 'sound', 'jump', (n) => this.own.has(n), current)
  }


  /** A sound drawn small, as in the list. */
  picture(sound: Sound) {
    return h('span', { className: 'sound-thumb-box', html: thumbnail(sound) })
  }

  private async add(name: string, sound: Sound) {
    try {
      await this.project.saveSound(name, sound)
    } catch (err) {
      return toast(`Could not save: ${(err as Error).message}`)
    }
    this.own.set(name, sound)
    this.openSound(name)
  }

  /**
   * Asks for a name and what the sound starts from: empty, or a copy of a preset. Pressing a
   * preset plays it and selects it, as many times as wanted, and names the sound after it
   * unless a name was typed.
   */
  private async newSound() {
    let chosen: string | null = null
    let auto = this.unique('sound')
    const input = textField({ value: auto })
    const items: HTMLButtonElement[] = []
    const item = (preset: string | null) => {
      const b = h('button', {
        type: 'button',
        className: 'instrument-item' + (preset === chosen ? ' active' : ''),
        onclick: () => {
          chosen = preset
          for (const i of items) i.classList.toggle('active', i === b)
          if (input.value.trim() === auto) input.value = auto = this.unique(preset ?? 'sound')
          if (preset) this.listen(PRESETS.get(preset)!)
          else this.stop()
        },
      },
      h('span', { className: 'sound-thumb-box', html: thumbnail(preset ? PRESETS.get(preset)! : emptySound()) }),
      preset ?? 'Empty')
      items.push(b)
      return b
    }
    const body = h('div', { className: 'fields' },
      h('label', {}, 'Name', input),
      h('div', { className: 'instrument-list' },
        h('h3', {}, 'Start from'),
        h('div', { className: 'instrument-grid' }, item(null), ...[...PRESETS.keys()].sort().map(item))))
    const res = await openDialog('New sound', body, [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Create', value: 'ok', kind: 'primary' },
    ], () => this.nameError(input.value.trim()), 'instrument-dialog')
    this.stop()
    if (res !== 'ok') return
    await this.add(input.value.trim(), chosen ? structuredClone(PRESETS.get(chosen)!) : emptySound())
  }

  /** Hear a preset or rendered samples at RATE. `ended` is called when playback finishes. */
  listen(sound: Sound | Float32Array, ended?: () => void) {
    const data = sound instanceof Float32Array ? sound : renderSound(sound)
    if (!data) return ended?.()
    this.stop()
    const source = this.start(data, 1)
    this.source = source
    source.onended = () => {
      if (this.source !== source) return
      this.stop()
      ended?.()
    }
    source.start()
  }

  /** Stops what `listen` plays. */
  silence() {
    this.stop()
  }

  private async duplicate(from: string) {
    await this.flush()
    const s = this.soundOf(from)
    if (!s) return
    const to = this.unique(`${from}-copy`)
    try {
      await this.project.copyLicense(soundBase(from), soundBase(to))
    } catch (err) {
      return toast(`Could not duplicate: ${(err as Error).message}`)
    }
    await this.add(to, structuredClone(s))
  }

  private async rename(from: string) {
    const to = await askName('Rename sound', from, 'Rename', (n) => this.nameError(n, from))
    if (!to || to === from) return
    await this.flush()
    const sound = this.own.get(from)!
    try {
      await this.project.saveSound(to, sound)
      await this.project.copyLicense(soundBase(from), soundBase(to))
      await this.project.deleteSound(from)
    } catch (err) {
      return toast(`Could not rename: ${(err as Error).message}`)
    }
    this.own.delete(from)
    this.own.set(to, sound)
    this.editor.renamed(from, to)
    if (this.editor.name === to) this.openSound(to)
    else this.render()
  }

  private async remove(name: string) {
    if (!(await confirmDialog('Delete sound', `“${name}” (sounds/${name}.json) will be deleted from the game folder. Git keeps the history of versions already committed.`, 'Delete', true))) return
    this.autosave.drop(name)
    try {
      await this.project.deleteSound(name)
    } catch (err) {
      return toast(`Could not delete: ${(err as Error).message}`)
    }
    this.own.delete(name)
    this.editor.forget(name)
    if (this.editor.name === name) this.openSound(this.names()[0] ?? null)
    else this.render()
  }

  // --- Saving -----------------------------------------------------------------

  /** Saves the sounds changed, right away. */
  flush() {
    return this.autosave.flush()
  }

  /** Reads a sound again (see `Saving.reload`): it may have come, gone, or changed. */
  private async reloadSound(name: string, refused: boolean) {
    const loaded = await this.project.loadSound(name)
    if (this.editor.busy || (!refused && this.autosave.waiting(name))) return false
    if (loaded.same) return true
    const sound = loaded.value
    const own = this.own.get(name)
    // A file that cannot be read keeps the editor's version, which its next save writes.
    if (sound instanceof Error) toast(`${sound.message} The editor keeps its version.`)
    else if (sound === null) {
      if (own) {
        this.own.delete(name)
        this.editor.forget(name)
        if (this.editor.name === name) this.openSound(this.names()[0] ?? null)
      }
    } else if (own) this.editor.reloaded(name, own, sound)
    else this.own.set(name, sound)
    loaded.hold()
    if (refused && !(sound instanceof Error)) toast(`The sound “${name}” changed on disk while you edited it: it is as on disk now. Undo (⌘Z) to bring your change back.`)
    this.render()
    return true
  }

  private setStatus(s: SaveStatus) {
    showSaveStatus(this.status, s)
  }

  // --- Editing ------------------------------------------------------------------

  /** A setting changed: the sound plays, to hear it. */
  private setting<K extends Setting>(key: K, value: Sound[K]) {
    if (!this.editor.sound) return
    this.editor.set(key, value)
    // A loop playing has already gone on with it (onEdit).
    if (!this.loopPlaying) this.play()
  }

  private random() {
    if (!this.editor.sound) return
    this.editor.replace(randomSound())
    if (!this.loopPlaying) this.play()
  }

  private cellAt(e: PointerEvent): [number, number] {
    const b = this.grid.getBoundingClientRect()
    const col = Math.max(0, Math.min(COLUMNS - 1, Math.floor(((e.clientX - b.left) / b.width) * COLUMNS)))
    const row = ROWS - 1 - Math.max(0, Math.min(ROWS - 1, Math.floor(((e.clientY - b.top) / b.height) * ROWS)))
    return [col, row]
  }

  private bindPointer() {
    const g = this.grid
    g.addEventListener('contextmenu', (e) => e.preventDefault())
    g.addEventListener('pointerdown', (e) => {
      if (!this.editor.sound || (e.button !== 0 && e.button !== 2)) return
      e.preventDefault()
      audioContext()
      g.setPointerCapture(e.pointerId)
      const [c, r] = this.cellAt(e)
      this.editor.down(c, r, e.button === 2)
    })
    g.addEventListener('pointermove', (e) => {
      if (!g.hasPointerCapture(e.pointerId)) return
      const [c, r] = this.cellAt(e)
      this.editor.move(c, r)
    })
    for (const type of ['pointerup', 'pointercancel'] as const) g.addEventListener(type, () => this.editor.up())
  }

  private bindKeys() {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement
      if (currentPage() !== 'sounds' || isPlaying() || target.closest('input, select, textarea, dialog')) return
      const ed = this.editor
      const k = e.key.toLowerCase()
      if (e.metaKey || e.ctrlKey) {
        if (k === 'z') e.shiftKey ? ed.redo() : ed.undo()
        else if (k === 'y') ed.redo()
        else if (k === 's') void this.flush()
        else return
      } else if (e.altKey) return
      else if (e.key === ' ' || e.key === 'Enter') this.playOrStop()
      else if (k === 'l') this.toggleLoop()
      else if (k === 'b') ed.setTool('pencil')
      else if (k === 'v') ed.setTool('volume')
      else if (k === 'e') ed.setTool('eraser')
      else if (e.key === 'Escape') {
        if (this.source) this.stop()
        else goTo('editor')
      } else return
      e.preventDefault()
    })
  }

  // --- Playing ------------------------------------------------------------------

  /** A loop is playing. */
  private get loopPlaying() {
    return this.looping && this.source !== null
  }

  /** Play, or Stop while a loop plays (it would not end). */
  private playOrStop() {
    if (this.loopPlaying) this.stop()
    else this.play()
  }

  private toggleLoop() {
    this.looping = !this.looping
    this.loopButton.setAttribute('aria-pressed', String(this.looping))
    if (this.source) this.looping ? this.play() : this.stop()
  }

  /** Plays the whole sound, with the playhead going over its columns, or loops it. Made at once,
   *  in the click: nothing to wait for, so nothing can come in between. */
  private play(goOn = false) {
    const s = this.editor.sound
    if (!s) return
    if (this.looping) return this.playLoop(s, goOn)
    const data = renderSound(s)
    if (!data) return toast('Draw at least one pixel first.')
    this.stop()
    // A new audio context: if Safari's sound died since the last one, it plays again (audio.ts).
    renewAudio()
    const ctx = audioContext()
    const source = this.start(data, 1)
    this.source = source
    const t0 = ctx.currentTime
    source.start()
    source.onended = () => {
      if (this.source === source) this.stop()
    }
    const d = SPEED_SECONDS[s.speed], last = lastColumn(s) + 1
    const step = () => {
      const col = Math.floor((ctx.currentTime - t0) / d)
      if (col >= last) return void (this.playhead.hidden = true)
      if (col >= 0) {
        this.playhead.hidden = false
        this.playhead.style.left = `${(col * 100) / COLUMNS}%`
      }
      this.frame = requestAnimationFrame(step)
    }
    this.frame = requestAnimationFrame(step)
  }

  /**
   * Loops the sound, from its start, or with `goOn` from where the loop playing is: the sound
   * changed under it, and goes on changed. The playhead goes round its columns.
   */
  private playLoop(s: Sound, goOn: boolean) {
    const loop = renderLoop(s)
    if (!loop) {
      this.stop()
      return void toast('Draw at least one pixel first.')
    }
    const elapsed = goOn && this.source ? audioContext().currentTime - this.loopStarted : 0
    this.stop()
    if (!goOn) renewAudio()
    const ctx = audioContext()
    const first = loop.start / RATE, round = (loop.data.length - loop.start) / RATE
    const source = this.start(loop.data, 1)
    source.loop = true
    source.loopStart = first
    source.loopEnd = loop.data.length / RATE
    const offset = elapsed < first ? elapsed : first + ((elapsed - first) % round)
    this.source = source
    this.loopStarted = ctx.currentTime - offset
    source.start(0, offset)
    this.playButton.innerHTML = icon('stop')
    this.playButton.title = 'Stop (Space)'
    const d = SPEED_SECONDS[s.speed], length = lastColumn(s) + 1
    const step = () => {
      const col = Math.floor((ctx.currentTime - this.loopStarted) / d) % length
      this.playhead.hidden = false
      this.playhead.style.left = `${(col * 100) / COLUMNS}%`
      this.frame = requestAnimationFrame(step)
    }
    this.frame = requestAnimationFrame(step)
  }

  /** A sound at RATE, ready to start. */
  private start(data: Float32Array, gain: number) {
    const ctx = audioContext()
    const source = ctx.createBufferSource()
    source.buffer = bufferOf(data, RATE)
    const g = ctx.createGain()
    g.gain.value = gain
    source.connect(g).connect(ctx.destination)
    return source
  }

  private stop() {
    cancelAnimationFrame(this.frame)
    this.playhead.hidden = true
    this.playButton.innerHTML = icon('play')
    this.playButton.title = 'Play (Space)'
    const s = this.source
    this.source = null
    try {
      s?.stop()
    } catch {}
  }

  /** One pixel, heard as it is placed: the sound's texture, at that pixel's volume. */
  private blip(row: number, volume: number) {
    const now = performance.now()
    if (now - this.lastBlip < 45) return
    this.lastBlip = now
    const s = this.editor.sound!
    const one = emptySound()
    Object.assign(one, { texture: s.texture, grit: s.grit, ring: s.ring, level: s.level, speed: 'slow' })
    one.pitch[0] = row
    const data = renderDry(one)
    if (data) this.start(data, 0.75 * volumeGain(volume) + 0.03).start()
  }

  // --- Rendering ------------------------------------------------------------------

  private render() {
    const ed = this.editor
    const s = ed.sound
    this.grid.hidden = !s
    this.settings.hidden = !s
    this.empty.hidden = !!s
    this.playButton.disabled = !s
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-sound-tool]')) el.classList.toggle('active', el.dataset.soundTool === ed.tool)
    this.renderList()
    if (!s) return void (this.length.textContent = '')
    this.root.style.setProperty('--tc', COLORS[s.texture])
    const last = lastColumn(s)
    const volume = ed.tool === 'volume'
    this.grid.classList.toggle('volume', volume)
    for (let i = 0; i < this.cells.length; i++) {
      const c = i % COLUMNS, r = ROWS - 1 - Math.floor(i / COLUMNS), el = this.cells[i]
      const on = s.pitch[c] === r
      const bar = volume && !on && r <= s.volume[c]
      el.classList.toggle('on', on)
      el.classList.toggle('bar', bar)
      el.classList.toggle('empty-bar', bar && s.pitch[c] === null)
      el.classList.toggle('after', !on && !bar && c > last)
      el.style.opacity = on && !volume ? String(opacity(s.volume[c])) : ''
    }
    for (const [key, buttons] of this.segments) for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.value === s[key]))
    this.glide.checked = s.glide
    for (const { input, value, at, name } of this.sliders) {
      const i = at(s)
      input.value = String(i)
      value.textContent = name(i)
      fillSlider(input)
    }
    const n = last + 1
    this.length.textContent = n ? `${n} column${n > 1 ? 's' : ''} · ${Math.round(drawnSeconds(s) * 1000)} ms` : 'Empty'
  }

  /** The list, built again only when its sounds change; the open sound's thumbnail follows it. */
  private renderList() {
    const ed = this.editor
    const key = JSON.stringify([ed.name, this.names()])
    if (key === this.listKey) {
      const thumb = ed.name && ed.sound ? this.thumbs.get(ed.name) : null
      if (thumb) thumb.innerHTML = thumbnail(ed.sound!)
      return
    }
    this.listKey = key
    this.list.replaceChildren()
    this.thumbs.clear()
    if (!this.own.size) this.list.append(h('p', { className: 'muted' }, 'Add a sound: + next to Sounds.'))
    for (const name of this.names()) {
      const s = name === ed.name && ed.sound ? ed.sound : this.own.get(name)!
      const menu = createActionsMenu(`Options for ${name}`, [
        { label: 'Rename', run: () => void this.rename(name) },
        { label: 'Duplicate', run: () => void this.duplicate(name) },
        { label: 'Submit to Community…', run: () => submitToStore(soundBase(name)) },
        { label: 'Delete', run: () => void this.remove(name), danger: true },
      ])
      this.list.append(
        h('div', { className: 'sprite-row' },
          h('button', {
            className: 'sprite-item' + (name === ed.name ? ' active' : ''),
            title: `${name} (sounds/${name}.json)`,
            onclick: () => {
              this.openSound(name)
              this.play()
            },
          },
          this.thumbs.set(name, h('span', { className: 'sound-thumb-box', html: thumbnail(s) })).get(name),
          h('span', { className: 'sprite-label' }, name)),
          menu.el))
    }
  }
}
