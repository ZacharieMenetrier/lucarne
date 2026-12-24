// Syncing the game's editor files with a GitHub repository, through the
// GitHub API (no git on the device). Used without the local server, where the
// editor works from the browser's private storage.
//
// Sync is a three-way comparison per file: this device, GitHub, and the last
// synced version (its git blob hash, remembered on the device). A file changed
// on one side only follows that side; changed on both, the user picks.
//
// GitHub allows 5,000 REST requests an hour, and only 500 that create something (80 a
// minute), so a game of thousands of files cannot take a request per file each way:
// - GitHub's side is listed with one request (the tree, recursive).
// - Text files (JSON, game.js) come in batches of TEXT_BATCH through GraphQL, which counts
//   points per query, not per file. Images and recordings, which GraphQL does not give,
//   come one request each, only the ones that changed.
// - What goes to GitHub is one GraphQL mutation (createCommitOnBranch), the files in it:
//   one commit, one request (several only past COMMIT_BYTES).
// - The last sync remembers each file as it comes: a sync stopped by GitHub's limit goes on
//   where it stopped the next time.
// Archives (tarball, zipball) would be one request for everything, but their host sends no
// CORS headers: a browser cannot read them.

import type { Storage } from './storage'
import { EDITOR_FOLDERS, GAME_CODE_FILE, SPRITES_DIR, isEditorFile, withoutGroup, type EditorFolder } from '../../server/layout.mjs'

export interface GitHubSettings {
  token: string
  /** "owner/name" */
  repo: string
  branch: string
  /** Folder of the game inside the repository, "" for the root. */
  folder: string
}

/** Text files read in one GraphQL query: 100 small blobs stay well within its 10 s. */
const TEXT_BATCH = 100
/**
 * The most file content (base64) one commit sends. GitHub stops a request it works on for
 * more than 10 s: a first sync of a large game goes out in commits of this size, one after
 * the other. A usual sync is far under it, one commit.
 */
const COMMIT_BYTES = 8 * 1024 * 1024

const SETTINGS_KEY = 'lucarne.github'
const BASE_KEY = 'lucarne.github-sync'
const API = 'https://api.github.com'

export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

export function loadSettings(): GitHubSettings {
  const empty: GitHubSettings = { token: '', repo: '', branch: 'main', folder: '' }
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Partial<GitHubSettings> | null
    return { ...empty, ...raw }
  } catch {
    return empty
  }
}

export function saveSettings(s: GitHubSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s))
}

export function isConfigured(s: GitHubSettings) {
  return s.token !== '' && REPO_RE.test(s.repo) && s.branch !== ''
}

/** "art/game/" from " /art/game/ ", "" for the root. */
export function normalizeFolder(folder: string) {
  const parts = folder.split('/').map((p) => p.trim()).filter((p) => p !== '')
  return parts.length ? parts.join('/') + '/' : ''
}

/** The files the editor reads and writes, plus game.js (the code it plays) and the shaders
 * (which it plays too): the only ones that sync. The code game.js is built from is the Mac's, in git. */
export function isSyncedFile(path: string) {
  return path === GAME_CODE_FILE || isEditorFile(path)
}

/**
 * Files that belong together: a sprite's (a tileset's, a font's, an instrument's) files are one
 * choice in a conflict. "sprites/hero" for sprites/hero.png, the path itself for a file alone.
 */
export function groupOf(path: string) {
  const m = /^([^/]+)\/([^/.]+)\.[^/]+$/.exec(withoutGroup(path))
  return m && (EDITOR_FOLDERS[m[1] as EditorFolder]?.length ?? 0) > 1 ? `${m[1]}/${m[2]}` : path
}

/** What each folder holds, for a person reading a conflict. */
const KINDS: Record<EditorFolder, string> = {
  shaders: 'Shader',
  sprites: 'Sprite',
  tiles: 'Tileset',
  fonts: 'Font',
  maps: 'Map',
  instruments: 'Instrument',
  songs: 'Song',
  sounds: 'Sound',
}

/** A conflict's group ("sprites/hero", "maps/town", "palette.json"): its name, and what it is. */
export function describeGroup(group: string): { name: string; kind: string | null } {
  const m = /^([^/]+)\/([^/.]+)/.exec(group)
  const kind = m ? KINDS[m[1] as EditorFolder] : undefined
  return kind ? { name: m![2], kind } : { name: group, kind: null }
}

// ---------------------------------------------------------------------------
// Three-way comparison

export type Change = 'same' | 'pull' | 'push' | 'conflict'

/** Hashes (null: no file) on this device, on GitHub, and at the last sync. */
export function classify(local: string | null, remote: string | null, base: string | null): Change {
  if (local === remote) return 'same'
  if (local === base) return 'pull'
  if (remote === base) return 'push'
  return 'conflict'
}

// ---------------------------------------------------------------------------
// Last synced state, per target (repository, branch, folder)

interface SyncBase {
  target: string
  files: Record<string, string>
  time: number
}

function targetOf(s: GitHubSettings) {
  return `${s.repo.toLowerCase()}#${s.branch}#${normalizeFolder(s.folder)}`
}

function loadBase(s: GitHubSettings): SyncBase {
  const target = targetOf(s)
  try {
    const raw = JSON.parse(localStorage.getItem(BASE_KEY) ?? 'null') as SyncBase | null
    if (raw && raw.target === target) return raw
  } catch {}
  return { target, files: {}, time: 0 }
}

function saveBase(base: SyncBase) {
  localStorage.setItem(BASE_KEY, JSON.stringify(base))
}

/** When this device last synced with the configured target (0: never). */
export function lastSyncTime(s: GitHubSettings) {
  return loadBase(s).time
}

// ---------------------------------------------------------------------------
// GitHub API

export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function api<T>(s: GitHubSettings, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API}${path}`, {
      method,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${s.token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new GitHubError('Could not reach GitHub. Check the connection.', 0)
  }
  if (!res.ok) {
    let message = ''
    try {
      message = ((await res.json()) as { message?: string }).message ?? ''
    } catch {}
    if (res.status === 401) throw new GitHubError('GitHub refused the token (expired or wrong).', 401)
    if ((res.status === 403 || res.status === 429) && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after'))) {
      throw limitReached(res.headers)
    }
    throw new GitHubError(message || `GitHub error ${res.status}`, res.status)
  }
  return (await res.json()) as T
}

/** GitHub's hourly limit is reached: when to sync again, and that nothing is lost. */
function limitReached(headers: Headers) {
  const reset = Number(headers.get('x-ratelimit-reset'))
  const wait = Number(headers.get('retry-after'))
  const at = reset ? new Date(reset * 1000) : wait ? new Date(Date.now() + wait * 1000) : null
  const when = at ? ` at ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ' in an hour'
  return new GitHubError(`GitHub’s limit of requests is reached. Sync again${when}: it goes on where it stopped.`, 429)
}

/** A GraphQL query or mutation; its errors (sent with a 200) are thrown. */
async function graphql<T>(s: GitHubSettings, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await api<{ data?: T; errors?: { type?: string; message: string }[] }>(s, 'POST', '/graphql', { query, variables })
  const error = res.errors?.[0]
  if (error) {
    if (error.type === 'RATE_LIMITED') throw limitReached(new Headers())
    if (error.type === 'STALE_DATA') throw new GitHubError('GitHub changed during the sync. Sync again.', 422)
    throw new GitHubError(error.message, 0)
  }
  return res.data as T
}

/** Files GraphQL gives as text: the rest (images, recordings) are read as blobs. */
const isText = (path: string) => /\.(json|js|txt)$/.test(path)

const repoPath = (s: GitHubSettings) => `/repos/${s.repo}`
const branchRef = (s: GitHubSettings) => s.branch.split('/').map(encodeURIComponent).join('/')

/** Checks the token, the repository and the branch. Resolves with a short report. */
export async function testConnection(s: GitHubSettings): Promise<string> {
  let repo: { full_name: string; permissions?: { push?: boolean } }
  try {
    repo = await api(s, 'GET', repoPath(s))
  } catch (err) {
    if ((err as GitHubError).status === 404) {
      throw new GitHubError(`Repository ${s.repo} not found, or the token has no access to it.`, 404)
    }
    throw err
  }
  if (!repo.permissions?.push) {
    throw new GitHubError(`The token can read ${repo.full_name} but not write to it. Give it Contents: Read and write.`, 403)
  }
  try {
    await api(s, 'GET', `${repoPath(s)}/branches/${branchRef(s)}`)
  } catch (err) {
    if ((err as GitHubError).status === 404) throw new GitHubError(`Branch “${s.branch}” not found in ${repo.full_name}.`, 404)
    throw err
  }
  return `Connected to ${repo.full_name}, branch ${s.branch}.`
}

// ---------------------------------------------------------------------------
// Sync

export type Side = 'local' | 'remote'

export interface Conflict {
  /** "palette.json", "board.json" or "sprites/<name>". */
  group: string
  /** The conflicting files of the group, with their state on each side. */
  files: { path: string; local: boolean; remote: boolean; base: boolean }[]
}

export interface SyncResult {
  pulled: number
  pushed: number
}

interface Plan {
  path: string
  local: string | null
  remote: string | null
  base: string | null
  change: Change
}

/**
 * Syncs the editor files. `resolve` is asked to pick a side for each
 * conflicting group; it resolves with null to cancel the sync.
 */
export async function syncWithGitHub(
  storage: Storage,
  s: GitHubSettings,
  resolve: (conflicts: Conflict[]) => Promise<Map<string, Side> | null>,
  progress: (message: string) => void,
): Promise<SyncResult | null> {
  const prefix = normalizeFolder(s.folder)
  const base = loadBase(s)

  // GitHub's side.
  progress('Reading GitHub…')
  let ref: { object: { sha: string } }
  try {
    ref = await api(s, 'GET', `${repoPath(s)}/git/ref/heads/${branchRef(s)}`)
  } catch (err) {
    const status = (err as GitHubError).status
    if (status === 409) throw new GitHubError('The repository is empty. Add a first file on GitHub (a README is enough), then sync again.', 409)
    if (status === 404) throw new GitHubError(`Branch “${s.branch}” not found in ${s.repo}, or the token has no access to it.`, 404)
    throw err
  }
  const commitSha = ref.object.sha
  const commit = await api<{ tree: { sha: string } }>(s, 'GET', `${repoPath(s)}/git/commits/${commitSha}`)
  const tree = await api<{ truncated: boolean; tree: { path: string; type: string; sha: string }[] }>(
    s, 'GET', `${repoPath(s)}/git/trees/${commit.tree.sha}?recursive=1`,
  )
  if (tree.truncated) throw new GitHubError('The repository is too large to read in one go.', 0)
  const remote = new Map<string, string>()
  for (const e of tree.tree) {
    if (e.type !== 'blob' || !e.path.startsWith(prefix)) continue
    const rel = e.path.slice(prefix.length)
    if (isSyncedFile(rel)) remote.set(rel, e.sha)
  }

  // This device's side.
  progress('Reading this device…')
  const local = new Map<string, string>()
  const contents = new Map<string, Uint8Array>()
  const localPaths = [...(await storage.list(''))]
  for (const dir of Object.keys(EDITOR_FOLDERS)) localPaths.push(...(await storage.list(dir)).map((n) => `${dir}/${n}`))
  const synced = localPaths.filter(isSyncedFile)
  for (const path of synced) {
    const data = await storage.read(path)
    if (!data) continue
    contents.set(path, data)
    local.set(path, await gitBlobSha(data))
  }

  // Compare.
  const paths = new Set([...local.keys(), ...remote.keys(), ...Object.keys(base.files)])
  const plans: Plan[] = [...paths].sort().map((path) => {
    const l = local.get(path) ?? null
    const r = remote.get(path) ?? null
    const b = base.files[path] ?? null
    return { path, local: l, remote: r, base: b, change: classify(l, r, b) }
  })

  // Conflicts: one choice per group, applied to every differing file of the group
  // (a sprite's PNG and JSON must come from the same side).
  const conflictGroups = new Map<string, Conflict>()
  for (const p of plans) {
    if (p.change !== 'conflict') continue
    const group = groupOf(p.path)
    const c = conflictGroups.get(group) ?? { group, files: [] }
    c.files.push({ path: p.path, local: p.local !== null, remote: p.remote !== null, base: p.base !== null })
    conflictGroups.set(group, c)
  }
  if (conflictGroups.size) {
    const choices = await resolve([...conflictGroups.values()])
    if (!choices) return null
    for (const p of plans) {
      const side = choices.get(groupOf(p.path))
      if (side && p.change !== 'same') p.change = side === 'local' ? 'push' : 'pull'
    }
  }

  const files = { ...base.files }
  const record = (path: string, sha: string | null) => {
    if (sha) files[path] = sha
    else delete files[path]
  }
  for (const p of plans) if (p.change === 'same') record(p.path, p.local)

  // Pull: GitHub → this device. Each file is remembered as it comes (saved now and then, and
  // when the sync stops): a sync stopped halfway goes on from there.
  const pulls = plans.filter((p) => p.change === 'pull')
  let done = 0
  const pulled = async (p: Plan, data: Uint8Array | null) => {
    if (data === null) await storage.remove(p.path)
    else await storage.write(p.path, data)
    record(p.path, p.remote)
    progress(`Downloading ${++done}/${pulls.length}…`)
    if (done % TEXT_BATCH === 0) saveBase({ target: base.target, files, time: base.time })
  }
  try {
    for (const p of pulls) if (p.remote === null) await pulled(p, null)
    const fetched = pulls.filter((p) => p.remote !== null)
    const texts = fetched.filter((p) => isText(p.path))
    const blobs = fetched.filter((p) => !isText(p.path))
    for (let i = 0; i < texts.length; i += TEXT_BATCH) {
      const batch = texts.slice(i, i + TEXT_BATCH)
      const got = await readTexts(s, batch.map((p) => p.remote!))
      for (const [j, p] of batch.entries()) {
        // Not given as text, or not exactly these bytes (an encoding it changed): as a blob.
        const data = got[j]
        if (data && (await gitBlobSha(data)) === p.remote) await pulled(p, data)
        else blobs.push(p)
      }
    }
    for (const p of blobs) {
      const blob = await api<{ content: string }>(s, 'GET', `${repoPath(s)}/git/blobs/${p.remote}`)
      await pulled(p, fromBase64(blob.content))
    }
  } finally {
    saveBase({ target: base.target, files, time: base.time })
  }

  // Push: this device → GitHub, as one commit (see COMMIT_BYTES).
  const pushes = plans.filter((p) => p.change === 'push')
  let head = commitSha
  for (const part of commits(pushes, contents)) {
    progress(pushes.length > part.length ? `Uploading ${part.length} of ${pushes.length} files…` : 'Uploading…')
    // GitHub asks for a pause between two mutations.
    if (head !== commitSha) await new Promise((r) => setTimeout(r, 1000))
    const additions = part.filter((p) => p.local !== null).map((p) => ({ path: prefix + p.path, contents: toBase64(contents.get(p.path)!) }))
    const deletions = part.filter((p) => p.local === null).map((p) => ({ path: prefix + p.path }))
    const made = await graphql<{ createCommitOnBranch: { commit: { oid: string } } }>(
      s,
      `mutation ($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }`,
      {
        input: {
          branch: { repositoryNameWithOwner: s.repo, branchName: s.branch },
          // Refused (STALE_DATA) when GitHub moved since it was read: nothing is overwritten.
          expectedHeadOid: head,
          message: { headline: commitMessage(part) },
          fileChanges: { additions, deletions },
        },
      },
    )
    head = made.createCommitOnBranch.commit.oid
    for (const p of part) record(p.path, p.local)
    saveBase({ target: base.target, files, time: base.time })
  }
  saveBase({ target: base.target, files, time: Date.now() })
  return { pulled: pulls.length, pushed: pushes.length }
}

/**
 * Text blobs by their hashes, in one GraphQL query: each one's bytes, or null when GitHub
 * does not give it as text (binary, or too large and cut).
 */
async function readTexts(s: GitHubSettings, shas: string[]): Promise<(Uint8Array | null)[]> {
  const fields = shas.map((sha, i) => `f${i}: object(oid: "${sha}") { ... on Blob { text isTruncated } }`).join('\n')
  const [owner, name] = s.repo.split('/')
  const data = await graphql<{ repository: Record<string, { text: string | null; isTruncated: boolean } | null> }>(
    s,
    `query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`,
    { owner, name },
  )
  const encoder = new TextEncoder()
  return shas.map((_, i) => {
    const blob = data.repository[`f${i}`]
    return blob && blob.text !== null && !blob.isTruncated ? encoder.encode(blob.text) : null
  })
}

/** The files to send, in commits of at most COMMIT_BYTES of content (one, usually). */
function commits(pushes: Plan[], contents: Map<string, Uint8Array>): Plan[][] {
  const out: Plan[][] = []
  let part: Plan[] = []
  let bytes = 0
  for (const p of pushes) {
    const size = p.local === null ? 0 : Math.ceil((contents.get(p.path)!.length * 4) / 3)
    if (part.length && bytes + size > COMMIT_BYTES) {
      out.push(part)
      part = []
      bytes = 0
    }
    part.push(p)
    bytes += size
  }
  if (part.length) out.push(part)
  return out
}

function commitMessage(pushes: Plan[]) {
  const groups = [...new Set(pushes.map((p) => groupOf(p.path)))]
  const names = groups.map((g) => g.replace(new RegExp(`^${SPRITES_DIR}/`), '').replace(/\.json$/, ''))
  const summary = names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
  return `Update ${summary} from the Lucarne editor`
}

// ---------------------------------------------------------------------------
// Encoding

/** The hash git gives a file's content (what GitHub reports for each file). */
export async function gitBlobSha(data: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${data.length}\0`)
  const buf = new Uint8Array(header.length + data.length)
  buf.set(header)
  buf.set(data, header.length)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', buf))
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function toBase64(data: Uint8Array) {
  let s = ''
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(s)
}

export function fromBase64(text: string) {
  const s = atob(text.replace(/\s/g, ''))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
