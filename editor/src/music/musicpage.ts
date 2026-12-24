// The Music page (#music), after World: the game's songs. Like the Pixels page, what the game
// has (the songs) on the left, the song in the middle, under one bar with the tools and what plays
// it, and on the right the song open: its tempo and its time, then its instruments, which are its
// own (sprites share a palette, songs share nothing).
//
// The song is one grid: time from left to right, in sixteenths (a line at every bar), the
// notes from bottom to top, a row each (a line at every octave, named at its left). Every instrument of
// the song is on it: the one selected filled with its color, the others behind it faint and
// outlined in theirs, so that the one edited is the only solid color in the grid (they are not
// edited there: an instrument is picked in the list; hovering it in the list outlines its notes
// in its color, over the others). A drum has no pitch: it is a row of its own, under the notes,
// its color at its left. The ruler on top shows the bars, and where playing starts
// (a click); dragging across it selects bars, every instrument at once (music.ts), and dragging
// them moves them.
// Over the grid, Play, Stop and Sing: Play plays from the flag, the song or the
// bars selected in a loop, and stops (the flag stays where it was); Stop goes back to the
// beginning, nothing selected, to hear the song from its start. A note plays as it is placed.

import type { Session } from '../session'
import { renderOnChange } from '../model'
import { Autosave, showSaveStatus, type SaveStatus } from '../autosave'
import { confirmDialog, h, openDialog, toast } from '../dialog'
import { icon } from '../icons'
import { GroupList } from '../grouplist'
import { Instruments, type InstrumentEntry } from './instruments'
import { MusicEditor, type MusicTool } from './music'
import { MusicPlayer } from './musicplayer'
import { SongGrid, instrumentColor } from './songgrid'
import { createActionsMenu, createEditorSwitch, createMenu, currentPage, goTo, onPage, openWhenThere } from '../menu'
import { isPlaying } from '../play/play'
import { sheet } from '../sheet'
import { singTake } from './singdialog'
import { songBase, type Project } from '../project'
import {
  MAX_TEMPO,
  MIN_TEMPO,
  DEFAULT_TIME,
  TIMES,
  noteEnd,
  songSteps,
  stepSeconds,
  type Instrument,
  type Time,
  type Note,
  type Song,
} from '../../../runtime/sound/sound'

const TOOLS: { id: MusicTool; label: string; key: string; icon: string }[] = [
  { id: 'pencil', label: 'Pencil', key: 'B', icon: 'pencil' },
  { id: 'eraser', label: 'Eraser', key: 'E', icon: 'eraser' },
  { id: 'select', label: 'Select', key: 'M', icon: 'select' },
]

export class MusicPage {
  readonly editor = new MusicEditor()
  readonly instruments: Instruments
  readonly player = new MusicPlayer()
  private readonly grid: SongGrid
  private readonly root: HTMLElement
  private readonly stage: HTMLElement
  private readonly empty: HTMLElement
  private readonly status: HTMLElement
  private readonly instrumentList: HTMLElement
  private readonly instrumentsPanel: HTMLElement
  private readonly tools: HTMLElement
  /** The song open, over its instruments: its name and length, its tempo and time. */
  private readonly card: HTMLElement
  private readonly cardTitle: HTMLElement
  private readonly length: HTMLElement
  private readonly songList: GroupList
  private readonly tempo: HTMLInputElement
  private readonly time: HTMLElement
  private readonly playButton: HTMLButtonElement
  private readonly recordButton: HTMLButtonElement
  private readonly stopButton: HTMLButtonElement
  /** What can be done with the selection, floating over the grid, as on the Pixels page. */
  private readonly selbar: HTMLElement
  private singing = false
  /** The game's songs (songs/). */
  readonly songs = new Map<string, Song>()
  /** Saves the songs, by name. */
  private readonly autosave: Autosave
  private renderTimer = 0
  private frame = 0
  private listKey = ''
  private songsKey: string | null = null

  constructor(
    private readonly project: Project,
    private readonly session: Session,
  ) {
    this.instruments = new Instruments(project)
    this.instruments.onChange(() => {
      this.editor.emit()
      this.refreshSound()
    })
    this.editor.isDrum = (name) => this.instruments.isDrum(name)
    this.autosave = new Autosave({
      save: (name) => {
        const song = this.songs.get(name)
        return song ? () => this.project.saveSong(name, song) : null
      },
      reload: (name, refused) => this.reloadSong(name, refused),
      status: (s) => this.setStatus(s),
    })
    this.editor.onEdit = (name) => {
      this.autosave.edited(name)
      this.refreshSound()
    }
    let instrumentsTimer = 0
    project.onChange((path) => {
      const file = project.kindOf(path)
      if (file?.kind === 'song') this.autosave.changed(file.name)
      // The recordings are read once the page has shown (see `load`): then again, in one go.
      else if (file?.kind === 'instrument' && this.instruments.wanted) {
        clearTimeout(instrumentsTimer)
        instrumentsTimer = window.setTimeout(() => void this.instruments.loadOwn(), 100)
      }
    })
    renderOnChange(this.editor, () => this.render())

    this.grid = new SongGrid(this)
    this.status = h('span', { className: 'save-status', 'data-status': 'saved' }, 'Saved')
    this.instrumentList = h('div', { className: 'world-list' })
    this.songList = new GroupList(h('aside', { className: 'side-list song-list', 'aria-label': 'Songs' }), project, {
      title: 'Songs',
      kind: 'song',
      example: 'town',
      empty: 'A song is notes played by instruments, in a loop.',
      base: songBase,
      names: () => this.songs.keys(),
      open: (name) => this.openSong(name),
      make: (name) => this.newSong(name),
      rename: (from, to) => this.renameSong(from, to),
      duplicate: (from, to) => this.duplicateSong(from, to),
      remove: (name) => this.deleteSong(name),
      flush: () => this.flush(),
    })
    this.empty = h('div', { className: 'music-empty' },
      h('p', {}, 'No songs yet.'),
      h('button', { type: 'button', className: 'primary', onclick: () => this.songList.makeNew() }, 'New song'))
    this.tempo = h('input', {
      type: 'number',
      min: MIN_TEMPO,
      max: MAX_TEMPO,
      step: 1,
      inputMode: 'numeric',
      'aria-label': 'Tempo, in quarter notes per minute',
      onchange: () => this.setTempo(),
      onkeydown: (e: KeyboardEvent) => {
        e.stopPropagation()
        if (e.key === 'Enter') this.tempo.blur()
      },
    })
    // The time signature: it only sets where the bar and beat lines fall; notes never move.
    // Three, side by side as the Sounds page's choices: all seen at once, one press.
    this.time = h('div', { className: 'sound-segment music-time', role: 'group', 'aria-label': 'Time signature' },
      ...Object.keys(TIMES).map((t) => h('button', { type: 'button', 'data-value': t, title: `${t} time`, onclick: (e: Event) => {
        this.editor.setTime(t as Time)
        ;(e.currentTarget as HTMLElement).blur()
      } }, t)))
    this.playButton = h('button', { type: 'button', className: 'small icon-btn music-play', title: 'Play / stop (Space)', 'aria-label': 'Play', onclick: () => {
      this.togglePlay()
      // Space plays and stops: the button must not keep the focus, or it would click too.
      this.playButton.blur()
    } })
    this.stopButton = h('button', { type: 'button', className: 'small icon-btn music-stop', title: 'Back to the beginning (Enter, with nothing selected)', 'aria-label': 'Back to the beginning', html: icon('stop'), onclick: () => {
      this.rewind()
      this.stopButton.blur()
    } })
    this.recordButton = h('button', { type: 'button', className: 'small icon-btn music-record', title: 'Sing into the instrument (R)', 'aria-label': 'Sing into the instrument', html: icon('record'), onclick: () => {
      void this.sing()
      this.recordButton.blur()
    } })
    const song = sheet({ className: 'world-card song-card' }, null,
      h('div', { className: 'card-section' },
        h('label', { className: 'card-prop', title: 'Tempo: quarter notes per minute' },
          h('span', { className: 'card-prop-name' }, 'Tempo'),
          h('span', { className: 'music-tempo' }, this.tempo, h('span', {}, 'bpm'))),
        h('div', { className: 'card-prop' }, h('span', { className: 'card-prop-name' }, 'Time'), this.time)))
    this.card = song.card
    this.cardTitle = song.name
    this.length = song.aside
    this.tools = h('nav', { className: 'world-tools', 'aria-label': 'Tools' },
      ...TOOLS.map((t) => h('button', {
        className: 'tool',
        title: `${t.label} (${t.key})`,
        'aria-label': t.label,
        'data-music-tool': t.id,
        html: icon(t.icon),
        onclick: () => this.editor.setTool(t.id),
      })))
    this.root = h('div', { id: 'music-page' },
      h('header', { className: 'page-bar' },
        createMenu(),
        createEditorSwitch(),
        h('span', { className: 'spacer' }),
        this.status,
        ...this.session.barEnd()),
      h('div', { className: 'music-body' },
        this.songList.root,
        this.stage = h('main', { className: 'music-stage' }, this.grid.canvas, this.selbar = this.buildSelectionBar(), this.empty),
        h('div', { className: 'song-bar' },
          this.tools,
          h('div', { className: 'music-buttons' }, this.playButton, this.stopButton, this.recordButton)),
        h('aside', { className: 'world-side', 'aria-label': 'Song' },
          this.card,
          this.instrumentsPanel = h('section', { className: 'music-instruments' },
            h('div', { className: 'panel-head' },
              h('h2', {}, 'Instruments'),
              h('button', { type: 'button', className: 'small icon-btn', title: 'Add an instrument', 'aria-label': 'Add an instrument', html: icon('add'), onclick: () => void this.addInstrument() })),
            this.instrumentList))))
    document.body.append(this.root)

    new ResizeObserver(() => this.grid.fit()).observe(this.stage)
    this.bindKeys()

    session.onSave(async () => {
      // The game plays alone.
      this.stop()
      await this.flush()
    })
  }

  /** The recordings are read the first time they are needed: this page or the Sounds page shows, or the store plays. */
  readInstruments(): Promise<void> {
    return this.instruments.load()
  }

  /** Reads the songs and the instruments, then follows the page. */
  async load() {
    for (const [name, song] of await this.project.loadSongs()) {
      if (song.value instanceof Error) toast(song.value.message)
      else {
        this.songs.set(name, song.value)
        song.hold()
      }
    }
    this.autosave.start()
    onPage((page) => {
      if (page !== 'music') {
        this.stop()
        return void this.flush()
      }
      void this.readInstruments()
      if (!this.editor.song) this.openSong(this.lastSong ?? [...this.songs.keys()][0] ?? null)
      this.grid.fit()
    })
  }

  // --- Songs ------------------------------------------------------------------

  /** Opens a song on this page, as the Community page's Show does with what it added. */
  showSong(name: string) {
    goTo('music')
    openWhenThere(() => this.songs.has(name), () => this.openSong(name))
  }

  /** Shows one of the game's instruments, for the search (⌘P): heard, and selected in the song
   * open, or in the first song that has it. */
  async showInstrument(name: string) {
    goTo('music')
    const at = (song: Song | null | undefined) => song?.instruments.findIndex((p) => p.instrument === name) ?? -1
    if (at(this.editor.song) < 0) {
      const found = [...this.songs].find(([, song]) => at(song) >= 0)
      if (found) this.openSong(found[0])
    }
    this.editor.select(at(this.editor.song))
    await this.readInstruments()
    this.listen(name)
  }

  private get lastKey() {
    return `lucarne:last-song:${this.project.name}`
  }

  private get lastSong(): string | null {
    try {
      const name = localStorage.getItem(this.lastKey)
      return name && this.songs.has(name) ? name : null
    } catch {
      return null
    }
  }

  private openSong(name: string | null) {
    this.stop()
    this.editor.open(name, name ? (this.songs.get(name) ?? null) : null)
    try {
      if (name) localStorage.setItem(this.lastKey, name)
    } catch {}
    this.grid.sx = 0
    this.renderLists()
    // Shown first (a first song): the canvas has its size to center in.
    this.render()
    this.grid.centerOnNotes()
    this.grid.draw()
  }

  private async newSong(name: string) {
    // A first instrument, to paint notes right away.
    const song: Song = { tempo: 120, time: DEFAULT_TIME, instruments: [{ instrument: 'flute', notes: [] }] }
    try {
      await this.project.saveSong(name, song)
    } catch (err) {
      return toast(`Could not create: ${(err as Error).message}`)
    }
    this.songs.set(name, song)
    this.openSong(name)
  }

  private async renameSong(from: string, to: string): Promise<boolean> {
    await this.flush()
    const song = this.songs.get(from)
    if (!song) return false
    try {
      await this.project.saveSong(to, song)
      await this.project.copyLicense(songBase(from), songBase(to))
      await this.project.deleteSong(from)
    } catch (err) {
      toast(`Could not rename: ${(err as Error).message}`)
      return false
    }
    this.songs.delete(from)
    this.songs.set(to, song)
    this.editor.renamed(from, to)
    if (this.editor.name === to) this.openSong(to)
    else this.renderLists()
    return true
  }

  private async duplicateSong(from: string, name: string): Promise<boolean> {
    await this.flush()
    const song = structuredClone(this.songs.get(from))
    if (!song) return false
    try {
      await this.project.saveSong(name, song)
      await this.project.copyLicense(songBase(from), songBase(name))
    } catch (err) {
      toast(`Could not duplicate: ${(err as Error).message}`)
      return false
    }
    this.songs.set(name, song)
    this.openSong(name)
    return true
  }

  private async deleteSong(name: string): Promise<boolean> {
    this.autosave.drop(name)
    try {
      await this.project.deleteSong(name)
    } catch (err) {
      toast(`Could not delete: ${(err as Error).message}`)
      return false
    }
    this.songs.delete(name)
    this.editor.forget(name)
    if (this.editor.name === name) this.openSong([...this.songs.keys()][0] ?? null)
    else this.renderLists()
    return true
  }

  // --- Saving -----------------------------------------------------------------

  /** Saves the songs changed, right away. */
  flush() {
    return this.autosave.flush()
  }

  /** Reads a song again (see `Saving.reload`): it may have come, gone, or changed. */
  private async reloadSong(name: string, refused: boolean) {
    const loaded = await this.project.loadSong(name)
    if (this.editor.busy || (!refused && this.autosave.waiting(name))) return false
    if (loaded.same) return true
    const song = loaded.value
    const own = this.songs.get(name)
    // A file that cannot be read keeps the editor's version, which its next save writes.
    if (song instanceof Error) toast(`${song.message} The editor keeps its version.`)
    else if (song === null) {
      if (own) {
        this.songs.delete(name)
        this.editor.forget(name)
        if (this.editor.name === name) this.openSong([...this.songs.keys()][0] ?? null)
      }
    } else if (own) {
      this.editor.reloaded(name, own, song)
      if (this.editor.name === name) this.refreshSound()
    } else this.songs.set(name, song)
    loaded.hold()
    if (refused && !(song instanceof Error)) toast(`The song “${name}” changed on disk while you edited it: it is as on disk now. Undo (⌘Z) to bring your change back.`)
    this.renderLists()
    return true
  }

  private setStatus(s: SaveStatus) {
    showSaveStatus(this.status, s)
  }

  // --- Instruments -------------------------------------------------------------

  /**
   * Asks for an instrument: the engine's and the game's. Pressing a name plays it and
   * selects it, as many times as wanted, so instruments can be heard one after the other
   * before choosing; only `ok` takes it (a second press taking it would cut listening short). The song's other instruments are there, but
   * can't be taken: a song has each instrument once.
   */
  private async pickInstrument(title: string, ok: string, current?: string): Promise<string | null> {
    let chosen = current ?? null
    const taken = new Set(this.editor.song?.instruments.map((p) => p.instrument).filter((n) => n !== current))
    const list = h('div', { className: 'instrument-list' })
    const items: HTMLButtonElement[] = []
    const group = (label: string, of: (i: InstrumentEntry) => boolean) => {
      const insts = this.instruments.list().filter(of)
      if (!insts.length) return
      list.append(h('h3', {}, label))
      const grid = h('div', { className: 'instrument-grid' })
      for (const i of insts) {
        const item = h('button', {
          type: 'button',
          className: 'instrument-item' + (i.name === chosen ? ' active' : ''),
          disabled: taken.has(i.name),
          title: taken.has(i.name) ? 'Already in the song' : undefined,
          onclick: () => {
            chosen = i.name
            for (const b of items) b.classList.toggle('active', b === item)
            add.disabled = false
            this.listen(i.name)
          },
        }, i.name, i.own ? h('small', {}, 'game') : null)
        items.push(item)
        grid.append(item)
      }
      list.append(grid)
    }
    if (!this.instruments.list().length) list.append(h('p', { className: 'muted' }, 'Loading the instruments…'))
    group('Instruments', (i) => !i.drum && !i.sample)
    group('Drums', (i) => i.drum)
    group('Sounds', (i) => i.sample)
    const res = openDialog(title, list, [
      { label: 'Import…', value: 'import', kind: 'left' },
      { label: 'Cancel', value: 'cancel' },
      { label: ok, value: 'ok', kind: 'primary' },
    ], undefined, 'instrument-dialog')
    // The dialog opens with nothing focused: a name lit by focus would read as chosen.
    const dialog = list.closest('dialog')!
    const add = dialog.querySelector<HTMLButtonElement>('button[value="ok"]')!
    add.disabled = !chosen
    dialog.tabIndex = -1
    dialog.focus()
    const value = await res
    if (value === 'import') return this.importInstrument()
    if (value === 'ok') return chosen
    return value
  }

  private listen(name: string) {
    const inst = this.instruments.get(name)
    if (inst) this.player.note(inst, inst.note, 0.8)
  }

  private async importInstrument() {
    return this.instruments.import(() => this.player.audio(), (inst) => this.player.note(inst, inst.note, 0.8))
  }

  private async addInstrument() {
    if (!this.editor.song) return toast('Create a song first.')
    const name = await this.pickInstrument('Add an instrument', 'Add')
    if (name) this.editor.addInstrument(name)
  }

  private async replaceInstrument(i: number) {
    const t = this.editor.song?.instruments[i]
    if (!t) return
    const name = await this.pickInstrument(`Replace the ${t.instrument}`, 'Replace', t.instrument)
    if (!name || name === t.instrument) return
    // An instrument just imported can have the name of one already in the song.
    if (this.editor.has(name)) return toast(`The song already has the ${name}.`)
    this.editor.replaceInstrument(i, name)
  }

  private accompany(i: number) {
    const t = this.editor.song?.instruments[i]
    if (!t) return
    if (!this.editor.accompany(i, this.instruments.voice(t.instrument))) toast(`Nothing to accompany: the other instruments play no notes yet.`)
  }

  private async removeInstrument(i: number) {
    const t = this.editor.song?.instruments[i]
    if (!t) return
    if (t.notes.length && !(await confirmDialog(`Remove the ${t.instrument}`, `The ${t.instrument} and its ${t.notes.length} note${t.notes.length > 1 ? 's' : ''} will be removed from the song (undo brings them back).`, 'Remove', true))) return
    this.editor.removeInstrument(i)
  }

  // --- Playing ------------------------------------------------------------------

  /** The instruments as the song plays: a muted one is silent, as a missing one is. */
  private get lookup() {
    return (name: string): Instrument | undefined => (this.editor.muted.has(name) ? undefined : this.instruments.get(name))
  }

  /**
   * Plays from the flag (the bars selected, in a loop, if any), or stops: the flag stays where
   * it was, so that playing again hears the same passage again.
   */
  private togglePlay() {
    const ed = this.editor
    const song = ed.song
    if (!song) return
    if (this.player.playing) return this.stop()
    this.player.play(song, this.lookup, ed.start, ed.bars)
    this.tick()
    this.renderTransport()
  }

  /** Stop: back to the beginning, nothing selected, so that Play is the whole song from its start. */
  private rewind() {
    this.stop()
    this.editor.start = 0
    this.grid.sx = 0
    this.editor.deselect()
    this.grid.draw()
  }

  private stop() {
    if (!this.player.playing) return
    this.player.stop()
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.renderTransport()
    this.grid.draw()
  }

  /** The song changed while it plays: heard soon after (once per burst of edits). */
  private refreshSound() {
    if (!this.player.playing) return
    clearTimeout(this.renderTimer)
    this.renderTimer = window.setTimeout(() => {
      if (this.editor.song) this.player.update(this.editor.song, this.lookup)
    }, 60)
  }

  // --- Singing ------------------------------------------------------------------

  /**
   * Sings into the selected instrument, in a popup (singdialog.ts): the take replaces its notes
   * from the start marker to the end of its last note, and comes selected. One undo.
   */
  private async sing() {
    const ed = this.editor
    const song = ed.song
    const part = ed.current
    if (!song || !part || this.singing) return
    this.stop()
    this.singing = true
    let notes: Note[] | null
    try {
      notes = await singTake(this.player, song, ed.drum, this.instruments.get('claves'))
    } catch (err) {
      const e = err as Error
      console.error('Microphone:', e)
      return toast(e.name === 'NotAllowedError' ? 'The microphone is not allowed: allow it for this site (and, on a Mac, for the app in System Settings › Privacy › Microphone).' : `No microphone: ${e.message}.`)
    } finally {
      this.singing = false
    }
    if (!notes) return
    // Something else was opened meanwhile: the take is dropped.
    if (ed.song !== song || ed.current !== part) return
    if (!notes.length) return toast('No voice heard.')
    const from = ed.start
    const placed = notes.map((n) => ({ ...n, step: n.step + from }))
    ed.sing(placed, from, placed.reduce((m, n) => Math.max(m, noteEnd(n)), -Infinity))
  }

  /** Draws the playhead while playing, and keeps it in view. */
  private tick() {
    cancelAnimationFrame(this.frame)
    const loop = () => {
      const at = this.player.position()
      if (at === null) return
      this.grid.follow(at)
      this.frame = requestAnimationFrame(loop)
    }
    this.frame = requestAnimationFrame(loop)
  }

  /** Where playing starts moved while playing: from there now. */
  replay() {
    const song = this.editor.song
    if (song) this.player.play(song, this.lookup, this.editor.start, this.editor.bars)
  }

  /** A note as it is placed or moved: heard alone (nothing when the song plays: it is in it). */
  hear(pitch: number | null, length: number, part = this.editor.selected) {
    const song = this.editor.song
    const t = song?.instruments[part]
    const inst = t && this.instruments.get(t.instrument)
    if (!song || !inst || this.player.playing) return
    this.player.note(inst, pitch, Math.min(1, length * stepSeconds(song.tempo)))
  }

  private setTempo() {
    const v = Math.round(Number(this.tempo.value))
    if (!Number.isFinite(v) || v < MIN_TEMPO || v > MAX_TEMPO) {
      toast(`Tempo: between ${MIN_TEMPO} and ${MAX_TEMPO} quarter notes per minute.`)
      this.renderTransport()
      return
    }
    this.editor.setTempo(v)
  }

  // --- Keys ---------------------------------------------------------------------

  private bindKeys() {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement
      if (e.defaultPrevented || currentPage() !== 'music' || isPlaying() || target.closest('input, select, textarea, dialog')) return
      const ed = this.editor
      const k = e.key.toLowerCase()
      if (e.metaKey || e.ctrlKey) {
        if (k === 'z') e.shiftKey ? ed.redo() : ed.undo()
        else if (k === 'y') ed.redo()
        else if (k === 'c') ed.copy()
        else if (k === 'x') ed.cut()
        else if (k === 'v') ed.paste()
        else if (k === 'd') ed.duplicate()
        else if (k === 'a') {
          ed.setTool('select')
          ed.selectAll()
        } else if (k === 's') void this.flush()
        else return
      } else if (e.altKey) return
      else if (e.key === ' ') this.togglePlay()
      else if (e.key === 'Enter') {
        // Done with the selection, as on the Pixels page; nothing selected: back to the beginning.
        if (ed.selection.size || ed.bars) ed.deselect()
        else this.rewind()
      } else if (k === 'i') ed.addBar()
      else if ((e.key === 'Delete' || e.key === 'Backspace') && e.shiftKey) ed.removeBars()
      else if (k === 'b') ed.setTool('pencil')
      else if (k === 'e') ed.setTool('eraser')
      else if (k === 'm') ed.setTool('select')
      else if (k === 'r' && !e.repeat) void this.sing()
      else if (e.key === 'Delete' || e.key === 'Backspace') ed.deleteSelection()
      else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && ed.bars) {
        // The bars selected move by bars.
        const b = ed.bars
        ed.begin()
        ed.moveBars(b, (e.key === 'ArrowLeft' ? -1 : 1) * this.grid.bar)
        ed.end()
      } else if (e.key.startsWith('Arrow') && ed.selection.size) this.nudge(e.key, e.shiftKey)
      else if (e.key === 'Escape') {
        if (ed.selection.size || ed.bars) ed.deselect()
        else if (this.player.playing) this.stop()
        else goTo('editor')
      } else return
      e.preventDefault()
    })
  }

  /** The arrows move the selection: a step (a bar with ⇧) in time, a semitone (an octave) in pitch. */
  private nudge(key: string, big: boolean) {
    const ed = this.editor
    const notes = [...ed.selection]
    const from = new Map(notes.map((n) => [n, { step: n.step, pitch: n.pitch }]))
    const n = big ? 1 : 0
    const [ds, dp] = { ArrowLeft: [-(n ? this.grid.bar : 1), 0], ArrowRight: [n ? this.grid.bar : 1, 0], ArrowUp: [0, n ? 12 : 1], ArrowDown: [0, n ? -12 : -1] }[key] ?? [0, 0]
    ed.move(notes, from, ds, dp)
    if (notes.length === 1 && dp) this.hear(notes[0].pitch, notes[0].length)
  }

  // --- Rendering ------------------------------------------------------------------

  private render() {
    const ed = this.editor
    const hasSong = !!ed.song
    this.empty.hidden = this.songs.size > 0
    this.grid.canvas.hidden = !hasSong
    this.tools.hidden = !hasSong
    this.card.hidden = !hasSong
    this.instrumentsPanel.hidden = !hasSong
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-music-tool]')) el.classList.toggle('active', el.dataset.musicTool === ed.tool)
    this.renderLists()
    this.renderTransport()
    this.renderSelectionBar()
    // Bars selected or let go while playing: the loop follows, from where it is.
    const song = ed.song
    if (song && this.player.playing && JSON.stringify(this.player.looping) !== JSON.stringify(ed.bars)) {
      this.player.play(song, this.lookup, this.player.position() ?? ed.start, ed.bars)
    }
    this.grid.clampScroll()
    this.grid.draw()
  }

  /** The selection bar: shown with the select tool, or while bars are selected (whatever the tool). */
  private buildSelectionBar() {
    const ed = this.editor
    const btn = (label: string, title: string, run: () => void, needs: string) =>
      h('button', { type: 'button', title, 'data-needs': needs, onclick: (e: Event) => {
        run()
        ;(e.currentTarget as HTMLElement).blur()
      } }, label)
    return h('div', { className: 'selbar music-selbar', hidden: true },
      btn('Copy', 'Copy (⌘C)', () => ed.copy(), 'sel'),
      btn('Cut', 'Cut (⌘X)', () => ed.cut(), 'sel'),
      btn('Paste', 'Paste where playing starts (⌘V)', () => ed.paste(), 'clip'),
      btn('Duplicate', 'Duplicate (⌘D)', () => ed.duplicate(), 'sel'),
      btn('Clear', 'Clear (Delete)', () => ed.deleteSelection(), 'sel'),
      h('button', { type: 'button', className: 'primary', title: 'Done (Enter)', 'data-needs': 'sel', onclick: () => ed.deselect() }, 'Done'))
  }

  private renderSelectionBar() {
    const ed = this.editor
    const bars = !!ed.bars
    this.selbar.hidden = !ed.song || (ed.tool !== 'select' && !bars)
    for (const el of this.selbar.querySelectorAll<HTMLButtonElement>('[data-needs]')) {
      const needs = el.dataset.needs
      el.disabled = needs === 'clip' ? !ed.clipboard : !bars && !ed.selection.size
    }
  }

  private renderTransport() {
    const song = this.editor.song
    if (document.activeElement !== this.tempo) this.tempo.value = song ? String(song.tempo) : ''
    this.tempo.disabled = !song
    for (const b of this.time.querySelectorAll<HTMLButtonElement>('button')) {
      b.setAttribute('aria-pressed', String(b.dataset.value === (song?.time ?? DEFAULT_TIME)))
      b.disabled = !song
    }
    this.playButton.disabled = !song
    this.stopButton.disabled = !song
    const state = this.player.playing ? 'pause' : 'play'
    if (this.playButton.dataset.state !== state) {
      this.playButton.dataset.state = state
      this.playButton.innerHTML = icon(state)
      this.playButton.setAttribute('aria-label', state === 'pause' ? 'Stop, back to the flag' : 'Play')
    }
    this.playButton.classList.toggle('active', this.player.playing)
    this.recordButton.disabled = !song || !this.editor.current
    const bars = song ? songSteps(song) / this.grid.bar : 0
    const seconds = song ? songSteps(song) * stepSeconds(song.tempo) : 0
    this.cardTitle.textContent = this.cardTitle.title = this.editor.name ?? ''
    this.length.textContent = song ? `${bars} bar${bars > 1 ? 's' : ''} · ${seconds.toFixed(1)} s` : ''
  }

  /** The instruments and the songs, built again only when they change. */
  private renderLists() {
    const ed = this.editor
    const song = ed.song
    const songs = [...this.songs.keys()].sort().join()
    if (songs !== this.songsKey) {
      this.songsKey = songs
      this.songList.show()
    }
    this.songList.mark(ed.name ? [ed.name] : [])
    const key = JSON.stringify([ed.name, ed.selected, song?.instruments.map((t) => t.instrument), [...ed.muted], this.instruments.list().length])
    if (key === this.listKey) return
    this.listKey = key

    // Rebuilt rows get no pointerleave: nothing stays shown from the old ones.
    this.grid.show(null)
    this.instrumentList.replaceChildren()
    if (song && !song.instruments.length) this.instrumentList.append(h('p', { className: 'muted' }, 'Add an instrument to play notes.'))
    song?.instruments.forEach((t, i) => {
      const missing = this.instruments.list().length > 0 && !this.instruments.has(t.instrument)
      const muted = ed.muted.has(t.instrument)
      const menu = createActionsMenu(`Options for the ${t.instrument}`, [
        ...(this.instruments.isDrum(t.instrument) ? [] : [{ label: 'Accompany', run: () => this.accompany(i) }]),
        { label: 'Replace…', run: () => void this.replaceInstrument(i) },
        { label: 'Remove', run: () => void this.removeInstrument(i), danger: true },
      ])
      this.instrumentList.append(
        h('div', {
          className: 'sprite-row',
          onpointerenter: () => this.grid.show(i),
          onpointerleave: () => this.grid.show(null),
        },
          h('button', {
            className: 'sprite-item' + (i === ed.selected ? ' active' : ''),
            title: missing ? `${t.instrument}: no such instrument, it is silent` : t.instrument,
            onclick: () => ed.select(i),
          },
          // Its color, as its notes and its row in the grid have it.
          h('span', { className: 'instrument-swatch' + (muted ? ' muted' : ''), style: `--c: ${instrumentColor(i)}` }),
          h('span', { className: 'sprite-label' + (missing ? ' missing' : '') }, t.instrument)),
          // Heard or not: a speaker, shown on the row under the pointer, and always once muted.
          h('button', {
            type: 'button',
            className: 'small icon-btn instrument-mute' + (muted ? ' on' : ''),
            role: 'switch',
            'aria-checked': String(!muted),
            'aria-label': `Hear the ${t.instrument}`,
            title: muted ? `Unmute the ${t.instrument}` : `Mute the ${t.instrument}`,
            html: icon(muted ? 'speakerOff' : 'speaker'),
            onclick: (e: Event) => {
              ed.toggleMute(t.instrument)
              this.refreshSound()
              ;(e.currentTarget as HTMLElement).blur()
            },
          }),
          menu.el))
    })
  }
}
