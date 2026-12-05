// The meeting point online: the same `Meeting` as in `lucarne dev` (meet.mjs), as a
// Cloudflare Worker, for friends on other networks. Not used until it is deployed.
//
// Every room lives in one Durable Object (`Rooms`): a host and its guests must reach the same
// memory, and a meeting point holds only a few small messages per room. Browsers that cannot
// reach each other directly go through Cloudflare's TURN relay: each host and guest gets
// credentials of its own, for a day, minted here with the account's TURN key (never sent to
// a browser).
//
// To deploy (once a Cloudflare account exists, and `npx wrangler login` was done):
//
//   1. Create a TURN key (Cloudflare dashboard: Realtime › TURN Server), then give the Worker
//      its id and token: `npx wrangler secret put TURN_KEY_ID`, `… TURN_KEY_API_TOKEN`.
//   2. `npx wrangler deploy` (wrangler.toml, at the root of the engine).
//   3. Point the editor at the address it prints (`WebNetwork` in editor/src/play.ts).

import { Meeting } from './meet.mjs'

/** How long TURN credentials last, in seconds: longer than any session. */
const TURN_TTL = 86400

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

/** The Durable Object that holds every room. */
export class Rooms {
  constructor(_state, env) {
    this.meeting = new Meeting({ ice: () => iceServers(env) })
  }

  async fetch(request) {
    const route = new URL(request.url).pathname.split('/').pop()
    try {
      const body = await request.json().catch(() => ({}))
      return json(await this.meeting.handle(route, body))
    } catch (err) {
      return json({ error: err.message }, err.status ?? 500)
    }
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS })
    if (request.method !== 'POST') return json({ error: 'POST only.' }, 405)
    const rooms = env.ROOMS.get(env.ROOMS.idFromName('rooms'))
    return rooms.fetch(request)
  },
}

/** STUN, and TURN with credentials of their own, or STUN alone without a TURN key. */
async function iceServers(env) {
  const stun = [{ urls: 'stun:stun.cloudflare.com:3478' }]
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return stun
  const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: TURN_TTL }),
  })
  if (!res.ok) return stun
  const { iceServers } = await res.json()
  // Port 53 is blocked by browsers: a TURN address on it only makes joining wait.
  return (Array.isArray(iceServers) ? iceServers : [iceServers]).map((s) => ({
    ...s,
    urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)),
  }))
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...CORS } })
}
