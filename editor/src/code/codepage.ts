// The Code page (Mac only): the game's code, written inside the editor, with TypeScript 7's own
// language server (server/lsp.mjs): the same compiler that blocks Play, so the page and the
// build never disagree.
//
// On the right, the files: services/, actors/ and code/, each group under its tab, with a New
// button; and, under Render, the pipeline (render.ts), the base shaders and the game's own
// (shaders/). The pipeline and the base shaders are the engine's until made the game's: its file
// is shown read only, under a bar whose button copies it into the game, and the copy's "Revert"
// deletes it. A shader is colored as GLSL (glsl.ts) and nothing more: the language server
// reads TypeScript, and a shader's errors are the build's (server/shaders.mjs) and Play's. In the middle, the
// open file (CodeMirror), above it how the build is (Building…, Ready, or how many errors),
// under it the errors: the build's, the rules' (server/rules.mjs) and tsc's, each a link to its
// place. Each file keeps its own undo while the editor is open; creating, renaming and deleting
// files are undone from the list (⌘Z there).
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
import { className, NAME_RE, NAME_RULE } from '../../../server/names.mjs'
import { SHADERS_DIR } from '../../../server/layout.mjs'
import { versionOf } from '../../../server/version.mjs'
import { actorOfFile, CODE_GROUPS, DRAWING, drawingLists, engineFile, fileLabel, fileUri, groupOf, isCodeFile, newFileText, pathInRoot, shaderNameError, takenOver, type DrawingRow } from './code'
import { setOpenCode } from './codelinks'
import { glsl } from './glsl'
import { askName, confirmDialog, h, openDialog, textField, toast } from '../dialog'
import { icon } from '../icons'
import { dockNew } from '../listnew'
import { createActionsMenu, createEditorSwitch, createMenu, goTo, onPage } from '../menu'
import type { TypeError as GameError } from '../play/play'
import type { Project } from '../project'
import { submitToStore } from '../store/submit'
import type { Session } from '../session'
import { ChangedOnDisk, readText, type Storage } from '../storage'
import type { WorldPage } from '../world/worldpage'

/** How long after the last keystroke a file is saved, as everything else (see autosave.ts). */
const SAVE_MS = 400
const LSP_EVENT = 'lucarne:lsp'
const encoder = new TextEncoder()

/** What the button under a group's list makes. */
function newLabel(dir: string): string {
  if (dir === 'code') return 'New file in code/'
  return `New ${dir === DRAWING ? 'shader' : dir === 'actors' ? 'actor' : 'service'}`
}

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

/** A file operation, for the list's undo: what each file held before and after (null: none). */
interface FileStep {
  label: string
  before: Map<string, string | null>
  after: Map<string, string | null>
  /** An actor renamed in the maps. */
  actor?: { from: string; to: string }
}

export class CodePage {
  readonly root: HTMLElement
  private readonly list = h('div', { className: 'image-list' })
  /** The tabs over the list, as the Pixels page's: one group of files at a time. */
  private readonly tabs = CODE_GROUPS.map((g) => h('button', { type: 'button', role: 'tab', onclick: () => this.showTab(g.id) }, g.label))
  private readonly newButton = h('button', { type: 'button', className: 'list-new', onclick: () => void this.create(this.tab) })
  /** How the build is, in the top bar where the other pages say "Saved". */
  private readonly status = h('span', { className: 'save-status', 'data-status': 'saving' }, 'Building…')
  private readonly errorsPanel = h('div', { className: 'code-errors', hidden: true })
  private readonly host = h('div', { className: 'code-host', hidden: true })
  /** Over a file of the engine's drawing: whose it is, and the button that makes it the game's. */
  private readonly engineNote = h('span')
  private readonly engineBar = h('div', { className: 'code-engine', hidden: true }, this.engineNote, h('button', { type: 'button', onclick: () => void this.takeOver() }, 'Modify'))
  private readonly empty = h('div', { className: 'code-empty muted' }, 'Pick a file on the right, or make a new one under the list.')
  /** The group of files listed: it follows the file open. */
  private tab: string = CODE_GROUPS[0].id
  /** Every error, the build's and tsc's, with its place when it has one. */
  private problems: GameError[] = []
  private view: EditorView | null = null
  private client: LSPClient | null = null
  /** The game folder's path on this computer: the language server's files are under it. */
  private rootPath = ''
  private files = new Map<string, Known>()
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
    this.root = h('div', { id: 'code-page' },
      h('header', { className: 'page-bar' }, createMenu(), createEditorSwitch(), h('span', { className: 'spacer' }), this.status, ...this.session.barEnd()),
      h('div', { className: 'code-body' },
        h('main', { className: 'code-main' }, this.engineBar, this.host, this.empty, this.errorsPanel),
        h('aside', { className: 'code-side', tabIndex: -1, onkeydown: (e: KeyboardEvent) => this.onListKey(e) },
          h('section', { className: 'code-files' },
            h('div', { className: 'tabs', role: 'tablist', 'aria-label': 'Files' }, ...this.tabs),
            this.list,
            this.newButton))))
    this.showTab(this.tab)
    document.body.append(this.root)
    dockNew(this.newButton, () => this.list)
    setOpenCode((path, line, col) => {
      goTo('code')
      void this.open(path, line, col)
    })
    session.onSave(() => this.flush())
    project.onChange((path) => {
      if (isCodeFile(path)) void this.changedOnDisk(path)
    })
    // ⌘S keeps the browser's save dialog away; ⌘P opens any file, from any page.
    window.addEventListener('keydown', (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      if (e.key === 's' && document.body.dataset.page === 'code') {
        e.preventDefault()
        void this.flush()
      } else if (e.key === 'p' && document.body.dataset.playing !== 'true') {
        e.preventDefault()
        void this.quickOpen()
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
        const first = [...this.files.keys()][0]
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

  private async refreshList() {
    const res = await fetch('/__lucarne/code', { cache: 'no-store' })
    const paths = res.ok ? ((await res.json()) as string[]) : []
    for (const p of paths) if (!this.files.has(p)) this.files.set(p, { path: p, base: null, state: null, dirty: false, timer: 0 })
    // The engine's files, read only, are not among them.
    for (const p of [...this.files.keys()]) if (isCodeFile(p) && !paths.includes(p) && !this.files.get(p)!.dirty) this.files.delete(p)
    this.renderList()
    await this.showInUse()
  }

  /**
   * A part of the drawing shown is the one the game draws with: the engine's file gives way to
   * the game's copy once there is one, and comes back when the copy is gone.
   */
  private async showInUse() {
    if (!this.shown) return
    const engine = engineFile(this.shown)
    if (engine && this.files.has(engine.path)) return void (await this.open(engine.path))
    const own = takenOver(this.shown)
    if (own && !this.files.has(this.shown)) {
      this.shown = null
      await this.open(own.engine)
    }
  }

  /** Lists one group of files, its tab lit; the button under the list makes a file of that group. */
  private showTab(dir: string) {
    this.tab = dir
    CODE_GROUPS.forEach((g, i) => {
      this.tabs[i].classList.toggle('active', g.id === dir)
      this.tabs[i].setAttribute('aria-selected', String(g.id === dir))
    })
    this.newButton.innerHTML = `${icon('add')}<span>${newLabel(dir)}</span>`
    this.renderList()
  }

  private renderList() {
    this.renderEngineBar()
    if (this.tab === DRAWING) {
      this.list.replaceChildren(...drawingLists([...this.files.keys()]).flatMap((s) => [h('h3', {}, s.title), ...s.rows.map((r) => this.row(r.path, r.owner))]))
      return
    }
    const paths = [...this.files.keys()].filter((p) => groupOf(p) === this.tab).sort()
    this.list.replaceChildren(...(paths.length
      ? paths.map((p) => this.row(p))
      : [h('p', { className: 'muted' }, 'None yet.')]))
  }

  private renderEngineBar() {
    const d = this.shown ? engineFile(this.shown) : undefined
    this.engineBar.hidden = !d || this.files.has(d.path)
    if (d) this.engineNote.textContent = `The base ${d.what}, read only.`
  }

  /** Copies the engine's file shown into the game, which draws with its copy from then on. */
  private async takeOver() {
    const d = this.shown ? engineFile(this.shown) : undefined
    if (!d || (await this.storage.read(d.path))) return
    const text = await readText(this.storage, d.engine)
    if (text === null) return
    await this.apply({ label: `Create ${d.path}`, before: new Map([[d.path, null]]), after: new Map([[d.path, text]]) })
  }

  /** A file's row, as the Pixels page's: its name (without .ts), whose it is, its errors, ⋮ on hover. */
  private row(path: string, owner: DrawingRow['owner'] = null) {
    const label = fileLabel(path)
    const menu = owner === 'base' ? null : createActionsMenu(`Options for ${label}`, [
      // A pipeline or a shader is known by its file name alone: renaming is the file's own business.
      ...(groupOf(path) === DRAWING ? [] : [{ label: 'Rename', run: () => void this.rename(path) }]),
      ...(!owner ? [{ label: 'Submit to Community…', run: () => submitToStore(path.replace(/\.[^.]+$/, '')) }] : []),
      { label: owner === 'custom' ? 'Revert' : 'Delete', run: () => void this.remove(path), danger: true },
    ])
    const errors = this.problems.filter((e) => e.file === path).length
    return h('div', { className: 'sprite-row' },
      h('button', { type: 'button', className: `sprite-item${path === this.shown ? ' active' : ''}`, onclick: () => void this.open(path) },
        h('span', { className: 'sprite-label' }, label),
        ...(owner ? [h('span', { className: `code-owner ${owner}` }, owner)] : []),
        ...(errors ? [h('span', { className: 'code-count', title: `${errors} error${errors === 1 ? '' : 's'}` }, String(errors))] : [])),
      ...(menu ? [menu.el] : []))
  }

  /** Opens a file of the game (a .ts of the code, or one of the engine's read only), at a place when given. */
  async open(path: string, line?: number, col?: number) {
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
    // The list shows the file's group, as the Pixels list follows the image drawn.
    const group = groupOf(path)
    if (group && group !== this.tab) this.showTab(group)
    else this.renderList()
    if (line) {
      const doc = this.view.state.doc
      const l = doc.line(Math.min(Math.max(1, line), doc.lines))
      const at = Math.min(l.to, l.from + Math.max(0, (col ?? 1) - 1))
      this.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    }
    this.view.focus()
  }

  private extensionsFor(path: string, readOnly: boolean): Extension[] {
    const shader = path.endsWith('.glsl')
    if (!shader) this.connect()
    const out: Extension[] = shader ? [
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
        toast(`${path} changed on disk while you typed: it is as on disk now. Undo (⌘Z) to bring your text back.`)
        await this.reload(path)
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
    await this.reload(path, bytes)
    void this.rebuild()
  }

  /**
   * Reads a file again and shows it in place: only what changed is replaced, so the cursor,
   * the selection and the scroll stay. One step of the file's undo: ⌘Z brings back what was there.
   */
  private async reload(path: string, bytes?: Uint8Array | null) {
    const k = this.files.get(path)
    if (!k) return
    bytes ??= await this.storage.read(path)
    if (!bytes) return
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
    }, h('span', { className: 'code-message' }, e.message), e.file ? h('span', { className: 'code-place' }, `${e.file}:${e.line}`) : '')))
  }

  // --- Creating, renaming, deleting ----------------------------------------------------

  private async askName(title: string, dir: string, current = ''): Promise<string | null> {
    if (dir === DRAWING) {
      const taken = (v: string) => this.files.has(`${SHADERS_DIR}/${v}.glsl`)
      return askName(title, current, 'Create', (v) => shaderNameError(v, taken), 'Name')
    }
    const named = dir !== 'code'
    const name = await askName(title, current, current ? 'Rename' : 'Create', (v) => {
      if (named) {
        if (!NAME_RE.test(v) || !/^[a-z]/.test(v)) return `Name: ${NAME_RULE}, starting with a letter (e.g. big-slime).`
        const taken = [...this.files.keys()].some((p) => p !== `${dir}/${current}.ts` && className(p.slice(dir.length + 1, -3)) === className(v) && p.startsWith(`${dir}/`))
        if (taken) return `Another file of ${dir}/ gives the class ${className(v)}.`
        return null
      }
      const parts = v.replace(/\.ts$/, '').split('/')
      if (!parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return 'A path of letters, digits, “-” and “_”, folders with “/” (e.g. ai/path).'
      if (this.files.has(`code/${parts.join('/')}.ts`) && `code/${parts.join('/')}` !== `code/${current}`) return 'A file with this path already exists.'
      return null
    }, named ? 'Name' : 'Path in code/')
    return name?.replace(/\.ts$/, '') ?? null
  }

  /** + in a group: a new file, with only what makes it valid. */
  private async create(dir: string) {
    const name = await this.askName(newLabel(dir), dir)
    if (!name) return
    const path = dir === DRAWING ? `${SHADERS_DIR}/${name}.glsl` : `${dir}/${name}.ts`
    const text = newFileText(path)
    await this.apply({ label: `Create ${path}`, before: new Map([[path, null]]), after: new Map([[path, text]]) })
    await this.open(path)
  }

  /**
   * Renames a file, and with it its class (actors/, services/), every import of it and every
   * use, through the language server, and an actor in every map that places it: one undo.
   */
  private async rename(path: string) {
    const dir = path.split('/')[0]
    const old = path.slice(dir.length + 1, -3)
    const name = await this.askName(`Rename ${path}`, dir, old)
    if (!name || name === old) return
    await this.flush()
    const to = `${dir}/${name}.ts`
    const edits = new Map<string, string>()
    // Each file as it was (for undo), and as the edits so far leave it.
    const original = async (p: string) => this.textOf(p) ?? (await readText(this.storage, p))
    const textOf = async (p: string) => edits.get(p) ?? (await original(p)) ?? ''
    this.connect()
    const client = this.client!
    try {
      // The imports first, while the file still has its old name.
      const importEdit = await client.request<unknown, WorkspaceEdit | null>('workspace/willRenameFiles', { files: [{ oldUri: this.uriOf(path), newUri: this.uriOf(to) }] })
      await this.collect(importEdit, edits, textOf)
      if (dir !== 'code') {
        const text = await textOf(path)
        const m = /export\s+default\s+class\s+([A-Za-z_$][\w$]*)/.exec(text)
        if (m) {
          const at = m.index + m[0].length - m[1].length
          const pos = positionAt(text, at)
          // The class's uses everywhere, as the language server finds them (on the file as saved).
          const classEdit = await client.request<unknown, WorkspaceEdit | null>('textDocument/rename', { textDocument: { uri: this.uriOf(path) }, position: pos, newName: className(name) })
          await this.collect(classEdit, edits, textOf)
        }
      }
    } catch (err) {
      toast(`The language server could not rename: ${(err as Error).message ?? err}. The file is renamed alone.`)
    }
    const before = new Map<string, string | null>()
    const after = new Map<string, string | null>()
    for (const [p, text] of edits) {
      if (p === path) continue
      before.set(p, await original(p))
      after.set(p, text)
    }
    before.set(path, await original(path))
    before.set(to, null)
    after.set(path, null)
    after.set(to, edits.get(path) ?? before.get(path)!)
    const actor = actorOfFile(path)
    await this.apply({ label: `Rename ${path}`, before, after, actor: actor ? { from: actor, to: name } : undefined })
    await this.open(to)
  }

  /** Applies a language server's WorkspaceEdit to the texts being changed. */
  private async collect(edit: WorkspaceEdit | null, texts: Map<string, string>, textOf: (p: string) => Promise<string>) {
    if (!edit) return
    const byUri = new Map<string, TextEdit[]>()
    for (const [uri, list] of Object.entries(edit.changes ?? {})) byUri.set(uri, [...(byUri.get(uri) ?? []), ...list])
    for (const d of edit.documentChanges ?? []) if ('textDocument' in d) byUri.set(d.textDocument.uri, [...(byUri.get(d.textDocument.uri) ?? []), ...d.edits])
    for (const [uri, list] of byUri) {
      const p = this.pathOf(uri)
      if (!p || !isCodeFile(p)) continue
      texts.set(p, applyEdits(await textOf(p), list))
    }
  }

  /** Deletes a file, asked first; an actor still placed says how many times (its places show red). */
  private async remove(path: string) {
    const actor = actorOfFile(path)
    const placed = actor ? this.world.placedCount(actor) : 0
    const message = placed
      ? `${path} is placed ${placed} time${placed === 1 ? '' : 's'} on the maps: those places show as red frames until removed. Undo (⌘Z in the list) brings the file back.`
      : `Undo (⌘Z in the list) brings it back.`
    const d = takenOver(path)
    const asked = d
      ? confirmDialog(`Revert the ${d.what}?`, `Your custom ${path} is deleted. Undo (⌘Z in the list) brings it back.`, 'Revert', true)
      : confirmDialog(`Delete ${path}?`, message, 'Delete', true)
    if (!(await asked)) return
    await this.flush()
    const text = this.textOf(path) ?? (await readText(this.storage, path))
    await this.apply({ label: `Delete ${path}`, before: new Map([[path, text]]), after: new Map([[path, null]]) })
  }

  /** Writes a file step (each file to its `after`), and keeps it for undo. */
  private async apply(step: FileStep, undoing = false) {
    for (const [p, text] of step.after) await this.writeFile(p, text)
    if (step.actor) this.world.renameActorEverywhere(step.actor.from, step.actor.to)
    if (!undoing) {
      this.steps.push(step)
      this.redos.length = 0
    }
    await this.refreshList()
    void this.rebuild()
  }

  private async writeFile(path: string, text: string | null) {
    const k = this.files.get(path)
    if (k) clearTimeout(k.timer)
    if (text === null) {
      await this.storage.remove(path)
      if (k) {
        this.files.delete(path)
        if (this.shown === path) {
          this.shown = null
          this.host.hidden = true
          this.empty.hidden = false
          // The engine's file shows in the place of the copy that is gone.
          const d = takenOver(path)
          if (d) await this.open(d.engine)
        }
      }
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

  /** ⌘Z and ⇧⌘Z in the file list: the file operations. */
  private onListKey(e: KeyboardEvent) {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return
    e.preventDefault()
    const from = e.shiftKey ? this.redos : this.steps
    const step = from.pop()
    if (!step) return
    const back: FileStep = e.shiftKey ? step : { label: step.label, before: step.after, after: step.before, actor: step.actor && { from: step.actor.to, to: step.actor.from } }
    ;(e.shiftKey ? this.steps : this.redos).push(step)
    void this.apply(back, true).then(() => toast(`${e.shiftKey ? 'Redone' : 'Undone'}: ${step.label}`))
  }

  /** ⌘P: any file, by name. */
  private async quickOpen() {
    if (!this.rootPath) return
    const input = textField({ placeholder: 'File name' })
    const results = h('div', { className: 'quick-open' })
    const matches = () => [...this.files.keys()].filter((p) => isCodeFile(p) && p.toLowerCase().includes(input.value.trim().toLowerCase())).sort()
    const render = () => results.replaceChildren(...matches().slice(0, 12).map((p) => h('div', {}, p)))
    input.addEventListener('input', render)
    render()
    const res = await openDialog('Open a file', h('div', { className: 'fields' }, input, results), [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Open', value: 'ok', kind: 'primary' },
    ], () => (matches().length ? null : 'No file has this name.'))
    if (res !== 'ok') return
    goTo('code')
    await this.open(matches()[0])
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
