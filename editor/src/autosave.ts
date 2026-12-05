// Saving, the same on every page: an edit is saved a moment after the last one (right away
// when the page is hidden, or with ⌘S), one save after the other. The page shows how far it
// is (`status`), and closing the window asks first while anything is not saved.
//
// What a page saves goes by a key: a sprite, a map, a sound… Another app may change a key's
// files while the page is open (an AI, git, the editor in another window). Then:
// - `changed`: the page reads the key again and shows it, once nobody is editing or saving it.
// - A save of a key that changed on disk since the page read it is refused (storage.ts):
//   the page reads it again then too. The files on disk win, and the change refused is kept
//   as one step of undo: undoing it brings it back, and saves it over what was there.
// Either way, what another app wrote is never written over by a version that did not see it.

import { toast } from './dialog'
import { ChangedOnDisk } from './storage'

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error'

/** Shows a page's save status in its bar. */
export function showSaveStatus(el: HTMLElement, s: SaveStatus) {
  el.dataset.status = s
  el.textContent = { saved: 'Saved', pending: 'Edited', saving: 'Saving…', error: 'Error' }[s]
}

/** How long after the last edit it is saved. */
const SAVE_MS = 400
/** How long after a change on disk it is read again: a sprite's PNG and JSON come apart. */
const SETTLE_MS = 50

/** What a page tells its autosave. */
export interface Saving {
  /** Takes what `key` saves, as it is now; returns what writes it (null: nothing to write). */
  save(key: string): (() => Promise<void>) | null
  /**
   * Reads `key` from the game folder again and shows it when it is new: one step of undo.
   * `refused`: its save was just refused, and the change undone is that one (the page says
   * so). Returns false when it cannot be shown now (a stroke going on, or an edit waiting to
   * be saved): it is asked again later.
   */
  reload(key: string, refused: boolean): Promise<boolean>
  status(s: SaveStatus): void
}

export class Autosave {
  /** Every page's: what syncing asks before it reads the files (see `anyFailed`). */
  private static readonly all = new Set<Autosave>()

  /** Did a page's last save fail (what is on this device is not what it shows)? */
  static anyFailed() {
    return [...Autosave.all].some((a) => a.status === 'error')
  }

  status: SaveStatus = 'saved'
  private readonly pending = new Set<string>()
  private readonly saving = new Set<string>()
  /** Changed on disk, not read again yet. */
  private readonly outdated = new Set<string>()
  private timer = 0
  private checkTimer = 0
  private chain: Promise<void> = Promise.resolve()
  /** The page has read what it shows (see `start`). */
  private started = false

  constructor(private readonly page: Saving) {
    Autosave.all.add(this)
    window.addEventListener('beforeunload', (e) => {
      if (this.busy) e.preventDefault()
    })
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void this.flush()
    })
  }

  /** Something is not saved yet. */
  get busy() {
    return this.pending.size > 0 || this.saving.size > 0
  }

  /** `key` waits to be saved, or is being saved. */
  waiting(key: string) {
    return this.pending.has(key) || this.saving.has(key)
  }

  /** `key` was edited: it is saved soon. */
  edited(key: string) {
    this.pending.add(key)
    this.set('pending')
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.flush(), SAVE_MS)
  }

  /** `key` is gone (deleted, renamed): nothing of it is saved any more. */
  drop(key: string) {
    this.pending.delete(key)
    this.outdated.delete(key)
    if (!this.pending.size && this.status === 'pending') {
      clearTimeout(this.timer)
      this.set('saved')
    }
  }

  /** `key`'s files changed on disk: read again as soon as it is neither edited nor saved. */
  changed(key: string) {
    this.outdated.add(key)
    this.check(SETTLE_MS)
  }

  /** The page has read what it shows: the changes heard while it read are read again now.
   * (It listens before reading, so that none is missed in between.) */
  start() {
    this.started = true
    this.check(0)
  }

  /** Saves what is pending, right away; resolves once everything asked so far is saved. */
  flush(): Promise<void> {
    clearTimeout(this.timer)
    if (!this.pending.size) return this.chain
    const keys = [...this.pending]
    this.pending.clear()
    const writes = keys.map((key) => [key, this.page.save(key)] as const)
    for (const key of keys) this.saving.add(key)
    this.set('saving')
    this.chain = this.chain.then(async () => {
      const refused: string[] = []
      let error: Error | null = null
      for (const [key, write] of writes) {
        try {
          await write?.()
        } catch (err) {
          if (err instanceof ChangedOnDisk) refused.push(key)
          else {
            this.pending.add(key)
            error = err as Error
          }
        }
        this.saving.delete(key)
      }
      for (const key of refused) {
        // The page shows the files on disk now: what was edited since is in its undo too.
        if (await this.reload(key, true)) {
          this.pending.delete(key)
          this.outdated.delete(key)
        } else this.outdated.add(key)
      }
      if (error) {
        this.set('error')
        toast(`Could not save: ${error.message}`)
      } else this.set(this.pending.size ? 'pending' : 'saved')
      if (this.outdated.size) this.check(SETTLE_MS)
    })
    return this.chain
  }

  /** Reads again, after `delay`, the keys changed on disk that nobody edits or saves now. */
  private check(delay: number) {
    if (!this.started) return
    clearTimeout(this.checkTimer)
    this.checkTimer = window.setTimeout(() => {
      const keys = [...this.outdated].filter((key) => !this.waiting(key))
      for (const key of keys) this.outdated.delete(key)
      if (!keys.length) return
      this.chain = this.chain.then(async () => {
        for (const key of keys) if (!(await this.reload(key, false))) this.outdated.add(key)
        if (this.outdated.size) this.check(SAVE_MS)
      })
    }, delay)
  }

  /** The page's reload; a file it cannot read is said, and not asked again. */
  private async reload(key: string, refused: boolean) {
    try {
      return await this.page.reload(key, refused)
    } catch (err) {
      toast(`Could not read ${key} again: ${(err as Error).message}`)
      return true
    }
  }

  private set(s: SaveStatus) {
    this.status = s
    this.page.status(s)
  }
}
