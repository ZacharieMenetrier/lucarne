// The songs of the Music page, or the sounds of the Sounds page: what the page has of its folder,
// and all that is done to one as a file. Read, saved a moment after an edit, read again when
// another app changes it, made, renamed, duplicated and deleted, from the page's list
// (grouplist.ts). What one is and how it shows is its page's (ThingsPage).

import { Autosave, showSaveStatus } from './autosave'
import { attempt, toast } from './dialog'
import { keep, readKept } from './kept'
import type { Project, ThingFiles } from './project'

/** What a page's editor (music/music.ts, sounds/sfx.ts) does with the thing it has open. */
interface ThingEditor<T> {
  readonly name: string | null
  /** A change is going on: the thing must not change under it. */
  readonly busy: boolean
  renamed(from: string, to: string): void
  /** Forgets the undo of one deleted. */
  forget(name: string): void
  /** `own`, the very one the page has as `name`, becomes `next`: one step of undo. */
  reloaded(name: string, own: T, next: T): void
}

interface ThingsPage {
  /** Opens one. */
  open(name: string): void
  /** The one open is gone: opens another, or nothing. */
  openFirst(): void
  /** The list changed: shows it. */
  show(): void
  /** One changed on disk, and is that now. */
  reread(name: string): void
}

export class PageThings<T extends object> {
  /** Each one, by name: the very object the page edits. */
  readonly all = new Map<string, T>()
  private readonly autosave: Autosave
  private readonly lastKey: string

  constructor(project: Project, private readonly files: ThingFiles<T>, private readonly editor: ThingEditor<T>, status: HTMLElement, private readonly page: ThingsPage) {
    this.lastKey = `lucarne:last-${files.kind}:${project.name}`
    this.autosave = new Autosave({
      save: (name) => {
        const thing = this.all.get(name)
        return thing ? () => files.save(name, thing) : null
      },
      reload: (name, refused) => this.reload(name, refused),
      status: (s) => showSaveStatus(status, s),
    })
    project.onChange((path) => {
      const file = project.kindOf(path)
      if (file?.kind === files.kind) this.autosave.changed(file.name)
    })
  }

  /** Reads them all, then follows the folder. */
  async load() {
    for (const [name, thing] of await this.files.loadAll()) {
      if (thing.value instanceof Error) toast(thing.value.message)
      else {
        this.all.set(name, thing.value)
        thing.hold()
      }
    }
    this.autosave.start()
  }

  /** The one open the last time, if it is still there. */
  get last(): string | null {
    const name = readKept(this.lastKey)
    return name && this.all.has(name) ? name : null
  }

  opened(name: string | null) {
    if (name) keep(this.lastKey, name)
  }

  /** `name` was edited: it is saved soon. */
  edited(name: string) {
    this.autosave.edited(name)
  }

  /** Saves those changed, right away. */
  flush() {
    return this.autosave.flush()
  }

  /** What the page's list does with them (see GroupListHost). */
  get inList() {
    const { kind, base } = this.files
    return {
      kind,
      base,
      names: () => this.all.keys(),
      rename: (from: string, to: string) => this.rename(from, to),
      duplicate: (from: string, to: string) => this.duplicate(from, to),
      remove: (name: string) => this.remove(name),
      flush: () => this.flush(),
    }
  }

  /** A new one, open. */
  async add(name: string, thing: T) {
    if (await attempt('create', () => this.files.save(name, thing))) this.openNew(name, thing)
  }

  private openNew(name: string, thing: T) {
    this.all.set(name, thing)
    this.page.open(name)
  }

  private async rename(from: string, to: string): Promise<boolean> {
    await this.flush()
    const thing = this.all.get(from)
    if (!thing || !(await attempt('rename', () => this.files.rename(from, to, thing)))) return false
    this.all.delete(from)
    this.all.set(to, thing)
    this.editor.renamed(from, to)
    if (this.editor.name === to) this.page.open(to)
    else this.page.show()
    return true
  }

  private async duplicate(from: string, to: string): Promise<boolean> {
    await this.flush()
    const thing = structuredClone(this.all.get(from))
    if (!thing || !(await attempt('duplicate', () => this.files.copy(from, to, thing)))) return false
    this.openNew(to, thing)
    return true
  }

  private async remove(name: string): Promise<boolean> {
    this.autosave.drop(name)
    if (!(await attempt('delete', () => this.files.delete(name)))) return false
    this.gone(name)
    this.page.show()
    return true
  }

  private gone(name: string) {
    this.all.delete(name)
    this.editor.forget(name)
    if (this.editor.name === name) this.page.openFirst()
  }

  /** Reads one again (see `Saving.reload`): it may have come, gone, or changed. */
  private async reload(name: string, refused: boolean) {
    const loaded = await this.files.load(name)
    if (this.editor.busy || (!refused && this.autosave.waiting(name))) return false
    if (loaded.same) return true
    const next = loaded.value
    const own = this.all.get(name)
    // A file that cannot be read keeps the editor's version, which its next save writes.
    if (next instanceof Error) toast(`${next.message} The editor keeps its version.`)
    else if (next === null) {
      if (own) this.gone(name)
    } else if (own) {
      this.editor.reloaded(name, own, next)
      this.page.reread(name)
    } else this.all.set(name, next)
    loaded.hold()
    if (refused && !(next instanceof Error)) toast(`The ${this.files.kind} “${name}” changed on disk while you edited it: it is as on disk now. Undo (⌘Z) to bring your change back.`)
    this.page.show()
    return true
  }
}
