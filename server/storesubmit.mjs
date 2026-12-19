// Taking a submission into the store's repo, for the store online's program (storeworker.mjs,
// whose header says how and why): check it, commit it to main, open its issue. Apart from the
// Worker's entry so that it can export its limits and be tested: a Worker's main file exports
// its handler only.

import { nameFromFile, uniqueName } from './names.mjs'
import { ITEMS_DIR, MAX_PACKED, THUMBNAIL_FILE, checkItem, hasCode, unpackItem } from './storeformat.mjs'

/** The store's repo on GitHub: one store, as there is one address (`STORE`, the editor's). */
export const STORE_REPO = 'lillaiwazz/lucarne-store'
/** Where the editor submits, on the store's address. */
export const SUBMIT_PATH = '/submit'
/** The most submissions waiting for a look (an open issue) before it takes no more. */
export const MAX_UNREVIEWED = 30
/** The most pictures and recordings in one: each is a request to GitHub (50 at most, Free plan). */
export const MAX_BINARY = 30
/** The title of the issue each submission opens, before the item's title. */
export const ISSUE_PREFIX = 'In the store: '

/**
 * Takes a submission: checks it, puts it in the store's repo, opens its issue, and gives the
 * name it took there ({ name }). Throws what is wrong, with a status: nothing is written then.
 * `request` is the editor's; `env` is the Worker's (GITHUB_TOKEN, RATE); `fetchFrom` reaches
 * GitHub (the tests give their own).
 */
export async function submit(request, env, fetchFrom = fetch) {
  // Another site cannot send JSON without asking first: the editor, on any site, asks and is
  // answered yes (CORS), as a store's index is read from any site.
  if (request.method !== 'POST' || !/^application\/json\b/.test(request.headers.get('Content-Type') ?? '')) throw failure(405, 'A submission is a POST of JSON.')
  if (!env.GITHUB_TOKEN) throw failure(503, 'The store takes no submissions yet.')
  const { success } = await env.RATE.limit({ key: request.headers.get('CF-Connecting-IP') ?? '' })
  if (!success) throw failure(429, 'One submission a minute: try again in a moment.')
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_PACKED) throw failure(413, 'it is too large.')
  const text = await request.text()
  if (text.length > MAX_PACKED) throw failure(413, 'it is too large.')

  let files, item
  try {
    files = unpackItem(text)
    // Checked under any name first: its own is made from its title, once the repo's are known.
    item = checkItem('item', files)
  } catch (err) {
    throw failure(400, err.message)
  }
  if (hasCode(item.files)) throw failure(400, 'it has scripts: the store takes scripts from its maintainers only, as a stranger\'s would run next to the GitHub token of whoever adds it.')
  const text8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const binary = new Set([...files].filter(([, data]) => !isText(text8, data)).map(([file]) => file))
  if (binary.size > MAX_BINARY) throw failure(400, `it has ${binary.size} pictures and recordings: ${MAX_BINARY} at most, online.`)

  const github = gitHub(env.GITHUB_TOKEN, fetchFrom)
  const open = await github('GET', `/issues?state=open&per_page=100`)
  if (open.filter((i) => !i.pull_request && i.title.startsWith(ISSUE_PREFIX)).length >= MAX_UNREVIEWED) {
    throw failure(503, 'The store takes no more for now: what was sent waits for a look. Try again later.')
  }
  // Pictures and recordings go first, as files of their own; text goes in the commit itself.
  const blobs = new Map()
  for (const file of binary) blobs.set(file, (await github('POST', '/git/blobs', { content: toBase64(files.get(file)), encoding: 'base64' })).sha)

  // Of two sent at once, the second finds main moved and takes its name again: once is enough,
  // a third at the same moment is told to send again.
  for (let attempt = 0; attempt < 2; attempt++) {
    const head = (await github('GET', '/git/ref/heads/main')).object.sha
    const base = (await github('GET', `/git/commits/${head}`)).tree.sha
    const taken = (await github('GET', `/contents/${ITEMS_DIR}?ref=${head}`)).filter((e) => e.type === 'dir').map((e) => e.name)
    const name = uniqueName(nameFromFile(item.title, 'item'), (n) => taken.includes(n))
    const tree = [...files].map(([file, data]) => ({
      path: `${ITEMS_DIR}/${name}/${file}`,
      mode: '100644',
      type: 'blob',
      ...(blobs.has(file) ? { sha: blobs.get(file) } : { content: text8.decode(data) }),
    }))
    const { sha: treeSha } = await github('POST', '/git/trees', { base_tree: base, tree })
    const message = `Add “${item.title}” by ${item.author}, submitted from the editor`
    const { sha } = await github('POST', '/git/commits', { message, tree: treeSha, parents: [head] })
    // 422: main has moved since it was read.
    if (!(await github('PATCH', '/git/refs/heads/main', { sha, force: false }, [422]))) continue
    await github('POST', '/issues', { title: `${ISSUE_PREFIX}${item.title}`, body: issueBody(name, item) })
    return { name }
  }
  throw failure(503, 'The store was busy: send it again.')
}

/** Is it text (JSON, a shader), sent in the commit as it is? */
function isText(decoder, data) {
  try {
    decoder.decode(data)
    return true
  } catch {
    return false
  }
}

/** What the issue says, for the maintainers. What the sender wrote is code, which mentions no one. */
function issueBody(name, item) {
  const code = (text) => `\`${text.replace(/`/g, "'")}\``
  const folder = `https://github.com/${STORE_REPO}/tree/main/${ITEMS_DIR}/${name}`
  return [
    `${code(item.title)}, by ${code(item.author)} (${item.license}), was submitted from the editor and is in the store now, as [${ITEMS_DIR}/${name}](${folder}):`,
    '',
    ...[...item.files, ...(item.thumbnail ? [THUMBNAIL_FILE] : [])].map((f) => `- ${f}`),
    '',
    'Fine: close this issue. Not fine: delete its folder (its page, ⋯, Delete directory), then close this issue.',
    `The store takes no more submissions while ${MAX_UNREVIEWED} of these are open.`,
  ].join('\n')
}

/** Calls the store's repo on GitHub, and gives its answer; a status in `allowed` gives null. */
function gitHub(token, fetchFrom) {
  return async (method, path, body, allowed = []) => {
    const res = await fetchFrom(`https://api.github.com/repos/${STORE_REPO}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'lucarne-store',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (allowed.includes(res.status)) return null
    if (!res.ok) {
      console.error(`GitHub ${method} ${path}: ${res.status} ${await res.text()}`)
      throw failure(502, 'The store could not take it: try again later.')
    }
    return res.json()
  }
}

function toBase64(data) {
  let text = ''
  for (const byte of data) text += String.fromCharCode(byte)
  return btoa(text)
}

function failure(status, message) {
  return Object.assign(new Error(message), { status })
}
