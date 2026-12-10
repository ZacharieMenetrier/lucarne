// What the pages share: playing the game, syncing it with GitHub, and saving every page
// before either (the game plays the files, and sync reads them). Each page registers its
// save with `onSave`, and puts `barEnd()` at the end of its bar.

import { Autosave } from './autosave'
import { h, openDialog, toast } from './dialog'
import { describeGroup, isConfigured, loadSettings, syncWithGitHub, type Conflict, type Side } from './github'
import { icon } from './icons'
import { Player } from './play/play'
import type { Project } from './project'

/** A message left by a sync that reloaded the page, shown once it is back. */
const SYNC_NOTE = 'lucarne.sync-note'

export class Session {
  readonly player: Player
  /** Each page's save, in the order the pages registered. */
  private readonly saves: (() => Promise<void>)[] = []
  private readonly syncButtons: HTMLElement[] = []
  private syncing = false

  constructor(readonly project: Project) {
    this.player = new Player(project, () => this.saveAll())
    try {
      const note = sessionStorage.getItem(SYNC_NOTE)
      if (note) {
        sessionStorage.removeItem(SYNC_NOTE)
        setTimeout(() => toast(note), 300)
      }
    } catch {}
  }

  /** A page's save (what it has not saved yet, and stopping what it plays): run before the
   * game plays or syncs, every page's and not only the one shown. */
  onSave(save: () => Promise<void>) {
    this.saves.push(save)
  }

  async saveAll() {
    for (const save of this.saves) await save()
  }

  /** Saves everything, then plays the game (with that seed, when given). */
  play(options: { seed?: number } = {}) {
    void this.player.play(options)
  }

  /** The end of a page's bar: Sync (without the server, once set up) and Play. Every page has
   * them, so syncing never needs another page. */
  barEnd(): HTMLElement[] {
    const sync = h('button', { type: 'button', className: 'icon sync', title: 'Sync with GitHub', 'aria-label': 'Sync with GitHub', html: icon('sync'), onclick: () => void this.sync() })
    this.syncButtons.push(sync)
    this.refreshSync()
    const play = h('button', { type: 'button', className: 'run-game', title: 'Play the game (⌘↵)', html: `${icon('play')}<span>Play</span>`, onclick: () => this.play() })
    return [sync, play]
  }

  /** The sync buttons show when sync is set up and the editor saves to the browser (without the server). */
  refreshSync() {
    const hidden = this.project.storage.kind !== 'opfs' || !isConfigured(loadSettings())
    for (const button of this.syncButtons) button.hidden = hidden
  }

  async sync() {
    const settings = loadSettings()
    if (this.syncing || !isConfigured(settings)) return
    this.syncing = true
    const message = h('p', {}, 'Saving…')
    const progress = h('dialog', { className: 'progress-dialog' }, h('h2', {}, 'Syncing with GitHub'), message)
    // Not dismissable: the files must not change while syncing.
    progress.addEventListener('cancel', (e) => e.preventDefault())
    document.body.append(progress)
    progress.showModal()
    let result: Awaited<ReturnType<typeof syncWithGitHub>> = null
    try {
      await this.saveAll()
      if (Autosave.anyFailed()) throw new Error('Some changes could not be saved on this device.')
      result = await syncWithGitHub(
        this.project.storage,
        settings,
        async (conflicts) => {
          progress.close()
          const choices = await resolveConflicts(conflicts)
          if (choices) progress.showModal()
          return choices
        },
        (m) => (message.textContent = m),
      )
    } catch (err) {
      progress.close()
      progress.remove()
      this.syncing = false
      await openDialog('Sync failed', h('p', {}, (err as Error).message), [{ label: 'OK', value: 'ok', kind: 'primary' }])
      return
    }
    progress.close()
    progress.remove()
    this.syncing = false
    if (!result) return toast('Sync canceled')

    const parts = [
      result.pulled ? `${result.pulled} file${result.pulled > 1 ? 's' : ''} received` : '',
      result.pushed ? `${result.pushed} file${result.pushed > 1 ? 's' : ''} sent` : '',
    ].filter(Boolean)
    const note = parts.length ? `Synced: ${parts.join(', ')}` : 'Already up to date'
    if (result.pulled) {
      // Files changed under the editor: start again from them.
      try {
        sessionStorage.setItem(SYNC_NOTE, note)
      } catch {}
      location.reload()
    } else toast(note)
  }
}

/** Asks which side wins for each file (or sprite) changed both here and on GitHub. */
async function resolveConflicts(conflicts: Conflict[]): Promise<Map<string, Side> | null> {
  const choices = new Map<string, Side>()
  const list = h('div', { className: 'conflicts' })
  for (const c of conflicts) {
    const fresh = c.files.every((f) => !f.base)
    const what = fresh
      ? 'Added here and on GitHub'
      : c.files.some((f) => !f.local)
        ? 'Deleted here, changed on GitHub'
        : c.files.some((f) => !f.remote)
          ? 'Changed here, deleted on GitHub'
          : 'Changed here and on GitHub'
    // Never synced: GitHub's copy is most likely the real one.
    choices.set(c.group, fresh ? 'remote' : 'local')
    const option = (side: Side, label: string) =>
      h('label', {},
        h('input', {
          type: 'radio',
          name: `conflict-${c.group}`,
          checked: choices.get(c.group) === side,
          onchange: () => choices.set(c.group, side),
        }),
        label)
    const { name, kind } = describeGroup(c.group)
    list.append(
      h('div', { className: 'conflict' },
        h('div', { className: 'conflict-name' }, name, h('small', {}, `${kind ? `${kind} · ` : ''}${what}`)),
        h('div', { className: 'segmented' }, option('local', 'This device'), option('remote', 'GitHub'))),
    )
  }
  const body = h('div', { className: 'fields' },
    h('p', { className: 'muted' }, 'These changed on this device and on GitHub since the last sync. Pick the version to keep; the other one is replaced (GitHub keeps every committed version in its history).'),
    list,
  )
  const res = await openDialog('Sync conflicts', body, [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Sync', value: 'ok', kind: 'primary' },
  ], undefined, 'conflict-dialog')
  return res === 'ok' ? choices : null
}
