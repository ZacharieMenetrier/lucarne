// The meeting point online: the same `Meeting` as in `lucarne dev` (meet.mjs), as a
// Cloudflare Worker, for friends on other networks. Not used until it is deployed.
//
// Every room lives in one Durable Object (`Rooms`): a host and its guests must reach the same
// memory, and a meeting point holds only a few small messages per room. A deploy (or a restart
// of the object) forgets the rooms: the games playing go on, and each host opens its room again
// under the same code (see meet.mjs).
//
// Browsers that cannot reach each other directly go through Cloudflare's TURN relay, with
// credentials minted here with the account's TURN key (never sent to a browser), valid a day
// and minted again every hour: everyone joining in that hour shares them.
//
// To deploy (once a Cloudflare account exists, and `npx wrangler login` was done):
//
//   1. Create a TURN key (Cloudflare dashboard: Realtime › TURN Server), then give the Worker
//      its id and token: `npx wrangler secret put TURN_KEY_ID`, `… TURN_KEY_API_TOKEN`.
//   2. `npx wrangler deploy` (wrangler.toml, at the root of the engine).
//   3. Point the editor at the address it prints (`WebNetwork` in editor/src/play.ts).

import { BODY_LIMIT, Meeting } from './meet.mjs'

/** How long TURN credentials last, and how often new ones are minted, in seconds. */
const TURN_TTL = 86400
const TURN_RENEW = 3600
/** How long the TURN service has to answer, in milliseconds: else STUN alone. */
const TURN_WAIT_MS = 3000

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

/** The Durable Object that holds every room. */
export class Rooms {
  constructor(_state, env) {
    let turn = null
    this.meeting = new Meeting({
      ice: async () => {
        if (!turn || Date.now() > turn.until) {
          const servers = await iceServers(env)
          // Without TURN (the service failed), it is asked again in a minute.
          const relayed = servers.some((s) => [].concat(s.urls).some((u) => u.startsWith('turn')))
          turn = { servers, until: Date.now() + (relayed || !env.TURN_KEY_ID ? TURN_RENEW * 1000 : 60000) }
        }
        return turn.servers
      },
    })
  }

  /** A request the Worker checked: its route, its JSON, and who sent it (`X-Client`). */
  async fetch(request) {
    const route = new URL(request.url).pathname.split('/').pop()
    try {
      let body
      try {
        body = JSON.parse(await request.text())
      } catch {
        return json({ error: 'Not JSON.' }, 400)
      }
      return json(await this.meeting.handle(route, body, request.headers.get('X-Client') ?? ''))
    } catch (err) {
      return json({ error: err.message }, err.status ?? 500)
    }
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS })
    if (request.method !== 'POST') return json({ error: 'POST only.' }, 405)
    // Read here, within the limit: the object holding every room never sees a large request.
    const text = await readLimited(request, BODY_LIMIT)
    if (text === null) return json({ error: 'Too large.' }, 413)
    const rooms = env.ROOMS.get(env.ROOMS.idFromName('rooms'))
    return rooms.fetch(new Request(request.url, {
      method: 'POST',
      body: text,
      headers: { 'Content-Type': 'application/json', 'X-Client': request.headers.get('CF-Connecting-IP') ?? '' },
    }))
  },
}

/** The body as text, or null when it is longer than `limit` bytes (read no further). */
async function readLimited(request, limit) {
  if (Number(request.headers.get('Content-Length') ?? 0) > limit) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const parts = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return null
    }
    parts.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.byteLength
  }
  return new TextDecoder().decode(all)
}

/** STUN, and TURN when the account has a key and the TURN service answers; else STUN alone. */
export async function iceServers(env) {
  const stun = [{ urls: 'stun:stun.cloudflare.com:3478' }]
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return stun
  try {
    const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TURN_TTL }),
      signal: AbortSignal.timeout(TURN_WAIT_MS),
    })
    if (!res.ok) return stun
    const { iceServers } = await res.json()
    // Port 53 is blocked by browsers: a TURN address on it only makes joining wait.
    return (Array.isArray(iceServers) ? iceServers : [iceServers]).map((s) => ({
      ...s,
      urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)),
    }))
  } catch {
    // The TURN service is down or slow: browsers on the same kind of network still meet.
    return stun
  }
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...CORS } })
}
