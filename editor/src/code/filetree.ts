// The files of the Code page, a tree of folders (tree.ts): what its rows are, their menus, and
// where a file may go. The folder says what the file is (actors/ makes an actor), and folders
// typed with "/" are made. What happens to the files is the page's (FileTreeHost).

import { CODE_DIR, RENDER_FILE, isInCode } from '../../../server/layout.mjs'
import { h } from '../dialog'
import type { MenuAction } from '../menu'
import { DELETE_KEY, RENAME_KEY, Tree, type TreeItem } from '../tree'
import { codeTree, droppedIn, outermost, parentOf, pathError, takenOver, typedPath, type CodeFile, type CodeFolder } from './code'

export interface FileTreeHost {
  /** Shows a file; `write`: the keyboard goes to its code. */
  open(path: string, write: boolean): void
  /** Makes a file or a folder (and the folders it is in); `write`: a file is opened, to write in. */
  create(path: string, isFolder: boolean, write: boolean): void
  /** Moves or renames files and folders, from → to. */
  move(moves: ReadonlyMap<string, string>): void
  remove(paths: string[]): void
  undo(again: boolean): void
  /** How many errors a file has, or the files of a folder. */
  errorsIn(path: string): number
}

/** Never the folders at the top, the engine's own places, nor the engine's files. */
const canAct = (path: string) => isInCode(path) || path === RENDER_FILE

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export class FileTree {
  readonly root = h('aside', { className: 'side-list', 'aria-label': 'Files' })
  private readonly tree: Tree
  /** What there is. */
  private has: { files: string[]; folders: string[] } = { files: [], folders: [] }

  constructor(private readonly host: FileTreeHost, closedKey: string) {
    this.tree = new Tree(this.root, {
      title: 'Files',
      makes: (into) => this.makes(into),
      kept: closedKey,
    }, {
      open: (path, go) => host.open(path, go),
      menu: (path) => this.menu(path),
      rename: (path) => this.rename(path),
      remove: (paths) => this.remove(paths),
      undo: (again) => host.undo(again),
      dragged: (path) => (isInCode(path) ? this.actedOn(path).filter(isInCode) : []),
      ghost: (paths) => [paths.length > 1 ? `${paths.length} items` : nameOf(paths[0])],
      drop: (paths, into) => {
        if (into === null) return null
        const to = paths.map((p) => [p, droppedIn(p, into)] as const)
        const moves = new Map(to.filter((m): m is readonly [string, string] => m[1] !== null))
        // Those there already stay; one that cannot go there holds the others back.
        return moves.size && !to.some(([p, t]) => t === null && parentOf(p) !== into) ? () => host.move(moves) : null
      },
    })
  }

  /** Shows these files and folders, and their errors. While a name is typed, once it is done. */
  show(files: Iterable<string>, folders: Iterable<string>) {
    this.has = { files: [...files], folders: [...folders] }
    const root = codeTree(this.has.files, this.has.folders)
    this.tree.show([...root.folders.map((f) => this.folderItem(f)), ...root.files.map((f) => this.fileItem(f))])
  }

  /** Selects these files and folders, and brings the first into view. */
  select(paths: readonly string[]) {
    this.tree.select(paths)
  }

  /** The keyboard on the list: ⌘Z there undoes what was done in it. */
  focus() {
    this.tree.focus()
  }

  /** The files in sight, from top to bottom. */
  inSight(): string[] {
    return this.tree.inSight().filter((p) => !this.tree.isFolder(p))
  }

  /** A folder moved: closed, it stays so where it is now. */
  followed(from: string, to: string) {
    this.tree.renamed((dir) => (dir === from || dir.startsWith(`${from}/`) ? to + dir.slice(from.length) : dir))
  }

  private folderItem(f: CodeFolder): TreeItem {
    const holds = [...f.folders.map((c) => this.folderItem(c)), ...f.files.map((c) => this.fileItem(c))]
    return { key: f.dir, name: f.name, holds, menu: true, ...this.errors(f.dir) }
  }

  private fileItem({ name, path, base }: CodeFile): TreeItem {
    // The engine's files have no menu: there is nothing to do to them.
    return { key: path, name, menu: canAct(path), ...this.errors(path, base) }
  }

  /** Whether a file is the engine's, and its errors; a folder says those of the files it hides, closed only (style.css). */
  private errors(path: string, base = false): Pick<TreeItem, 'says' | 'after'> {
    const errors = this.host.errorsIn(path)
    return {
      says: `${base} ${errors}`,
      after: () => [
        ...(base ? [h('span', { className: 'code-base' }, 'base')] : []),
        ...(errors ? [h('span', { className: 'code-count', title: `${errors} error${errors === 1 ? '' : 's'}` }, String(errors))] : []),
      ],
    }
  }

  private actedOn(path: string): string[] {
    return outermost(this.tree.actedOn(path)).filter(canAct)
  }

  private remove(paths: string[]) {
    const on = outermost(paths).filter(canAct)
    if (on.length) this.host.remove(on)
  }

  private makes(into: string | null): MenuAction[] {
    return [
      { label: 'New File…', run: () => this.nameNew(false, into) },
      { label: 'New Folder…', run: () => this.nameNew(true, into) },
    ]
  }

  private menu(path: string | null): MenuAction[] {
    const on = path === null ? [] : this.actedOn(path)
    // A game's copy of the engine's drawing is given up, not lost: the engine's comes back.
    const revert = on.length === 1 && takenOver(on[0])
    const inFolder = path !== null && this.tree.isFolder(path)
    return [
      ...(path === null || inFolder
        ? this.makes(path)
        : []),
      ...(on.length === 1 && isInCode(on[0]) ? [{ label: 'Rename…', key: RENAME_KEY, separated: inFolder, run: () => this.rename(on[0]) }] : []),
      ...(on.length ? [{ label: revert ? 'Revert' : on.length > 1 ? `Delete ${on.length} items` : 'Delete', key: DELETE_KEY, danger: true, run: () => this.host.remove(on) }] : []),
    ]
  }

  /** Opens the field of a new file or folder, in the folder `where` (or that file's): the one selected, if not said. */
  nameNew(isFolder: boolean, where: string | null = null) {
    const dir = this.tree.folderFor(where) ?? CODE_DIR
    const path = (typed: string) => typedPath(dir, typed, isFolder)
    this.tree.nameNew(dir, isFolder, {
      label: isFolder ? 'Name of the folder' : 'Name of the file',
      error: (typed) => pathError(path(typed), isFolder, this.has),
      done: (typed, byKey) => typed && this.host.create(path(typed), isFolder, byKey),
    })
  }

  private rename(current: string) {
    if (!isInCode(current)) return
    const isFolder = this.tree.isFolder(current)
    const path = (typed: string) => typedPath(parentOf(current), typed, isFolder, current)
    this.tree.rename(current, {
      label: `New name of ${nameOf(current)}`,
      error: (typed) => pathError(path(typed), isFolder, this.has, current),
      done: (typed) => typed && path(typed) !== current && this.host.move(new Map([[current, path(typed)]])),
    })
  }
}
