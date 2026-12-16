// The store online's program (server/storeworker.mjs, server/storesubmit.mjs): what it takes,
// what it refuses, and what it writes in the store's repo, against a GitHub of its own.
import { afterEach, describe, expect, it, vi } from 'vitest'
import program from '../server/storeworker.mjs'
import { ISSUE_PREFIX, MAX_BINARY, MAX_UNREVIEWED, STORE_REPO, submit } from '../server/storesubmit.mjs'
import { MAX_PACKED, packItem } from '../server/storeformat.mjs'
import { ENGINE_REPO, NEWS_SECONDS, readReleases } from '../server/storenews.mjs'

const ABOUT = JSON.stringify({ title: 'Slime', author: 'Ana @someone', description: 'A slime that hops.', license: 'CC0-1.0' })
const SPRITE = JSON.stringify({ frameWidth: 8, frameHeight: 8, frames: [{}] })

function png() {
  const b = new Uint8Array(24)
  const view = new DataView(b.buffer)
  view.setUint32(0, 0x89504e47)
  view.setUint32(16, 8)
  view.setUint32(20, 8)
  return b
}

/** The files of an item, from text or bytes. */
function item(more = {}) {
  const all = { 'item.json': ABOUT, 'sounds/hop.json': '﻿{}', ...more }
  return new Map(Object.entries(all).map(([f, d]) => [f, typeof d === 'string' ? new TextEncoder().encode(d) : d]))
}

/**
 * A store's repo on GitHub, enough of it: main, its items, its issues. `moves` is how many times
 * main moves under the next commits, as another submission would.
 */
function gitHub({ items = ['slime'], issues = [], moves = 0 } = {}) {
  const calls = []
  let head = 'c1'
  const commits = { c1: { tree: { sha: 't1' } } }
  const fetchFrom = async (url, { method, headers, body }) => {
    const path = url.replace(`https://api.github.com/repos/${STORE_REPO}`, '')
    const data = body ? JSON.parse(body) : undefined
    calls.push({ method, path, data, token: headers.Authorization })
    const ok = (value) => new Response(JSON.stringify(value), { status: method === 'POST' ? 201 : 200 })
    if (method === 'GET' && path.startsWith('/issues?')) return ok(issues)
    if (method === 'POST' && path === '/git/blobs') return ok({ sha: `blob${calls.length}` })
    if (method === 'GET' && path === '/git/ref/heads/main') return ok({ object: { sha: head } })
    if (method === 'GET' && path.startsWith('/git/commits/')) return ok(commits[path.slice(13)])
    if (method === 'GET' && path.startsWith(`/contents/items?ref=`)) return ok(items.map((name) => ({ name, type: 'dir' })))
    if (method === 'POST' && path === '/git/trees') return ok({ sha: `tree${calls.length}` })
    if (method === 'POST' && path === '/git/commits') {
      const sha = `c${calls.length}`
      commits[sha] = { tree: { sha: data.tree } }
      return ok({ sha })
    }
    if (method === 'PATCH' && path === '/git/refs/heads/main') {
      if (moves > 0) {
        moves--
        head = `moved${moves}`
        commits[head] = { tree: { sha: 't2' } }
        items = [...items, 'slime2']
        return new Response('{"message":"Update is not a fast forward"}', { status: 422 })
      }
      head = data.sha
      return ok({ object: { sha: head } })
    }
    if (method === 'POST' && path === '/issues') {
      issues = [...issues, { title: data.title }]
      return ok({ number: issues.length })
    }
    return new Response('not found', { status: 404 })
  }
  return { calls, fetchFrom, head: () => head, writes: () => calls.filter((c) => c.method !== 'GET') }
}

const env = (more = {}) => ({ GITHUB_TOKEN: 'token', RATE: { limit: async () => ({ success: true }) }, ...more })
const post = (body, type = 'application/json') => new Request('https://store.test/submit', { method: 'POST', headers: { 'Content-Type': type, 'CF-Connecting-IP': '1.2.3.4' }, body })

describe('a submission online', () => {
  it('is committed to main, under a free name, with its issue', async () => {
    const repo = gitHub()
    const files = item({ 'sprites/slime.json': SPRITE, 'sprites/slime.png': png() })
    expect(await submit(post(packItem(files)), env(), repo.fetchFrom)).toEqual({ name: 'slime2' })
    const tree = repo.calls.find((c) => c.path === '/git/trees').data
    expect(tree.base_tree).toBe('t1')
    expect(tree.tree.map((e) => e.path).sort()).toEqual(['items/slime2/item.json', 'items/slime2/sounds/hop.json', 'items/slime2/sprites/slime.json', 'items/slime2/sprites/slime.png'])
    // Text as it is, byte-order mark kept; a picture as a blob of its own, its bytes in base64.
    expect(tree.tree.find((e) => e.path.endsWith('hop.json')).content).toBe('﻿{}')
    const blob = repo.calls.find((c) => c.path === '/git/blobs').data
    expect(Uint8Array.from(atob(blob.content), (c) => c.charCodeAt(0))).toEqual(png())
    expect(tree.tree.find((e) => e.path.endsWith('.png')).sha).toMatch(/^blob/)
    const commit = repo.calls.find((c) => c.path === '/git/commits' && c.method === 'POST').data
    expect(commit.parents).toEqual(['c1'])
    expect(repo.head()).not.toBe('c1')
    const issue = repo.calls.find((c) => c.path === '/issues' && c.method === 'POST').data
    expect(issue.title).toBe(`${ISSUE_PREFIX}Slime`)
    // What the sender wrote mentions no one.
    expect(issue.body).toContain('`Ana @someone`')
    expect(issue.body).toContain('items/slime2')
    expect(repo.calls.every((c) => c.token === 'Bearer token')).toBe(true)
  })

  it('takes its name again when main moved meanwhile, and asks to send again the second time', async () => {
    const once = gitHub({ moves: 1 })
    expect(await submit(post(packItem(item())), env(), once.fetchFrom)).toEqual({ name: 'slime3' })
    const twice = gitHub({ moves: 2 })
    await expect(submit(post(packItem(item())), env(), twice.fetchFrom)).rejects.toMatchObject({ status: 503 })
    expect(twice.calls.some((c) => c.path === '/issues' && c.method === 'POST')).toBe(false)
  })

  it('is refused, and nothing written, when it is wrong or the store takes none', async () => {
    const pictures = Object.fromEntries(Array.from({ length: MAX_BINARY + 1 }, (_, i) => [[`sprites/s${i}.png`, png()], [`sprites/s${i}.json`, SPRITE]]).flat())
    const waiting = Array.from({ length: MAX_UNREVIEWED }, (_, i) => ({ title: `${ISSUE_PREFIX}${i}` }))
    const cases = [
      [post(packItem(item()), 'text/plain'), env(), {}, 405],
      [new Request('https://store.test/submit'), env(), {}, 405],
      [post(packItem(item())), env({ GITHUB_TOKEN: undefined }), {}, 503],
      [post(packItem(item())), env({ RATE: { limit: async () => ({ success: false }) } }), {}, 429],
      [post('x'.repeat(MAX_PACKED + 1)), env(), {}, 413],
      [post('not json'), env(), {}, 400],
      [post(packItem(item({ 'sounds/hop.json': '{' }))), env(), {}, 400],
      [post(packItem(item({ 'actors/bob.ts': 'export default class Bob {}' }))), env(), {}, 400],
      [post(packItem(item(pictures))), env(), {}, 400],
      [post(packItem(item())), env(), { issues: waiting }, 503],
    ]
    for (const [request, e, state, status] of cases) {
      const repo = gitHub(state)
      await expect(submit(request, e, repo.fetchFrom)).rejects.toMatchObject({ status })
      expect(repo.writes(), String(status)).toEqual([])
    }
    // Pull requests are no submissions waiting.
    const prs = gitHub({ issues: waiting.map((i) => ({ ...i, pull_request: {} })) })
    expect(await submit(post(packItem(item())), env(), prs.fetchFrom)).toEqual({ name: 'slime2' })
  })
})

describe('the store online', () => {
  it('answers the editor from any site, and leaves the rest to its files', async () => {
    const preflight = await program.fetch(new Request('https://store.test/submit', { method: 'OPTIONS' }), env())
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*')
    const refused = await program.fetch(post('{}', 'text/plain'), env())
    expect([refused.status, await refused.text(), refused.headers.get('Access-Control-Allow-Origin')]).toEqual([405, 'A submission is a POST of JSON.', '*'])
    const files = await program.fetch(new Request('https://store.test/index.json'), env({ ASSETS: { fetch: async () => new Response('index') } }))
    expect(await files.text()).toBe('index')
  })
})

/** Lucarne's releases on GitHub, each tag with the commits it brought; counts the requests. */
function releases() {
  const asked = []
  const fetchFrom = async (url, { headers }) => {
    asked.push({ path: url.replace(`https://api.github.com/repos/${ENGINE_REPO}`, ''), token: headers.Authorization, agent: headers['User-Agent'] })
    const path = asked.at(-1).path
    const json = (value) => new Response(JSON.stringify(value))
    if (path.startsWith('/releases?')) return json([
      { tag_name: 'v0.1.7', name: 'Lucarne 0.1.7', published_at: '2026-12-15T06:50:23Z', html_url: 'https://github.com/r/v0.1.7' },
      { tag_name: 'v0.1.7-beta', name: 'Beta', published_at: '2026-12-15T01:00:00Z', prerelease: true },
      { tag_name: 'v0.1.6', name: '', published_at: '2026-12-14T19:36:57Z', html_url: 'https://github.com/r/v0.1.6' },
    ])
    if (path === '/compare/v0.1.6...v0.1.7') return json({ commits: ['Make the store the Community page\n\nMore words.', 'Merge pull request #1 from someone/branch', 'Release 0.1.7'].map((message) => ({ commit: { message } })) })
    return new Response('Not Found', { status: 404 })
  }
  return { asked, fetchFrom }
}

describe('the news', () => {
  afterEach(() => vi.unstubAllGlobals())

  it("are Lucarne's releases, each with the titles of what it brought", async () => {
    const gh = releases()
    expect(await readReleases(gh.fetchFrom, 'secret')).toEqual({ news: [
      { name: 'v0.1.7', title: 'Lucarne 0.1.7', date: Date.parse('2026-12-15T06:50:23Z') / 1000, url: 'https://github.com/r/v0.1.7', changes: ['Make the store the Community page'] },
      // The oldest read has nothing before it to compare with.
      { name: 'v0.1.6', title: 'v0.1.6', date: Date.parse('2026-12-14T19:36:57Z') / 1000, url: 'https://github.com/r/v0.1.6', changes: [] },
    ] })
    expect(gh.asked.every((a) => a.token === 'Bearer secret' && a.agent === 'lucarne-store')).toBe(true)
    await expect(readReleases(async () => new Response('', { status: 403 }))).rejects.toThrow('GitHub answered 403')
  })

  it('are given at /news to any site, and asked of GitHub once an hour', async () => {
    const gh = releases()
    const kept = new Map()
    vi.stubGlobal('fetch', gh.fetchFrom)
    vi.stubGlobal('caches', { default: { match: async (key) => kept.get(key.url)?.clone(), put: async (key, res) => void kept.set(key.url, res) } })
    const waits = []
    const ctx = { waitUntil: (p) => waits.push(p) }
    const first = await program.fetch(new Request('https://store.test/news'), env(), ctx)
    await Promise.all(waits)
    expect([first.status, first.headers.get('Access-Control-Allow-Origin'), first.headers.get('Cache-Control')]).toEqual([200, '*', `public, max-age=${NEWS_SECONDS}`])
    expect((await first.json()).news.map((n) => n.name)).toEqual(['v0.1.7', 'v0.1.6'])
    const asked = gh.asked.length
    const again = await program.fetch(new Request('https://store.test/news?x'), env(), ctx)
    expect((await again.json()).news).toHaveLength(2)
    expect(gh.asked).toHaveLength(asked)
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }))
    kept.clear()
    const down = await program.fetch(new Request('https://store.test/news'), env(), ctx)
    expect([down.status, await down.text()]).toEqual([502, 'The news could not be read: try again later.'])
  })
})
