// The store online's one program, a Cloudflare Worker next to its static files: it gives Lucarne's
// releases as the Community page's news (GET /news, storenews.mjs), kept an hour in Cloudflare's
// cache so that GitHub is asked once an hour for every editor; and it takes what
// the editor submits (POST /submit), checks it as every store does (`checkItem`), and commits it
// to the store's repo on GitHub, into items/<name>/. The repo's workflow then builds and
// deploys the store again: the item is online a minute or two later, for everyone, before
// anyone looked at it (decisions/store.md). Each one also opens an issue on the repo, "In the
// store: <title>", which tells its maintainers: they close it when the item is fine, and delete
// the item's folder when it is not.
//
// The rest of the store is `lucarne store`'s dist/, served without running this program, free
// and without limit: the store's wrangler.toml runs it first for /submit and /news only. `lucarne store`
// copies it, with what it imports, next to dist/ (`WORKER_DIR`, server/store.mjs), so that the
// store deploys the engine's check with its items.
//
// It is open to anyone, and what it takes is online at once, so it keeps strangers from doing
// much before someone looks: one submission a minute per address (`RATE`, a binding of
// wrangler.toml); no more than `MAX_UNREVIEWED` whose issue is open, after which it takes nothing
// until some are looked at; no scripts, which only maintainers add (decisions/store.md); and nothing an item may not
// be. On the Workers Free plan it may make 50 requests to GitHub per submission: one for each
// picture or recording, the rest of a commit in a few more (`MAX_BINARY`).
//
// Its token is the secret GITHUB_TOKEN (`npx wrangler secret put GITHUB_TOKEN`, in the store's
// folder): a maintainer's fine-grained token for the store's repo alone, that may write its
// contents and its issues. Without it, the store takes no submissions.

import { NEWS_PATH, NEWS_SECONDS, readReleases } from './storenews.mjs'
import { SUBMIT_PATH, submit } from './storesubmit.mjs'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url)
    if (pathname === NEWS_PATH && request.method === 'GET') return news(request, env, ctx)
    if (pathname !== SUBMIT_PATH) return env.ASSETS.fetch(request)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    try {
      return answer(200, JSON.stringify(await submit(request, env)), 'application/json')
    } catch (err) {
      if (!err.status) console.error(err)
      return answer(err.status ?? 500, err.status ? err.message : 'The store could not take it: try again later.')
    }
  },
}

/** The news, from the cache when GitHub was asked less than `NEWS_SECONDS` ago. */
async function news(request, env, ctx) {
  const cache = caches.default
  const key = new Request(new URL(NEWS_PATH, request.url))
  const kept = await cache.match(key)
  if (kept) return kept
  try {
    const res = answer(200, JSON.stringify(await readReleases(fetch, env.GITHUB_TOKEN)), 'application/json')
    res.headers.set('Cache-Control', `public, max-age=${NEWS_SECONDS}`)
    ctx.waitUntil(cache.put(key, res.clone()))
    return res
  } catch (err) {
    console.error(err)
    return answer(502, 'The news could not be read: try again later.')
  }
}

function answer(status, body, type = 'text/plain; charset=utf-8') {
  return new Response(body, { status, headers: { ...CORS, 'Content-Type': type } })
}
