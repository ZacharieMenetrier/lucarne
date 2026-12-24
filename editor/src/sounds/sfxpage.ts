// The Sounds page (#sounds), after Music: the game's sound effects, drawn. Laid out as the Music
// page: the game's sounds on the left, the sound in the middle under one bar with the tools and
// what plays it, and on the right the sound open (its tempo, echo and volume), then the samples to
// draw it with.
//
// A sound is drawn on a grid, time from left to right and pitch from bottom to top, each color a
// sample, and each column's volume a bar under it (soundgrid.ts). It fills the page and goes on to
// the right, as a song's. A pixel is heard as it is placed; a setting
// changed plays the sound. Loop, next to Play, plays it over and over, as a game can: it goes on
// as the sound is changed, to hear it change. It is how the editor plays, not part of the sound.
//
// The samples are a palette, all there to be tried: a press plays one and takes it in hand. They
// are the songs' instruments too (music/instruments.ts), and a game adds its own, from a file or
// the microphone. In the bar, the die makes a variation of the sound, and the broom clears it.

import type { Session } from '../session'
import { renderOnChange } from '../model'
import { Autosave, showSaveStatus, type SaveStatus } from '../autosave'
import { fillSlider, h, openDialog, textField, toast } from '../dialog'
import { icon } from '../icons'
import { GroupList } from '../grouplist'
import { createEditorSwitch, createMenu, currentPage, goTo, onPage, openMenuAt, openWhenThere } from '../menu'
import { soundFile, type Instruments, type Recorded } from '../music/instruments'
import { isPlaying } from '../play/play'
import { sheet } from '../sheet'
import { soundBase, type Project } from '../project'
import { SoundEditor, vary, type Setting, type SoundTool } from './sfx'
import { SoundGrid } from './soundgrid'
import { recordSample } from './recorddialog'
import { sampleColor, sampleGroups } from './samples'
import { RATE, type Instrument } from '../../../runtime/sound/sound'
import { audioContext, bufferOf, renewAudio } from '../../../runtime/sound/audio'
import {
  ECHOES,
  LOUDEST,
  MAX_TEMPO,
  MIN_TEMPO,
  ROWS,
  drawnSeconds,
  emptySound,
  lastColumn,
  parseSound,
  renderLoop,
  renderPixel,
  renderSound,
  rowOf,
  volumeAt,
  type Sound,
} from '../../../runtime/sound/sfx'

const PRESET_FILES = import.meta.glob('../../sounds/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/**
 * The presets, by name: what a new sound can start from. Only the editor has them: a game
 * plays only its own sounds, so the list shows exactly what is in its folder.
 */
const PRESETS = new Map(Object.entries(PRESET_FILES).map(([path, text]) => [path.replace(/^.*\//, '').replace(/\.json$/, ''), parseSound(text)] as const))

const TOOLS: { id: SoundTool; label: string; key: string; icon: string }[] = [
  { id: 'pencil', label: 'Pencil', key: 'B', icon: 'pencil' },
  { id: 'eraser', label: 'Eraser', key: 'E', icon: 'eraser' },
]

const words = (s: string) => s[0].toUpperCase() + s.slice(1).replace(/-/g, ' ')

/** The whole sound's volume, in dB under the loudest (the scale volumeGain uses). */
const levelName = (v: number) => (v === LOUDEST ? 'Loudest' : `−${Math.round((40 * (LOUDEST - v)) / LOUDEST)} dB`)

/** A pixel's opacity for its volume: a quiet one is faint, never invisible. */
const opacity = (v: number) => 0.3 + (0.7 * v) / LOUDEST

/** A sound drawn small: only the part of the grid it takes, at least `columns` by `rows` of it, so
 *  that a short sound is seen as well as a long one. */
function thumbnail(s: Sound, columns = 8, rows = 8): string {
  const drawn = s.instruments.flatMap((p) => p.pitch.flatMap((r, c) => (r === null ? [] : [{ x: c, y: ROWS - 1 - r }])))
  const span = (at: number[], least: number) => {
    if (!at.length) return { from: 0, size: least }
    const low = Math.min(...at), size = Math.max(least, Math.max(...at) - low + 1)
    return { from: low - (size - (Math.max(...at) - low + 1)) / 2, size }
  }
  const x = span(drawn.map((p) => p.x), columns), y = span(drawn.map((p) => p.y), rows)
  const pixels = s.instruments.flatMap((p) => p.pitch.map((r, c) =>
    r === null ? '' : `<rect x="${c}" y="${ROWS - 1 - r}" width="1" height="1" fill="${sampleColor(p.instrument)}" opacity="${opacity(volumeAt(s, c))}"/>`))
  return `<svg class="sound-thumb" viewBox="${x.from} ${y.from} ${x.size} ${y.size}" preserveAspectRatio="none" aria-hidden="true">${pixels.join('')}</svg>`
}

export class SoundsPage {
  readonly editor = new SoundEditor()
  /** The game's sounds (sounds/). */
  readonly own = new Map<string, Sound>()
  private readonly root: HTMLElement
  private readonly stage: HTMLElement
  private readonly grid: SoundGrid
  private readonly empty: HTMLElement
  private readonly list: GroupList
  private readonly status: HTMLElement
  private readonly tools: HTMLElement
  /** The sound open, over the samples: its name and length, its settings. */
  private readonly card: HTMLElement
  private readonly cardTitle: HTMLElement
  private readonly length: HTMLElement
  private readonly tempo: HTMLInputElement
  private readonly palette: HTMLElement
  private readonly samples: HTMLElement
  private samplesKey = ''
  private readonly playButton: HTMLButtonElement
  private readonly loopButton: HTMLButtonElement
  private readonly whole: HTMLButtonElement[]
  /** Play loops the sound (the Loop button): how the editor plays, not saved. */
  private looping = false
  /** When the loop playing started its first time round (audio time). */
  private loopStarted = 0
  /** The sliders: each shows its step of the open sound (`at`) and names it. */
  private readonly sliders: { input: HTMLInputElement; at: (s: Sound) => number; name: (i: number) => string }[] = []
  /** Saves the sounds, by name. */
  private readonly autosave: Autosave
  private source: AudioBufferSourceNode | null = null
  private frame = 0
  private lastBlip = 0
  private listKey: string | null = null
  /** Each row's thumbnail, by name: drawn again as its sound changes. */
  private readonly thumbs = new Map<string, HTMLElement>()

  constructor(
    private readonly project: Project,
    private readonly session: Session,
    readonly instruments: Instruments,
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
    this.editor.onPlace = (instrument, row, volume) => this.blip(instrument, row, volume)
    renderOnChange(this.editor, () => this.render())
    // The samples came, or one was added or changed.
    instruments.onChange(() => this.render())

    this.grid = new SoundGrid(this.editor, (row) => this.blip(this.editor.instrument, row, LOUDEST))
    this.empty = h('div', { className: 'music-empty' },
      h('p', {}, 'No sounds yet.'),
      h('button', { type: 'button', className: 'primary', onclick: () => void this.newSound('') }, 'New sound'))
    this.status = h('span', { className: 'save-status', 'data-status': 'saved' }, 'Saved')
    this.playButton = h('button', { type: 'button', className: 'small icon-btn music-play', title: 'Play (Space)', 'aria-label': 'Play', html: icon('play'), onclick: () => {
      this.playOrStop()
      this.playButton.blur()
    } })
    this.loopButton = h('button', { type: 'button', className: 'small icon-btn sound-loop', title: 'Loop: play it over and over (L)', 'aria-label': 'Loop', 'aria-pressed': 'false', html: icon('loop'), onclick: () => {
      this.toggleLoop()
      this.loopButton.blur()
    } })
    const wholeButton = (iconName: string, label: string, title: string, run: () => void) => {
      const button: HTMLButtonElement = h('button', { type: 'button', className: 'small icon-btn', title, 'aria-label': label, html: icon(iconName), onclick: () => {
        run()
        button.blur()
      } })
      return button
    }
    this.whole = [
      wholeButton('dice', 'Variation', 'Another one like it (R)', () => this.vary()),
      wholeButton('sweep', 'Clear', 'Take every pixel away', () => this.editor.clear()),
    ]

    /**
     * A setting, as a slider of its steps. Its value is said as it moves; the sound changes (and
     * plays) when it is let go.
     */
    const slider = <K extends Setting>(label: string, title: string, key: K, last: number, value: (i: number) => Sound[K], at: (s: Sound) => number, name: (i: number) => string) => {
      // A few steps are notches on the track (style.css).
      const few = last < 6
      const input = h('input', {
        type: 'range', min: 0, max: last, step: 1, 'aria-label': label,
        className: few ? 'notched' : undefined,
        style: few ? `--steps: ${last}` : undefined,
        oninput: () => {
          fillSlider(input)
          said.textContent = name(+input.value)
        },
        onchange: () => {
          said.textContent = label
          this.setting(key, value(+input.value))
        },
        // Let go where it was, nothing changed.
        onpointerup: () => (said.textContent = label),
        onblur: () => (said.textContent = label),
      })
      // While it moves, its value is said where its name is: nothing more to read the rest of the time.
      const said = h('span', { className: 'card-prop-name' }, label)
      this.sliders.push({ input, at, name })
      return h('label', { className: 'card-prop sound-prop', title }, said, input)
    }
    this.tempo = h('input', {
      type: 'number',
      min: MIN_TEMPO,
      max: MAX_TEMPO,
      step: 1,
      inputMode: 'numeric',
      'aria-label': 'Tempo, in columns a second',
      onchange: () => this.setTempo(),
      onkeydown: (e: KeyboardEvent) => {
        e.stopPropagation()
        if (e.key === 'Enter') this.tempo.blur()
      },
    })
    const card = sheet({ className: 'world-card song-card' }, null,
      h('div', { className: 'card-section' },
        h('label', { className: 'card-prop', title: 'Tempo: columns a second' },
          h('span', { className: 'card-prop-name' }, 'Tempo'),
          h('span', { className: 'music-tempo' }, this.tempo, h('span', {}, '/ s'))),
        slider('Echo', 'The room around the sound', 'echo', ECHOES.length - 1, (i) => ECHOES[i], (s) => ECHOES.indexOf(s.echo), (i) => words(ECHOES[i])),
        slider('Volume', 'How loud the whole sound is', 'level', LOUDEST, (i) => i, (s) => s.level, levelName)))
    this.card = card.card
    this.cardTitle = card.name
    this.length = card.aside
    this.list = new GroupList(h('aside', { className: 'side-list', 'aria-label': 'Sounds' }), project, {
      title: 'Sounds',
      kind: 'sound',
      example: 'jump',
      empty: 'No sounds yet.',
      base: soundBase,
      names: () => this.own.keys(),
      item: (name) => ({ picture: () => this.thumbOf(name) }),
      open: (name) => {
        this.openSound(name)
        if (lastColumn(this.own.get(name)!) >= 0) this.play()
      },
      // A sound starts from another, chosen by listening: a dialog.
      makeIn: (group) => void this.newSound(group),
      rename: (from, to) => this.rename(from, to),
      duplicate: (from, to) => this.duplicate(from, to),
      remove: (name) => this.remove(name),
      flush: () => this.flush(),
    })

    this.root = h('div', { id: 'sounds-page' },
      h('header', { className: 'page-bar' },
        createMenu(),
        createEditorSwitch(),
        h('span', { className: 'spacer' }),
        this.status,
        ...this.session.barEnd()),
      h('div', { className: 'music-body' },
        this.list.root,
        this.stage = h('main', { className: 'music-stage' }, this.grid.canvas, this.grid.laneName, this.empty),
        h('div', { className: 'song-bar' },
          this.tools = h('nav', { className: 'world-tools', 'aria-label': 'Tools' },
            ...TOOLS.map((t) => h('button', {
              className: 'tool',
              title: `${t.label} (${t.key})`,
              'aria-label': t.label,
              'data-sound-tool': t.id,
              html: icon(t.icon),
              onclick: () => this.editor.setTool(t.id),
            }))),
          h('div', { className: 'music-buttons' }, this.playButton, this.loopButton),
          h('div', { className: 'music-buttons end' }, ...this.whole)),
        h('aside', { className: 'world-side', 'aria-label': 'Sound' },
          this.card,
          this.palette = h('section', { className: 'music-instruments sound-samples' },
            h('div', { className: 'panel-head' },
              h('h2', {}, 'Samples'),
              h('button', { type: 'button', className: 'small icon-btn', title: 'Add a sample', 'aria-label': 'Add a sample', html: icon('add'), onclick: (e: Event) => {
                const button = e.currentTarget as HTMLElement
                openMenuAt(button, [
                  { label: 'Record…', run: () => void this.addSample(recordSample(audioContext())) },
                  { label: 'Import a File…', run: () => void this.addSample(soundFile(audioContext)) },
                ], () => button.focus())
              } })),
            this.samples = h('div', { className: 'world-list sample-list' })))))
    document.body.append(this.root)

    new ResizeObserver(() => this.grid.fit()).observe(this.stage)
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
      void this.instruments.load()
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
    if (name !== this.editor.name) this.grid.home()
    this.editor.open(name, name ? this.soundOf(name) : null)
    try {
      if (name) localStorage.setItem(this.lastKey, name)
    } catch {}
  }

  /** A sound drawn small, as in the list. */
  picture(sound: Sound) {
    return h('span', { className: 'sound-thumb-box', html: thumbnail(sound) })
  }

  /** A sound drawn larger, for the search (⌘P). */
  closeUp(sound: Sound) {
    return h('span', { className: 'sound-thumb-box', html: thumbnail(sound, 16, 10) })
  }

  private async add(name: string, sound: Sound): Promise<boolean> {
    try {
      await this.project.saveSound(name, sound)
    } catch (err) {
      toast(`Could not save: ${(err as Error).message}`)
      return false
    }
    this.own.set(name, sound)
    this.openSound(name)
    return true
  }

  /**
   * A new sound, in a group ("" for none): asks for a name and what the sound starts from: empty, or a copy of a preset. Pressing a
   * preset plays it and selects it, as many times as wanted, and names the sound after it
   * unless a name was typed.
   */
  private async newSound(group: string) {
    let chosen: string | null = null
    let auto = this.list.unique('sound')
    const input = textField({ value: auto })
    const items: HTMLButtonElement[] = []
    const item = (preset: string | null) => {
      const b = h('button', {
        type: 'button',
        className: 'instrument-item' + (preset === chosen ? ' active' : ''),
        onclick: () => {
          chosen = preset
          for (const i of items) i.classList.toggle('active', i === b)
          if (input.value.trim() === auto) input.value = auto = this.list.unique(preset ?? 'sound')
          if (preset) void this.hear(PRESETS.get(preset)!)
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
    ], () => this.list.nameError(input.value.trim()), 'instrument-dialog')
    this.stop()
    if (res !== 'ok') return
    const name = input.value.trim()
    this.project.putIn(soundBase(name), group)
    await this.add(name, chosen ? structuredClone(PRESETS.get(chosen)!) : emptySound())
  }

  /** The samples, once read: a sound is made of them. In the press: Safari lets sound start only there. */
  private async ready(): Promise<(name: string) => Instrument | undefined> {
    audioContext()
    await this.instruments.load()
    return (name) => this.instruments.get(name)
  }

  /** Hear a sound that is not open (a preset, a sound of the store, with the samples it brings). */
  async hear(sound: Sound, own: ReadonlyMap<string, Instrument> = new Map(), ended?: () => void) {
    const from = await this.ready()
    this.listen(renderSound(sound, (n) => own.get(n) ?? from(n)) ?? new Float32Array(1), ended)
  }

  /** Hear rendered samples at RATE. `ended` is called when playback finishes. */
  listen(data: Float32Array, ended?: () => void) {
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

  private async duplicate(from: string, to: string): Promise<boolean> {
    await this.flush()
    const s = this.soundOf(from)
    if (!s) return false
    try {
      await this.project.copyLicense(soundBase(from), soundBase(to))
    } catch (err) {
      toast(`Could not duplicate: ${(err as Error).message}`)
      return false
    }
    return this.add(to, structuredClone(s))
  }

  private async rename(from: string, to: string): Promise<boolean> {
    await this.flush()
    const sound = this.own.get(from)
    if (!sound) return false
    try {
      await this.project.saveSound(to, sound)
      await this.project.copyLicense(soundBase(from), soundBase(to))
      await this.project.deleteSound(from)
    } catch (err) {
      toast(`Could not rename: ${(err as Error).message}`)
      return false
    }
    this.own.delete(from)
    this.own.set(to, sound)
    this.editor.renamed(from, to)
    if (this.editor.name === to) this.openSound(to)
    else this.render()
    return true
  }

  private async remove(name: string): Promise<boolean> {
    this.autosave.drop(name)
    try {
      await this.project.deleteSound(name)
    } catch (err) {
      toast(`Could not delete: ${(err as Error).message}`)
      return false
    }
    this.own.delete(name)
    this.editor.forget(name)
    if (this.editor.name === name) this.openSound(this.names()[0] ?? null)
    else this.render()
    return true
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
    } else if (own) {
      this.editor.reloaded(name, own, sound)
      if (this.editor.name === name && this.loopPlaying) this.play(true)
    } else this.own.set(name, sound)
    loaded.hold()
    this.thumbOf(name)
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

  /** The number typed, or stepped with the arrows; one it cannot be goes back to what it was. */
  private setTempo() {
    const s = this.editor.sound
    if (!s) return
    const v = Math.round(Number(this.tempo.value))
    if (v >= MIN_TEMPO && v <= MAX_TEMPO) this.setting('tempo', v)
    else toast(`Tempo: between ${MIN_TEMPO} and ${MAX_TEMPO} columns a second.`)
    this.tempo.value = String(s.tempo)
  }

  private vary() {
    const s = this.editor.sound
    if (!s) return
    this.editor.replace(vary(s))
    if (!this.loopPlaying) this.play()
  }

  /** A sample recorded or read from a file: named, saved in the game, and taken in hand. */
  private async addSample(from: Promise<Recorded | null>) {
    this.stop()
    const recorded = await from
    if (!recorded) return
    await this.instruments.load()
    const name = await this.instruments.addSample(recorded, (i) => this.sampleHeard(i))
    if (name) this.take(name)
  }

  /** Takes a sample in hand, and plays it as it was recorded. */
  private take(name: string) {
    this.editor.pick(name)
    const i = this.instruments.get(name)
    if (i) this.sampleHeard(i)
  }

  private sampleHeard(i: Instrument) {
    const data = renderPixel(i, rowOf(i.note), LOUDEST - 3, 0.7)
    if (data) this.listen(data)
  }

  private bindKeys() {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement
      if (e.defaultPrevented || currentPage() !== 'sounds' || isPlaying() || target.closest('input, select, textarea, dialog')) return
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
      else if (k === 'e') ed.setTool('eraser')
      else if (k === 'r') this.vary()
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
    // Just opened: the samples are on their way, and it plays once they are there.
    if (!this.instruments.list().length) return void this.ready().then(() => this.editor.sound === s && this.instruments.list().length && this.play(goOn))
    const from = (name: string) => this.instruments.get(name)
    if (this.looping) return this.playLoop(s, goOn)
    const data = renderSound(s, from)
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
    // Past its last pixel too, for as long as it rings: it is still heard.
    const { tempo } = s
    const step = () => {
      this.grid.play(Math.max(0, ctx.currentTime - t0) * tempo)
      this.frame = requestAnimationFrame(step)
    }
    this.frame = requestAnimationFrame(step)
  }

  /**
   * Loops the sound, from its start, or with `goOn` from where the loop playing is: the sound
   * changed under it, and goes on changed. The playhead goes round its columns.
   */
  private playLoop(s: Sound, goOn: boolean) {
    const loop = renderLoop(s, (name) => this.instruments.get(name))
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
    const { tempo } = s, length = lastColumn(s) + 1
    const step = () => {
      this.grid.play((Math.max(0, ctx.currentTime - this.loopStarted) * tempo) % length)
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
    this.grid.play(null)
    this.playButton.innerHTML = icon('play')
    this.playButton.title = 'Play (Space)'
    const s = this.source
    this.source = null
    try {
      s?.stop()
    } catch {}
  }

  /** One pixel, heard as it is placed: its sample at that row, as loud as its column. */
  private blip(instrument: string, row: number, volume: number) {
    const now = performance.now()
    const i = this.instruments.get(instrument)
    if (!i || now - this.lastBlip < 45) return
    this.lastBlip = now
    // Never silent: a volume dragged to the bottom is heard going down there.
    const data = renderPixel(i, row, Math.max(2, volume - 3))
    if (data) this.start(data, 1).start()
  }

  // --- Rendering ------------------------------------------------------------------

  private render() {
    const ed = this.editor
    const s = ed.sound
    for (const el of [this.grid.canvas, this.grid.laneName, this.tools, this.card, this.palette]) el.hidden = !s
    this.empty.hidden = !!s
    for (const b of [this.playButton, this.loopButton, ...this.whole]) b.disabled = !s
    for (const el of this.tools.querySelectorAll<HTMLElement>('[data-sound-tool]')) el.classList.toggle('active', el.dataset.soundTool === ed.tool)
    this.renderList()
    if (!s) return
    this.grid.draw()
    this.renderSamples(s)
    for (const { input, at, name } of this.sliders) {
      const i = at(s)
      input.value = String(i)
      input.setAttribute('aria-valuetext', name(i))
      input.title = name(i)
      fillSlider(input)
    }
    this.cardTitle.textContent = this.cardTitle.title = ed.name ?? ''
    // Not under what is being typed.
    if (document.activeElement !== this.tempo) this.tempo.value = String(s.tempo)
    this.length.textContent = lastColumn(s) >= 0 ? `${drawnSeconds(s).toFixed(2)} s` : ''
  }

  /** The samples, built again only when something they show changes: the one in hand, and those the sound uses. */
  private renderSamples(s: Sound) {
    const list = this.instruments.list(), used = new Set(s.instruments.map((p) => p.instrument)), inHand = this.editor.instrument
    const key = JSON.stringify([list.map((i) => [i.name, i.own]), [...used], inHand])
    if (key === this.samplesKey) return
    this.samplesKey = key
    const missing = list.length ? [...used].filter((n) => !this.instruments.has(n)) : []
    const item = (name: string, gone = false) => h('button', {
      type: 'button',
      className: 'sample-item' + (name === inHand ? ' active' : '') + (used.has(name) ? ' used' : '') + (gone ? ' missing' : ''),
      title: gone ? `${name}: no such sample, it is silent` : name,
      'aria-pressed': String(name === inHand),
      onclick: (e: Event) => {
        this.take(name)
        ;(e.currentTarget as HTMLElement).blur()
      },
    }, h('span', { className: 'instrument-swatch', style: `--c: ${sampleColor(name)}` }), h('span', { className: 'sample-name' }, words(name)))
    const at = this.samples.scrollTop
    const groups = sampleGroups(list)
    this.samples.replaceChildren(
      ...(missing.length ? [h('div', { className: 'sample-grid' }, ...missing.map((n) => item(n, true)))] : []),
      ...groups.flatMap((g) => [
        ...(g.title === 'Sounds' && g === groups[0] ? [] : [h('h3', { className: 'sample-title' }, g.title)]),
        h('div', { className: 'sample-grid' }, ...g.names.map((n) => item(n))),
      ]))
    this.samples.scrollTop = at
  }

  /** The list, built again only when its sounds change; the open sound's thumbnail follows it. */
  private renderList() {
    const { name } = this.editor
    const key = this.names().join()
    if (key !== this.listKey) {
      this.listKey = key
      for (const n of this.thumbs.keys()) if (!this.has(n)) this.thumbs.delete(n)
      this.list.show()
    } else if (name) this.thumbOf(name)
    this.list.mark(name ? [name] : [])
  }

  /** A row's thumbnail, as its sound is now. */
  private thumbOf(name: string): HTMLElement {
    const { editor, own, thumbs } = this
    const sound = name === editor.name && editor.sound ? editor.sound : own.get(name)
    let thumb = thumbs.get(name)
    if (!thumb) thumbs.set(name, (thumb = h('span', { className: 'sound-thumb-box' })))
    thumb.innerHTML = thumbnail(sound ?? emptySound())
    return thumb
  }
}
