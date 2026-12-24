import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  classify,
  describeGroup,
  fromBase64,
  gitBlobSha,
  groupOf,
  isSyncedFile,
  normalizeFolder,
  saveSettings,
  syncWithGitHub,
  toBase64,
  type GitHubSettings,
  type Side,
} from '../editor/src/github'
import type { Storage } from '../editor/src/storage'
import { MemoryStorage } from './memory'

const enc = new TextEncoder()
const dec = new TextDecoder()

describe('sync helpers', () => {
  it('classifies three-way changes', () => {
    expect(classify('a', 'a', null)).toBe('same')
    expect(classify('a', 'b', 'a')).toBe('pull')
    expect(classify(null, 'b', null)).toBe('pull')
    expect(classify('b', 'a', 'a')).toBe('push')
    expect(classify(null, 'a', 'a')).toBe('push')
    expect(classify('b', 'c', 'a')).toBe('conflict')
    expect(classify('b', 'c', null)).toBe('conflict')
  })

  it('knows the editor files and their groups', () => {
    expect(isSyncedFile('palette.json')).toBe(true)
    expect(isSyncedFile('sprites/hero.png')).toBe(true)
    // In a group, one level deep.
    expect(isSyncedFile('sprites/a/b.png')).toBe(true)
    expect(isSyncedFile('sprites/a/b/c.png')).toBe(false)
    expect(groupOf('sprites/a/b.png')).toBe('sprites/b')
    expect(isSyncedFile('songs/town/theme.json')).toBe(true)
    expect(groupOf('maps/caves/town.license.txt')).toBe('maps/town')
    expect(isSyncedFile('README.md')).toBe(false)
    expect(isSyncedFile('game.json')).toBe(true)
    expect(isSyncedFile('tiles/outdoor.png')).toBe(true)
    expect(isSyncedFile('maps/town.json')).toBe(true)
    expect(isSyncedFile('tiles/outdoor.json')).toBe(true)
    expect(groupOf('sprites/hero.json')).toBe('sprites/hero')
    expect(groupOf('tiles/outdoor.json')).toBe('tiles/outdoor')
    expect(groupOf('board.json')).toBe('board.json')
    expect(groupOf('fonts/pixel.license.txt')).toBe('fonts/pixel')
    expect(groupOf('maps/town.json')).toBe('maps/town')
    expect(isSyncedFile('game.js')).toBe(true)
    expect(isSyncedFile('fonts/pixel.json')).toBe(true)
    expect(isSyncedFile('fonts/pixel.wav')).toBe(false)
    expect(isSyncedFile('instruments/flute.wav')).toBe(true)
    expect(isSyncedFile('instruments/flute.license.txt')).toBe(true)
    expect(isSyncedFile('songs/town.json')).toBe(true)
    expect(isSyncedFile('songs/town.wav')).toBe(false)
    expect(groupOf('instruments/flute.json')).toBe('instruments/flute')
    expect(groupOf('instruments/flute.wav')).toBe('instruments/flute')
  })

  it('names each group of a conflict, and what it is', () => {
    expect(describeGroup('sprites/hero')).toEqual({ name: 'hero', kind: 'Sprite' })
    expect(describeGroup('tiles/outdoor')).toEqual({ name: 'outdoor', kind: 'Tileset' })
    expect(describeGroup('maps/town')).toEqual({ name: 'town', kind: 'Map' })
    expect(describeGroup('palette.json')).toEqual({ name: 'palette.json', kind: null })
  })

  it('normalizes the folder', () => {
    expect(normalizeFolder('')).toBe('')
    expect(normalizeFolder(' /games/demo/ ')).toBe('games/demo/')
  })

  it('hashes like git', async () => {
    expect(await gitBlobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391')
    expect(await gitBlobSha(enc.encode('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a')
  })

  it('round-trips base64', () => {
    const data = new Uint8Array(70000).map((_, i) => i * 7)
    expect(fromBase64(toBase64(data))).toEqual(data)
  })
})

// ---------------------------------------------------------------------------
// A fake GitHub (the git data API to read, GraphQL for text blobs and commits); the device
// is a storage in memory.

class FakeGitHub {
  blobs = new Map<string, string>()
  trees = new Map<string, Map<string, string>>()
  commits = new Map<string, string>()
  head = ''
  private n = 0
  commitsMade = 0
  /** The requests made, as "GET /git/blobs", "graphql query", "graphql mutation". */
  requests: string[] = []
  /** Requests GitHub answers before its limit is reached (Infinity: none). */
  allowed = Infinity

  async init(files: Record<string, string>) {
    const tree = new Map<string, string>()
    for (const [path, text] of Object.entries(files)) tree.set(path, await this.addBlob(enc.encode(text)))
    this.head = this.addCommit(this.addTree(tree))
  }

  async addBlob(data: Uint8Array) {
    const sha = await gitBlobSha(data)
    this.blobs.set(sha, toBase64(data))
    return sha
  }
  addTree(tree: Map<string, string>) {
    const sha = `tree${this.n++}`
    this.trees.set(sha, tree)
    return sha
  }
  addCommit(tree: string) {
    const sha = `commit${this.n++}`
    this.commits.set(sha, tree)
    return sha
  }
  files() {
    const out: Record<string, string> = {}
    for (const [path, sha] of this.trees.get(this.commits.get(this.head)!)!) out[path] = dec.decode(fromBase64(this.blobs.get(sha)!))
    return out
  }
  async edit(files: Record<string, string | null>) {
    const tree = new Map(this.trees.get(this.commits.get(this.head)!)!)
    for (const [path, text] of Object.entries(files)) {
      if (text === null) tree.delete(path)
      else tree.set(path, await this.addBlob(enc.encode(text)))
    }
    this.head = this.addCommit(this.addTree(tree))
  }

  fetch = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input)
    const path = url.pathname.replace('/repos/me/game', '')
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body as string) : null
    const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers })
    if (this.allowed-- <= 0) return json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' })
    if (path === '/graphql') {
      const mutation = body.query.startsWith('mutation')
      this.requests.push(mutation ? 'graphql mutation' : 'graphql query')
      return json(mutation ? await this.mutate(body.variables.input) : this.query(body.query))
    }
    this.requests.push(`${method} ${path.replace(/\/\w+$/, '')}`)
    let m: RegExpExecArray | null
    if (method === 'GET' && path === '/git/ref/heads/main') return json({ object: { sha: this.head } })
    if (method === 'GET' && (m = /^\/git\/commits\/(\w+)$/.exec(path))) return json({ tree: { sha: this.commits.get(m[1]) } })
    if (method === 'GET' && (m = /^\/git\/trees\/(\w+)$/.exec(path))) {
      const tree = [...this.trees.get(m[1])!].map(([p, sha]) => ({ path: p, type: 'blob', sha }))
      return json({ truncated: false, tree })
    }
    if (method === 'GET' && (m = /^\/git\/blobs\/(\w+)$/.exec(path))) return json({ content: this.blobs.get(m[1]), encoding: 'base64' })
    return json({ message: `Unexpected ${method} ${path}` }, 500)
  }

  /** Blobs by oid, as text (null for bytes that are not UTF-8, as GitHub's binary blobs). */
  private query(query: string) {
    const repository: Record<string, unknown> = {}
    for (const [, alias, sha] of query.matchAll(/(\w+): object\(oid: "(\w+)"\)/g)) {
      let text: string | null = null
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(fromBase64(this.blobs.get(sha)!))
      } catch {}
      repository[alias] = { text, isTruncated: false }
    }
    return { data: { repository } }
  }

  /** createCommitOnBranch: refused unless the branch is still where the sync read it. */
  private async mutate(input: { expectedHeadOid: string; fileChanges: { additions: { path: string; contents: string }[]; deletions: { path: string }[] } }) {
    if (input.expectedHeadOid !== this.head) return { errors: [{ type: 'STALE_DATA', message: 'Expected branch to point to another commit' }] }
    const tree = new Map(this.trees.get(this.commits.get(this.head)!)!)
    for (const a of input.fileChanges.additions) tree.set(a.path, await this.addBlob(fromBase64(a.contents)))
    for (const d of input.fileChanges.deletions) tree.delete(d.path)
    this.head = this.addCommit(this.addTree(tree))
    this.commitsMade++
    return { data: { createCommitOnBranch: { commit: { oid: this.head } } } }
  }
}

describe('sync with GitHub', () => {
  const settings: GitHubSettings = { token: 't', repo: 'me/game', branch: 'main', folder: 'game' }
  let gh: FakeGitHub
  const noConflicts = async () => {
    throw new Error('no conflict expected')
  }
  const run = (storage: Storage, resolve: (c: unknown[]) => Promise<Map<string, Side> | null> = noConflicts) =>
    syncWithGitHub(storage, settings, resolve, () => {})

  beforeEach(async () => {
    const mem = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    })
    gh = new FakeGitHub()
    vi.stubGlobal('fetch', gh.fetch)
    saveSettings(settings)
    await gh.init({ 'README.md': 'hi', 'game/palette.json': 'P1', 'game/sprites/hero.png': 'H1', 'game/sprites/hero.json': 'J1' })
  })

  it('pulls into an empty device, then pushes local edits as one commit', async () => {
    const device = new MemoryStorage()
    expect(await run(device)).toEqual({ pulled: 3, pushed: 0 })
    expect(device.text()).toEqual({ 'palette.json': 'P1', 'sprites/hero.png': 'H1', 'sprites/hero.json': 'J1' })

    await device.write('sprites/hero.png', enc.encode('H2'))
    await device.write('board.json', enc.encode('B1'))
    await device.remove('palette.json')
    expect(await run(device)).toEqual({ pulled: 0, pushed: 3 })
    expect(gh.commitsMade).toBe(1)
    expect(gh.files()).toEqual({ 'README.md': 'hi', 'game/sprites/hero.png': 'H2', 'game/sprites/hero.json': 'J1', 'game/board.json': 'B1' })

    expect(await run(device)).toEqual({ pulled: 0, pushed: 0 })
  })

  it('merges changes made on both sides to different files', async () => {
    const device = new MemoryStorage()
    await run(device)
    await gh.edit({ 'game/palette.json': 'P2', 'game/sprites/hero.json': null })
    await device.write('sprites/villain.png', enc.encode('V1'))
    expect(await run(device)).toEqual({ pulled: 2, pushed: 1 })
    expect(device.text()).toEqual({ 'palette.json': 'P2', 'sprites/hero.png': 'H1', 'sprites/villain.png': 'V1' })
    expect(gh.files()['game/sprites/villain.png']).toBe('V1')
  })

  it('asks once per sprite on a conflict, and applies the choice to both its files', async () => {
    const device = new MemoryStorage()
    await run(device)
    await gh.edit({ 'game/sprites/hero.png': 'H-remote' })
    await device.write('sprites/hero.png', enc.encode('H-local'))
    await device.write('sprites/hero.json', enc.encode('J-local'))

    const asked: unknown[] = []
    const result = await run(device, async (conflicts) => {
      asked.push(...conflicts)
      return new Map([['sprites/hero', 'remote' as Side]])
    })
    expect(asked).toEqual([{ group: 'sprites/hero', files: [{ path: 'sprites/hero.png', local: true, remote: true, base: true }] }])
    expect(result).toEqual({ pulled: 2, pushed: 0 })
    expect(device.text()['sprites/hero.png']).toBe('H-remote')
    expect(device.text()['sprites/hero.json']).toBe('J1')
  })

  it('reads a large game in a few requests, and sends it in one', async () => {
    // 6,000 files on GitHub: 3,000 sprites' images and 3,000 text files.
    const files: Record<string, string> = {}
    const png = (i: number) => String.fromCharCode(0x89, 0xff, i & 0xff, i >> 8)
    for (let i = 0; i < 3000; i++) {
      files[`game/sprites/s${i}.png`] = png(i)
      files[`game/sprites/s${i}.json`] = `{ "n": ${i} }`
    }
    await gh.init(files)
    const device = new MemoryStorage()
    gh.requests = []
    expect(await run(device)).toEqual({ pulled: 6000, pushed: 0 })
    const count = (kind: string) => gh.requests.filter((r) => r === kind).length
    // The branch, its commit, its tree; 30 queries of 100 texts; a request per image.
    expect(count('graphql query')).toBe(30)
    expect(count('GET /git/blobs')).toBe(3000)
    expect(gh.requests).toHaveLength(3 + 30 + 3000)

    // Every file changed on the device: one commit, one request.
    for (let i = 0; i < 3000; i++) {
      await device.write(`sprites/s${i}.json`, enc.encode(`{ "n": ${i + 1} }`))
      await device.write(`sprites/s${i}.png`, enc.encode(`image ${i}`))
    }
    gh.requests = []
    expect(await run(device)).toEqual({ pulled: 0, pushed: 6000 })
    expect(gh.requests).toEqual(['GET /git/ref/heads', 'GET /git/commits', 'GET /git/trees', 'graphql mutation'])
    expect(gh.commitsMade).toBe(1)
    expect(gh.files()['game/sprites/s7.json']).toBe('{ "n": 8 }')
  })

  it('goes on where it stopped when GitHub’s limit is reached', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 50; i++) files[`game/sprites/s${i}.png`] = `\u0089${i}`
    await gh.init(files)
    const device = new MemoryStorage()
    gh.allowed = 3 + 20
    await expect(run(device)).rejects.toThrow('Sync again at')
    expect(Object.keys(device.text())).toHaveLength(20)
    gh.allowed = Infinity
    gh.requests = []
    expect(await run(device)).toEqual({ pulled: 30, pushed: 0 })
    expect(gh.requests.filter((r) => r === 'GET /git/blobs')).toHaveLength(30)
    expect(Object.keys(device.text())).toHaveLength(50)
  })

  it('sends a large change in commits of 8 MB, one after the other', async () => {
    const device = new MemoryStorage()
    await run(device)
    const big = 'x'.repeat(2.5 * 1024 * 1024) // 3.3 MB in base64: two fit in a commit
    for (const name of ['a', 'b', 'c']) await device.write(`maps/${name}.json`, enc.encode(big + name))
    expect(await run(device)).toEqual({ pulled: 0, pushed: 3 })
    expect(gh.commitsMade).toBe(2)
    expect(gh.files()['game/maps/c.json']).toBe(big + 'c')
  })

  it('refuses to send over a change GitHub got during the sync', async () => {
    const device = new MemoryStorage()
    await run(device)
    await device.write('board.json', enc.encode('B1'))
    const fetch = gh.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (input.endsWith('/graphql')) await gh.edit({ 'game/palette.json': 'P2' })
      return fetch(input, init)
    })
    await expect(run(device)).rejects.toThrow('GitHub changed during the sync')
    expect(gh.files()['game/board.json']).toBeUndefined()
  })

  it('cancels without touching anything', async () => {
    const device = new MemoryStorage({ 'palette.json': 'P-local' })
    expect(await run(device, async () => null)).toBeNull()
    expect(device.text()).toEqual({ 'palette.json': 'P-local' })
    expect(gh.commitsMade).toBe(0)
  })
})
