// The Code page (Mac only): the game's code, written inside the editor, with TypeScript 7's own
// language server (server/lsp.mjs): the same compiler that blocks Play, so the page and the
// build never disagree.
//
// On the left, the files (filetree.ts), as a tree of the game's folders: services/, actors/,
// code/ and shaders/, each with any folders inside; then the pipeline (render.ts). code/ holds
// the texts the game imports too (.txt), edited as plain prose. This page makes, moves and
// deletes what is asked there.
//
// The pipeline and the base shaders are the engine's until made the game's: the engine's file is
// shown read only, and Modify, in the bar over it, copies it into the game; Revert, there then,
// deletes the copy. A shader is colored as GLSL (glsl.ts) and nothing more: the language server
// reads TypeScript, and a shader's errors are the build's (server/shaders.mjs) and Play's.
//
// Beside them, the open file (CodeMirror) under a bar that says which one it is, and with nothing
// at its right, as a file has nothing to set. How the build is shows in the top bar (Building…, Saved, or how
// many errors), and under the file the errors: the build's, the rules' (server/rules.mjs) and tsc's, each a
// link to its place. Each file keeps its own undo while the editor is open; creating, renaming,
// moving and deleting files and folders are undone from the list (⌘Z there).
//
// A file is saved like everything else, about 0.4 s after the last keystroke, refused if it
// changed on disk since it was read: the file on disk wins, and ⌘Z brings back what was typed.
// A file changed by another app (an AI, git) reloads in place, keeping the cursor and scroll.

import { Decoration, EditorView, ViewPlugin, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { Annotation, EditorState, StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { basicSetup } from 'codemirror'
import { javascript } from '@codemirror/lang-javascript'
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { indentWithTab, toggleComment } from '@codemirror/commands'
import { linter, type Diagnostic } from '@codemirror/lint'
import { LSPClient, LSPPlugin, Workspace, jumpToDefinition, languageServerExtensions, type Transport, type WorkspaceFile } from '@codemirror/lsp-client'
import { className } from '../../../server/names.mjs'
import { classFile, isInCode } from '../../../server/layout.mjs'
import { versionOf } from '../../../server/version.mjs'
import { actorOfFile, codeTree, copyOf, engineFile, filesOf, fileUri, foldersOf, isCodeFile, isTextFile, movedFiles, moveImports, newFileText, parentOf, pathError, pathInRoot, placeOf, takenOver, titleOf } from './code'
import { setActorFolders, setOpenCode } from './codelinks'
import { FileTree } from './filetree'
import { glsl } from './glsl'
import { confirmDialog, h, toast } from '../dialog'
import { createEditorSwitch, createMenu, goTo, onPage } from '../menu'
import type { TypeError as GameError } from '../play/play'
import { foldersOfActors } from '../world/objects'
import type { Project } from '../project'
import type { Session } from '../session'
import { ChangedOnDisk, readText, type Storage } from '../storage'
import type { WorldPage } from '../world/worldpage'

/** How long after the last keystroke a file is saved, as everything else (see autosave.ts). */
const SAVE_MS = 400
const LSP_EVENT = 'lucarne:lsp'
/** A folder of the code came, went or changed on disk (server/fs-plugin.mjs). */
const FOLDER_EVENT = 'lucarne:folder'
const encoder = new TextEncoder()

/** The language server, over Vite's websocket (see server/lsp.mjs). */
class SocketTransport implements Transport {
  private readonly handlers = new Set<(value: string) => void>()
  onRestart: () => void = () => {}
  onUnavailable: () => void = () => {}

  constructor() {
    import.meta.hot?.on(LSP_EVENT, (data: { type: string; message?: string }) => {
      if (data.type === 'message') {
        // TypeScript registers what it watches whatever the client says it supports, and the
        // client refuses every request from a server: agreed to here, as nothing comes of it.
        const m = JSON.parse(data.message!) as { id?: unknown; method?: string }
        if (m.id !== undefined && m.method === 'client/registerCapability') return this.send(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: null }))
        for (const h of this.handlers) h(data.message!)
      } else if (data.type === 'restart') this.onRestart()
      else if (data.type === 'unavailable') this.onUnavailable()
    })
  }

  open() {
    import.meta.hot?.send(LSP_EVENT, { type: 'open' })
  }

  send(message: string) {
    if (!import.meta.hot) throw new Error('No connection to the server.')
    import.meta.hot.send(LSP_EVENT, { type: 'message', message })
  }

  subscribe(handler: (value: string) => void) {
    this.handlers.add(handler)
  }

  unsubscribe(handler: (value: string) => void) {
    this.handlers.delete(handler)
  }
}

/** The files open in the page, for the language server: one view, a state per file. */
class Files extends Workspace {
  files: WorkspaceFile[] = []

  constructor(
    client: LSPClient,
    private readonly page: CodePage,
  ) {
    super(client)
  }

  connected() {
    this.syncFiles()
    super.connected()
  }

  syncFiles() {
    const out = []
    for (const file of this.files) {
      const view = file.getView()
      const plugin = view && LSPPlugin.get(view)
      if (!plugin || plugin.unsyncedChanges.empty) continue
      out.push({ file, prevDoc: file.doc, changes: plugin.unsyncedChanges })
      file.doc = view!.state.doc
      file.version++
      plugin.clear()
    }
    return out
  }

  openFile(uri: string, languageId: string, view: EditorView) {
    if (this.getFile(uri)) return
    const file: WorkspaceFile = { uri, languageId, version: 0, doc: view.state.doc, getView: () => (this.page.shownUri === uri ? view : null) }
    this.files.push(file)
    this.client.didOpen(file)
  }

  closeFile(uri: string) {
    const i = this.files.findIndex((f) => f.uri === uri)
    if (i < 0) return
    this.files.splice(i, 1)
    this.client.didClose(uri)
  }

  async displayFile(uri: string) {
    return this.page.openUri(uri)
  }
}

/** A file of the game the page knows: its text as last read or saved, and its version on disk. */
interface Known {
  path: string
  /** The version on disk the page's text is based on (see server/version.mjs). */
  base: string | null
  /** Its editor state, once opened (keeps its undo while the editor is open). */
  state: EditorState | null
  /** A save is waiting (the text changed since the last save). */
  dirty: boolean
  timer: number
}

/** A folder made (`from` null), deleted (`to` null; only once empty), or moved with all it holds. */
interface FolderStep {
  from: string | null
  to: string | null
}

/**
 * An operation of the list, for its undo: what is done to folders, in order, and what each file
 * held before and after (null: none). When a folder moves, the files are those whose text
 * changes with it, `before` where they were and `after` where they are.
 */
interface FileStep {
  label: string
  folders?: FolderStep[]
  before: Map<string, string | null>
  after: Map<string, string | null>
  /** An actor renamed in the maps. */
  actor?: { from: string; to: string }
}

export class CodePage {
  readonly root: HTMLElement
  private readonly tree: FileTree
  /** How the build is, in the top bar where the other pages say "Saved". */
  private readonly status = h('span', { className: 'save-status', 'data-status': 'saving' }, 'Building…')
  private readonly errorsPanel = h('div', { className: 'code-errors', hidden: true })
  private readonly host = h('div', { className: 'code-host', hidden: true })
  /** The file open, in the bar over it: the folders it is in, then its name. */
  private readonly title = h('h1', { className: 'code-title' })
  /** At the bar's end, for a file of the engine or one that takes over its drawing: what it is, and
   * the button that makes it the game's, or gives the game's up. */
  private readonly engine = h('div', { className: 'code-engine' })
  private readonly empty = h('div', { className: 'code-empty' },
    h('p', {}, 'No file open.'),
    h('button', { type: 'button', className: 'primary', onclick: () => this.tree.nameNew(false) }, 'New file'))
  /** Every error, the build's and tsc's, with its place when it has one. */
  private problems: GameError[] = []
  private view: EditorView | null = null
  private client: LSPClient | null = null
  /** The game folder's path on this computer: the language server's files are under it. */
  private rootPath = ''
  private files = new Map<string, Known>()
  /** The folders inside actors/, services/, code/ and shaders/, empty ones too. */
  private folders = new Set<string>()
  private shown: string | null = null
  private errors: GameError[] = []
  private buildError: string | null = null
  private readonly steps: FileStep[] = []
  private readonly redos: FileStep[] = []
  private building = 0

  constructor(
    private readonly project: Project,
    private readonly session: Session,
    private readonly world: WorldPage,
  ) {
    this.tree = new FileTree({
      open: (path, write) => void this.open(path, undefined, undefined, write),
      create: (path, isFolder, write) => void this.create(path, isFolder, write),
      move: (moves) => void this.move(moves),
      remove: (paths) => void this.remove(paths),
      undo: (again) => this.undo(again),
      errorsIn: (path) => this.problems.filter((e) => e.file === path || e.file.startsWith(`${path}/`)).length,
    }, `lucarne:closed-folders:${project.name}`)
    this.root = h('div', { id: 'code-page' },
      h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('span', { className: 'spacer' }), this.status, ...this.session.barEnd()),
      h('div', { className: 'code-body' },
        this.tree.root,
        h('main', { className: 'code-main' }, h('div', { className: 'code-bar' }, this.title, this.engine), this.host, this.empty, this.errorsPanel)))
    document.body.append(this.root)
    setOpenCode((path, line, col) => {
      goTo('code')
      void this.open(path, line, col)
    }, (name) => {
      goTo('code')
      const path = [...this.files.keys()].find((p) => actorOfFile(p) === name)
      if (path) void this.open(path)
      else toast(`No file of actors/ is named ${name}.ts.`)
    })
    session.onSave(() => this.flush())
    project.onChange((path) => {
      if (isCodeFile(path)) void this.changedOnDisk(path)
    })
    import.meta.hot?.on(FOLDER_EVENT, () => void this.foldersOnDisk())
    // ⌘S keeps the browser's save dialog away.
    window.addEventListener('keydown', (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      if (e.key === 's' && document.body.dataset.page === 'code') {
        e.preventDefault()
        void this.flush()
      }
    })
  }

  private get storage(): Storage {
    return this.project.storage
  }

  /** Reads the list of files, then follows the page. */
  async load() {
    const info = (await (await fetch('/__lucarne/info')).json()) as { root: string }
    this.rootPath = info.root
    await this.refreshList()
    void this.rebuild()
    onPage((page) => {
      if (page !== 'code') return void this.flush()
      this.connect()
      if (!this.shown) {
        // The first of the game's files in sight: the folders closed stay so.
        const first = this.tree.inSight().find(isCodeFile)
        if (first) void this.open(first)
      }
      requestAnimationFrame(() => this.view?.requestMeasure())
    })
  }

  // --- The language server ------------------------------------------------------

  private connect() {
    if (this.client) return
    const transport = new SocketTransport()
    const client = new LSPClient({
      rootUri: this.uriOf(''),
      workspace: (c) => new Files(c, this),
      extensions: languageServerExtensions(),
      timeout: 10000,
    })
    const start = () => {
      transport.open()
      client.connect(transport)
      // Apply the formatting settings to every server, including after a restart.
      void client.initializing.then(() => client.notification('workspace/didChangeConfiguration', {
        settings: { typescript: { format: { semicolons: 'remove', indentSize: 2, tabSize: 2, convertTabsToSpaces: true } } },
      }), () => {})
    }
    transport.onRestart = () => {
      client.disconnect()
      start()
    }
    transport.onUnavailable = () => toast('The TypeScript language server stopped. Reopen the project to try again.')
    start()
    this.client = client
  }

  private uriOf(path: string) {
    return fileUri(this.rootPath, path)
  }

  private pathOf(uri: string): string | null {
    return pathInRoot(this.rootPath, uri)
  }

  /** The URI of the file shown now. */
  get shownUri(): string | null {
    return this.shown ? this.uriOf(this.shown) : null
  }

  /** The language server wants a file shown (go to definition): opens it, lucarne.d.ts read only. */
  async openUri(uri: string): Promise<EditorView | null> {
    const path = this.pathOf(uri)
    if (!path) return null
    await this.open(path)
    return this.view
  }

  // --- Files -------------------------------------------------------------------

  /** The last reading of the list: one asked before it may answer after, with an older list. */
  private listing: Promise<void> = Promise.resolve()

  private refreshList(): Promise<void> {
    const mine: Promise<void> = this.readList(() => this.listing === mine).then((read) => (read ? undefined : this.listing))
    this.listing = mine
    return mine
  }

  /** Reads the files and folders there are now; false, with nothing done, when `latest` is no longer true. */
  private async readList(latest: () => boolean): Promise<boolean> {
    const res = await fetch('/__lucarne/code', { cache: 'no-store' })
    const { files: paths, folders } = res.ok ? ((await res.json()) as { files: string[]; folders: string[] }) : { files: [], folders: [] }
    if (!latest()) return false
    this.folders = new Set(folders)
    for (const p of paths) if (!this.files.has(p)) this.files.set(p, { path: p, base: null, state: null, dirty: false, timer: 0 })
    // The engine's files, read only, are not among them.
    for (const p of [...this.files.keys()]) if (isCodeFile(p) && !paths.includes(p) && !this.files.get(p)!.dirty) await this.forget(p)
    this.renderList()
    await this.showInUse()
    return true
  }

  /** Another app made, moved or deleted folders: the files in them are heard of with them. */
  private async foldersOnDisk() {
    const files = () => [...this.files.keys()].join()
    const before = files()
    await this.refreshList()
    if (files() !== before) void this.rebuild()
  }

  /** The engine's file shown gives way to the game's copy, once there is one. */
  private async showInUse() {
    const engine = this.shown ? engineFile(this.shown) : undefined
    const copy = engine && copyOf(engine, this.files.keys())
    if (copy) await this.open(copy)
  }

  /** A file is gone from the game folder: shown, it closes (typed in, it would be saved nowhere),
   * or the engine's file comes back in the place of the game's copy. */
  private async forget(path: string) {
    this.files.delete(path)
    if (this.shown !== path) return
    this.shown = null
    this.host.hidden = true
    this.empty.hidden = false
    const d = takenOver(path)
    if (d) await this.open(d.engine)
  }

  private renderList() {
    this.renderBar()
    this.tree.show(this.files.keys(), this.folders)
    setActorFolders(foldersOfActors(this.files.keys()))
  }

  private renderBar() {
    const { shown } = this
    const { folders, name } = titleOf(shown ?? '')
    this.title.replaceChildren(...(folders ? [h('span', { className: 'code-folders' }, folders)] : []), h('span', {}, name))
    this.title.title = shown ? placeOf(shown) : ''
    const button = (label: string, run: () => void) => h('button', { type: 'button', className: 'small', onclick: run }, label)
    const base = shown ? engineFile(shown) : undefined
    const own = shown ? takenOver(shown) : undefined
    this.engine.replaceChildren(...(base ? [`Base ${base.what}, read only`, button('Modify', () => void this.takeOver())]
      : own ? [`Replaces the base ${own.what}`, button('Revert', () => void this.remove([shown!]))]
      : shown && !isCodeFile(shown) ? ['Read only'] : []))
  }

  /** Copies the engine's file shown into the game, which draws with its copy from then on. */
  private async takeOver() {
    const d = this.shown ? engineFile(this.shown) : undefined
    if (!d || copyOf(d, this.files.keys()) || (await this.storage.read(d.path))) return
    const text = await readText(this.storage, d.engine)
    if (text === null) return
    await this.apply({ label: `Create ${d.path}`, before: new Map([[d.path, null]]), after: new Map([[d.path, text]]) })
  }

  /** Opens a file of the game (a .ts of the code, or one of the engine's read only), at a place when
   * given; `write`: the keyboard goes to it. */
  async open(path: string, line?: number, col?: number, write = true) {
    const readOnly = !isCodeFile(path)
    let known = this.files.get(path)
    if (!known) {
      known = { path, base: null, state: null, dirty: false, timer: 0 }
      if (!readOnly) this.files.set(path, known)
    }
    if (!known.state) {
      const bytes = await this.storage.read(path)
      if (!bytes) {
        toast(`${path} is not in the game folder.`)
        return
      }
      known.base = versionOf(bytes)
      known.state = EditorState.create({ doc: new TextDecoder().decode(bytes), extensions: this.extensionsFor(path, readOnly) })
      if (readOnly) this.files.set(path, known)
    }
    // The file shown keeps its state (its undo, its cursor) for when it comes back.
    const left = this.shown ? this.files.get(this.shown) : undefined
    if (left && this.view) left.state = this.view.state
    this.shown = path
    if (!this.view) {
      this.view = new EditorView({ state: known.state, parent: this.host })
    } else this.view.setState(known.state)
    this.empty.hidden = true
    this.host.hidden = false
    this.renderList()
    this.tree.select([path])
    if (line) {
      const doc = this.view.state.doc
      const l = doc.line(Math.min(Math.max(1, line), doc.lines))
      const at = Math.min(l.to, l.from + Math.max(0, (col ?? 1) - 1))
      this.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    }
    if (write) this.view.focus()
  }

  private extensionsFor(path: string, readOnly: boolean): Extension[] {
    const shader = path.endsWith('.glsl')
    const text = isTextFile(path)
    if (!shader && !text) this.connect()
    // A text is prose: long lines wrap, and nothing is colored, completed or closed for it.
    const out: Extension[] = text ? [
      basicSetup,
      EditorState.languageData.of(() => [{ closeBrackets: { brackets: [] } }]),
      keymap.of([{ key: 'Mod-Enter', run: () => (this.session.play(), true) }]),
      EditorView.lineWrapping,
      EditorView.theme({}, { dark: true }),
    ] : shader ? [
      basicSetup,
      glsl,
      keymap.of([indentWithTab, { key: 'Mod-/', run: toggleComment }, { key: 'Mod-Enter', run: () => (this.session.play(), true) }]),
      EditorView.theme({}, { dark: true }),
      syntaxHighlighting(DARK_CODE),
    ] : [
      basicSetup,
      javascript({ typescript: true }),
      keymap.of([indentWithTab, { key: 'Mod-/', run: toggleComment }, { key: 'Mod-Enter', run: () => (this.session.play(), true) }]),
      clickToDefinition,
      jumpable,
      this.client!.plugin(this.uriOf(path), 'typescript'),
      pullDiagnostics,
      EditorView.theme({}, { dark: true }),
      syntaxHighlighting(DARK_CODE),
    ]
    if (readOnly) out.push(EditorState.readOnly.of(true), EditorView.editable.of(false))
    else out.push(EditorView.updateListener.of((u) => {
      if (u.docChanged && !u.transactions.some((t) => t.annotation(fromDisk))) this.edited(path)
    }))
    return out
  }

  /** A file was typed in: saved a moment after the last keystroke. */
  private edited(path: string) {
    const k = this.files.get(path)
    if (!k) return
    k.dirty = true
    clearTimeout(k.timer)
    k.timer = window.setTimeout(() => void this.save(path), SAVE_MS)
  }

  private textOf(path: string): string | null {
    const k = this.files.get(path)
    if (!k?.state) return null
    return (path === this.shown && this.view ? this.view.state : k.state).doc.toString()
  }

  /** Saves a file, over the version it was read at only. */
  private async save(path: string) {
    const k = this.files.get(path)
    const text = this.textOf(path)
    if (!k || text === null || !k.dirty) return
    k.dirty = false
    const bytes = encoder.encode(text)
    try {
      await this.storage.write(path, bytes, k.base)
      k.base = versionOf(bytes)
    } catch (err) {
      if (err instanceof ChangedOnDisk) {
        const now = await this.storage.read(path)
        if (now) {
          toast(`${path} changed on disk while you typed: it is as on disk now. Undo (⌘Z) to bring your text back.`)
          this.reload(path, now)
        } else {
          toast(`${path} was deleted on disk while you typed. Undo (⌘Z in the list) brings it back, with your text.`)
          this.steps.push({ label: `Delete ${path}`, before: new Map([[path, text]]), after: new Map([[path, null]]) })
          this.redos.length = 0
          await this.refreshList()
          this.tree.focus()
        }
      } else {
        k.dirty = true
        toast(`${path} could not be saved: ${(err as Error).message}`)
      }
      return
    }
    void this.rebuild()
  }

  /** Saves every file waiting to be. */
  async flush() {
    for (const k of this.files.values()) {
      clearTimeout(k.timer)
      if (k.dirty) await this.save(k.path)
    }
  }

  /** A code file changed on disk (anyone's write, the page's own too). */
  private async changedOnDisk(path: string) {
    const k = this.files.get(path)
    if (!k) {
      await this.refreshList()
      void this.rebuild()
      return
    }
    const bytes = await this.storage.read(path)
    if (bytes === null) {
      if (!k.dirty) await this.refreshList()
      return
    }
    if (versionOf(bytes) === k.base) return
    if (k.dirty) return
    this.reload(path, bytes)
    void this.rebuild()
  }

  /**
   * Shows a file as it is on disk now, in place: only what changed is replaced, so the cursor,
   * the selection and the scroll stay. One step of the file's undo: ⌘Z brings back what was there.
   */
  private reload(path: string, bytes: Uint8Array) {
    const k = this.files.get(path)
    if (!k) return
    k.base = versionOf(bytes)
    const text = new TextDecoder().decode(bytes)
    const state = path === this.shown && this.view ? this.view.state : k.state
    if (!state) return
    const change = minimalChange(state.doc, text)
    if (!change) return
    if (path === this.shown && this.view) this.view.dispatch({ changes: change, annotations: fromDisk.of(true) })
    else k.state = state.update({ changes: change, annotations: fromDisk.of(true) }).state
  }

  // --- The build and its errors ------------------------------------------------------

  /** Builds and type-checks the game (as ▶ does), and shows its errors. */
  private async rebuild() {
    const n = ++this.building
    this.status.textContent = 'Building…'
    this.status.dataset.status = 'saving'
    try {
      const res = await fetch('/__lucarne/build', { method: 'POST' })
      const result = (await res.json()) as { ok: boolean; error?: string; missing?: boolean; typeErrors?: GameError[] }
      if (n !== this.building) return
      this.buildError = result.ok || result.missing ? null : (result.error ?? 'The game does not build.')
      this.errors = result.typeErrors ?? []
    } catch (err) {
      this.buildError = (err as Error).message
    }
    this.renderErrors()
    this.renderList()
  }

  private renderErrors() {
    // The build's errors are `file:line:col message` lines (the rules'); others are shown as they come.
    const fromBuild = (this.buildError ?? '').split('\n').filter(Boolean).map((line) => {
      const m = /^([\w./-]+\.ts):(\d+):(\d+) (.*)$/.exec(line)
      return m ? { file: m[1], line: Number(m[2]), col: Number(m[3]), message: m[4] } : { file: '', line: 0, col: 0, message: line }
    })
    const all = [...fromBuild, ...this.errors]
    this.problems = all
    this.status.textContent = all.length ? `${all.length} error${all.length === 1 ? '' : 's'}` : 'Saved'
    this.status.dataset.status = all.length ? 'error' : 'saved'
    this.errorsPanel.hidden = all.length === 0
    this.errorsPanel.replaceChildren(...all.map((e) => h('button', {
      type: 'button',
      className: 'code-error',
      disabled: !e.file,
      onclick: () => void this.open(e.file, e.line, e.col),
    }, ...(e.file ? [h('span', { className: 'code-place', title: e.file }, `${titleOf(e.file).name}:${e.line}`)] : []), h('span', { className: 'code-message' }, e.message))))
  }

  // --- Creating, renaming, deleting ----------------------------------------------------

  /** What makes the folders of a path that are not there yet, one by one, so that undo takes them all away. */
  private missing(folders: string[]): FolderStep[] {
    return folders.filter((dir) => isInCode(dir) && !this.folders.has(dir)).map((to) => ({ from: null, to }))
  }

  /** Makes a file, with only what makes it valid, or a folder; `write`: goes on in it. */
  private async create(path: string, isFolder: boolean, write: boolean) {
    const nothing = new Map<string, string | null>()
    try {
      await this.apply({
        label: `Create ${path}`,
        folders: this.missing([...foldersOf(path), ...(isFolder ? [path] : [])]),
        before: isFolder ? nothing : new Map([[path, null]]),
        after: isFolder ? nothing : new Map([[path, newFileText(path)]]),
      })
    } catch (err) {
      return toast(`${path} could not be made: ${(err as Error).message}`)
    }
    if (!isFolder && write) return this.open(path)
    if (!write) return
    this.tree.select([path])
    this.tree.focus()
  }

  /**
   * Moves files and folders (from → to), or renames one, which is the same: every import
   * follows, and for an actor or a service with a new name, its class and its every use (through
   * the language server), and an actor in every map that places it: one undo.
   */
  private async move(moves: ReadonlyMap<string, string>) {
    const [[from, to]] = moves
    const all = [...moves]
    const wrong = new Set(moves.values()).size < moves.size
      ? 'Two of them have the same name: they cannot be in one folder.'
      : all.map(([a, b]) => pathError(b, this.folders.has(a), { files: this.files.keys(), folders: this.folders }, a)).find(Boolean)
    if (wrong) return toast(wrong)
    await this.flush()
    const shown = this.shown
    const paths = new Set([...this.files.keys()].filter(isCodeFile))
    const moved = new Map(all.flatMap(([a, b]) => [...movedFiles(paths, a, b)]))
    const texts = new Map(await Promise.all([...paths].map(async (p) => [p, this.textOf(p) ?? (await readText(this.storage, p)) ?? ''] as const)))
    const edits = new Map<string, string>()
    // An actor or a service that only changes folder keeps its name: its class and the maps stay.
    const name = classFile(to)?.name
    const renamed = moves.size === 1 && !this.folders.has(from) && name !== undefined && name !== classFile(from)?.name
    const m = renamed && /export\s+default\s+class\s+([A-Za-z_$][\w$]*)/.exec(texts.get(from)!)
    if (m) try {
      this.connect()
      // The class's uses everywhere, as the language server finds them (on the files as saved).
      const position = positionAt(texts.get(from)!, m.index + m[0].length - m[1].length)
      const edit = await this.client!.request<unknown, WorkspaceEdit | null>('textDocument/rename', { textDocument: { uri: this.uriOf(from) }, position, newName: className(name!) })
      this.collect(edit, edits, texts)
    } catch (err) {
      toast(`The language server could not rename: ${(err as Error).message ?? err}. The class ${m[1]} keeps its name.`)
    }
    for (const p of paths) {
      if (!p.endsWith('.ts')) continue
      const text = edits.get(p) ?? texts.get(p)!
      const now = moveImports(text, p, paths, moved)
      if (now !== text) edits.set(p, now)
    }
    const before = new Map<string, string | null>()
    const after = new Map<string, string | null>()
    for (const [p, text] of edits) {
      before.set(p, texts.get(p)!)
      after.set(moved.get(p) ?? p, text)
    }
    const folders = all.filter(([a]) => this.folders.has(a)).map(([a, b]) => ({ from: a, to: b }))
    for (const [a, b] of all) {
      if (this.folders.has(a)) continue
      before.set(a, texts.get(a)!).set(b, null)
      after.set(a, null).set(b, edits.get(a) ?? texts.get(a)!)
    }
    const actor = renamed ? actorOfFile(from) : null
    const what = all.length > 1 ? `${all.length} items` : from
    try {
      await this.apply({
        label: `${parentOf(from) === parentOf(to) ? 'Rename' : 'Move'} ${what}`,
        folders: [...this.missing([...new Set([...moves.values()].flatMap(foldersOf))]), ...folders],
        before,
        after,
        actor: actor ? { from: actor, to: name! } : undefined,
      })
    } catch (err) {
      return toast(`${what} could not move: ${(err as Error).message}`)
    }
    const open = shown && moved.get(shown)
    if (open) await this.open(open, undefined, undefined, false)
    this.tree.select([...moves.values()])
    this.tree.focus()
  }

  /** Applies a language server's WorkspaceEdit to these texts: those it changes go in `edits`. */
  private collect(edit: WorkspaceEdit | null, edits: Map<string, string>, texts: ReadonlyMap<string, string>) {
    if (!edit) return
    const byUri = new Map<string, TextEdit[]>()
    for (const [uri, list] of Object.entries(edit.changes ?? {})) byUri.set(uri, [...(byUri.get(uri) ?? []), ...list])
    for (const d of edit.documentChanges ?? []) if ('textDocument' in d) byUri.set(d.textDocument.uri, [...(byUri.get(d.textDocument.uri) ?? []), ...d.edits])
    for (const [uri, list] of byUri) {
      const p = this.pathOf(uri)
      const text = p && texts.get(p)
      if (p && typeof text === 'string') edits.set(p, applyEdits(text, list))
    }
  }

  /** Deletes files, and folders with the files in them, asked first; actors still placed say how
   * many times (their places show red). */
  private async remove(paths: string[]) {
    const inside = (p: string) => paths.some((from) => p.startsWith(`${from}/`))
    const files = [...this.files.keys()].filter((p) => paths.includes(p) || inside(p))
    const [path] = paths
    const placed = files.reduce((n, p) => n + (actorOfFile(p) ? this.world.placedCount(actorOfFile(p)!) : 0), 0)
    const held = files.filter(inside).length
    const d = paths.length === 1 ? takenOver(path) : undefined
    const message = [
      held && `${held} file${held === 1 ? '' : 's'} in ${paths.length === 1 ? 'it' : 'them'} ${held === 1 ? 'is' : 'are'} deleted too.`,
      placed && `${files.length === 1 ? 'It is' : 'The actors are'} placed ${placed} time${placed === 1 ? '' : 's'} on the maps: those places show as red frames until removed.`,
      'Undo (⌘Z in the list) brings everything back.',
    ].filter(Boolean).join(' ')
    // Empty folders hold nothing to lose.
    const sure = !files.length || (await (d
      ? confirmDialog(`Revert the ${d.what}?`, `Your custom ${path} is deleted. Undo (⌘Z in the list) brings it back.`, 'Revert', true)
      : confirmDialog(`Delete ${paths.length === 1 ? path : `${paths.length} items`}?`, message, 'Delete', true)))
    // The dialog leaves the keyboard nowhere: ⌘Z works at once, as it said.
    if (!sure) return this.tree.focus()
    await this.flush()
    const before = new Map(await Promise.all(files.map(async (p) => [p, this.textOf(p) ?? (await readText(this.storage, p))] as const)))
    // The deepest first: a folder is deleted empty only.
    const folders = [...this.folders].filter((dir) => paths.includes(dir) || inside(dir)).sort().reverse()
    await this.apply({ label: `Delete ${paths.length === 1 ? path : `${paths.length} items`}`, folders: folders.map((from) => ({ from, to: null })), before, after: new Map(files.map((p) => [p, null])) })
    this.tree.focus()
    // Never deleted unseen: a file of another kind (a note, a picture) keeps its folder.
    const kept = paths.find((p) => this.folders.has(p))
    if (kept) toast(`${kept}/ stays: it holds files that are not code.`)
  }

  /**
   * Does a step (the files gone, then the folders, then the files written: none is written where
   * a folder is to go), and keeps it for undo. Throws when a folder cannot move, with nothing changed.
   */
  private async apply(step: FileStep, undoing = false) {
    for (const [p, text] of step.after) if (text === null) await this.writeFile(p, null)
    const done: FolderStep[] = []
    try {
      for (const folder of step.folders ?? []) {
        await this.applyFolder(folder)
        done.unshift({ from: folder.to, to: folder.from })
      }
    } catch (err) {
      for (const folder of done) await this.applyFolder(folder)
      for (const [p, text] of step.before) if (text !== null && step.after.get(p) === null) await this.writeFile(p, text)
      await this.refreshList()
      throw err
    }
    for (const [p, text] of step.after) if (text !== null) await this.writeFile(p, text)
    if (step.actor) this.world.renameActorEverywhere(step.actor.from, step.actor.to)
    if (!undoing) {
      this.steps.push(step)
      this.redos.length = 0
    }
    await this.refreshList()
    this.tellServer(step)
    void this.rebuild()
  }

  private async applyFolder({ from, to }: FolderStep) {
    const query = new URLSearchParams({ path: (from ?? to)!, ...(from && to ? { to } : {}) })
    const res = await fetch(`/__lucarne/folder?${query}`, { method: to ? 'POST' : 'DELETE' })
    // A folder that holds something else is not deleted: the list still shows it.
    if (!res.ok && !(res.status === 409 && !to)) throw new Error(await res.text())
    if (!from || !to) return
    // Read again where they are now, by who opens them.
    for (const p of [...this.files.keys()]) if (p.startsWith(`${from}/`)) await this.forget(p)
    this.tree.followed(from, to)
  }

  /** The language server watches no disk: it hears of the files that came, went or changed here. */
  private tellServer(step: FileStep) {
    const { client } = this
    if (!client) return
    const changes = new Map<string, number>()
    for (const [p, text] of step.after) changes.set(p, text === null ? 3 : step.before.get(p) === null ? 1 : 2)
    for (const { from, to } of step.folders ?? []) {
      if (from) changes.set(from, 3)
      if (from && to) for (const p of this.files.keys()) if (p.startsWith(`${to}/`)) changes.set(p, 1).set(from + p.slice(to.length), 3)
    }
    void client.initializing.then(() => client.notification('workspace/didChangeWatchedFiles', { changes: [...changes].map(([p, type]) => ({ uri: this.uriOf(p), type })) }), () => {})
  }

  private async writeFile(path: string, text: string | null) {
    const k = this.files.get(path)
    if (k) clearTimeout(k.timer)
    if (text === null) {
      await this.storage.remove(path)
      if (k) await this.forget(path)
      return
    }
    const bytes = encoder.encode(text)
    await this.storage.write(path, bytes)
    const known = this.files.get(path) ?? { path, base: null, state: null, dirty: false, timer: 0 }
    known.base = versionOf(bytes)
    known.dirty = false
    if (known.state) {
      const change = minimalChange((path === this.shown && this.view ? this.view.state : known.state).doc, text)
      if (change) {
        if (path === this.shown && this.view) this.view.dispatch({ changes: change, annotations: fromDisk.of(true) })
        else known.state = known.state.update({ changes: change, annotations: fromDisk.of(true) }).state
      }
    }
    this.files.set(path, known)
    await this.showInUse()
  }

  /** Does a step again or backwards: the file open stays open where it goes. */
  private async redo(step: FileStep) {
    await this.flush()
    // A move changes the imports of many files: what was typed in one since is never lost with them.
    for (const [p, text] of step.before) {
      if ((this.textOf(p) ?? (await readText(this.storage, p))) !== text) throw new Error(`${p} was changed since`)
    }
    const { shown } = this
    await this.apply(step, true)
    if (!shown || this.shown) return
    const folder = step.folders?.find(({ from, to }) => from && to && shown.startsWith(`${from}/`))
    // A file that moved alone is the one gone and the one come.
    const come = [...step.after].filter(([, text]) => text !== null && !this.files.get(shown)).map(([p]) => p).find((p) => step.before.get(p) === null)
    const now = folder ? folder.to! + shown.slice(folder.from!.length) : step.after.get(shown) === null ? come : undefined
    if (now && this.files.has(now)) await this.open(now, undefined, undefined, false)
    this.tree.focus()
  }

  /** ⌘Z in the file list, and ⇧⌘Z (`again`): the file operations. */
  private undo(again: boolean) {
    const from = again ? this.redos : this.steps
    const step = from.pop()
    if (!step) return
    const back: FileStep = again ? step : { label: step.label, folders: step.folders?.map(({ from, to }) => ({ from: to, to: from })).reverse(), before: step.after, after: step.before, actor: step.actor && { from: step.actor.to, to: step.actor.from } }
    void this.redo(back).then(() => {
      ;(again ? this.steps : this.redos).push(step)
      toast(`${again ? 'Redone' : 'Undone'}: ${step.label}`)
    }, (err: Error) => toast(`${step.label} could not be ${again ? 'redone' : 'undone'}: ${err.message}`))
  }

  // --- What the search (⌘P) lists -----------------------------------------------------

  /** The files of the tree, the engine's among them. */
  paths(): string[] {
    return filesOf(codeTree(this.files.keys())).map((f) => f.path)
  }

  /** The file open. */
  get shownPath(): string | null {
    return this.shown
  }

  /** A file's text, as typed when it is open. */
  async read(path: string): Promise<string> {
    return this.textOf(path) ?? (await readText(this.storage, path)) ?? ''
  }
}

/** The code's colors, readable on the editor's dark background (taken from its own palette). */
const DARK_CODE = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], color: '#c792ea' },
  { tag: [t.string, t.special(t.string), t.regexp], color: '#a7f070' },
  { tag: [t.number, t.bool, t.null, t.atom], color: '#ef7d57' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#6e6e80' },
  { tag: [t.className, t.typeName, t.namespace], color: '#ffcd75' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#73eff7' },
  { tag: [t.definition(t.variableName), t.definition(t.propertyName)], color: '#e8e8ee' },
  { tag: [t.variableName, t.propertyName, t.self], color: '#e8e8ee' },
  { tag: [t.operator, t.punctuation, t.bracket], color: '#94b0c2' },
])

/** ⌘-click on a name jumps to where it is declared, as F12 does (in place of CodeMirror's extra cursor). */
const clickToDefinition = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY })
    if (pos === null) return false
    e.preventDefault()
    view.dispatch({ selection: { anchor: pos } })
    jumpToDefinition(view)
    return true
  },
})

/**
 * With ⌘ held, the name under the pointer is underlined, with a pointer cursor, when the
 * language server knows where it is declared: what a ⌘-click would jump to.
 */
const setJumpable = StateEffect.define<{ from: number; to: number } | null>()
const JUMPABLE = Decoration.mark({ class: 'cm-jumpable' })

const jumpableMark = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    for (const e of tr.effects) if (e.is(setJumpable)) return e.value ? Decoration.set([JUMPABLE.range(e.value.from, e.value.to)]) : Decoration.none
    return tr.docChanged ? Decoration.none : marks
  },
  provide: (f) => EditorView.decorations.from(f),
})

const jumpable: Extension = [
  jumpableMark,
  ViewPlugin.fromClass(class {
    /** The name asked about last (its start), so moving over it asks once. */
    private asked = -1
    private readonly onKey = (e: KeyboardEvent) => {
      if (e.key === 'Meta' || e.key === 'Control') this.check(this.last, e.type === 'keydown')
    }
    /** The last pointer move over the code: ⌘ pressed without moving still asks about it. */
    last: MouseEvent | null = null

    constructor(private readonly view: EditorView) {
      window.addEventListener('keydown', this.onKey)
      window.addEventListener('keyup', this.onKey)
    }

    update(u: ViewUpdate) {
      if (u.docChanged) this.asked = -1
    }

    /** Called on every pointer move over the code, and when ⌘ goes down or up. */
    check(e: MouseEvent | null, held: boolean) {
      const word = e && held ? this.wordAt(e) : null
      if (!word) {
        this.asked = -1
        if (this.view.state.field(jumpableMark).size) this.view.dispatch({ effects: setJumpable.of(null) })
        return
      }
      if (word.from === this.asked) return
      this.asked = word.from
      this.view.dispatch({ effects: setJumpable.of(null) })
      const plugin = LSPPlugin.get(this.view)
      if (!plugin) return
      plugin.client.sync()
      plugin.client
        .request<unknown, unknown>('textDocument/definition', { textDocument: { uri: plugin.uri }, position: plugin.toPosition(word.from) })
        .then((found) => {
          const known = Array.isArray(found) ? found.length > 0 : !!found
          // Still the name under the pointer, ⌘ still held.
          if (known && this.asked === word.from) this.view.dispatch({ effects: setJumpable.of(word) })
        })
        .catch(() => {})
    }

    /** The name under the pointer (a variable, a property, a type: never a keyword), or null. */
    private wordAt(e: MouseEvent) {
      const pos = this.view.posAtCoords({ x: e.clientX, y: e.clientY })
      if (pos === null) return null
      const node = syntaxTree(this.view.state).resolveInner(pos, 1)
      if (!/(Name|Definition)$/.test(node.name)) return null
      return { from: node.from, to: node.to }
    }

    move(e: MouseEvent) {
      this.last = e
      this.check(e, e.metaKey || e.ctrlKey)
    }

    destroy() {
      window.removeEventListener('keydown', this.onKey)
      window.removeEventListener('keyup', this.onKey)
    }
  }, {
    eventHandlers: {
      mousemove(e) {
        this.move(e)
      },
      mouseleave() {
        this.last = null
        this.check(null, false)
      },
    },
  }),
]

/** A transaction that came from disk (another app, or a file step): not an edit to save. */
const fromDisk = Annotation.define<boolean>()

/** The smallest change turning `doc` into `text`: what is the same at both ends stays (and the cursor with it). */
function minimalChange(doc: Text, text: string): { from: number; to: number; insert: string } | null {
  const old = doc.toString()
  if (old === text) return null
  let start = 0
  while (start < old.length && start < text.length && old[start] === text[start]) start++
  let end = 0
  while (end < old.length - start && end < text.length - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++
  return { from: start, to: old.length - end, insert: text.slice(start, text.length - end) }
}

/** Diagnostics pulled from the language server (TypeScript 7 answers `textDocument/diagnostic`). */
const pullDiagnostics = linter(async (view) => {
  const plugin = LSPPlugin.get(view)
  if (!plugin || view.state.readOnly) return []
  plugin.client.sync()
  try {
    const result = await plugin.client.request<unknown, { items?: { range: { start: Pos; end: Pos }; severity?: number; message: string }[] }>('textDocument/diagnostic', { textDocument: { uri: plugin.uri } })
    const doc = view.state.doc
    return (result?.items ?? []).map((d): Diagnostic => {
      const from = Math.min(doc.length, plugin.fromPosition(d.range.start, doc))
      return { from, to: Math.max(from, Math.min(doc.length, plugin.fromPosition(d.range.end, doc))), severity: d.severity === 1 || !d.severity ? 'error' : d.severity === 2 ? 'warning' : 'info', message: d.message }
    })
  } catch {
    return []
  }
}, { delay: 300 })

interface Pos {
  line: number
  character: number
}
interface TextEdit {
  range: { start: Pos; end: Pos }
  newText: string
}
interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>
  documentChanges?: ({ textDocument: { uri: string }; edits: TextEdit[] } | { kind: string })[]
}

/** The LSP position (line, UTF-16 character, from 0) of an offset. */
function positionAt(text: string, offset: number): Pos {
  const before = text.slice(0, offset).split('\n')
  return { line: before.length - 1, character: before[before.length - 1].length }
}

/** Applies LSP text edits to a text (from the last to the first, so offsets stay right). */
export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const lines = text.split('\n')
  const offset = (p: Pos) => {
    let o = 0
    for (let i = 0; i < p.line && i < lines.length; i++) o += lines[i].length + 1
    return o + p.character
  }
  const sorted = [...edits].map((e) => ({ from: offset(e.range.start), to: offset(e.range.end), text: e.newText })).sort((a, b) => b.from - a.from || b.to - a.to)
  let out = text
  for (const e of sorted) out = out.slice(0, e.from) + e.text + out.slice(e.to)
  return out
}
