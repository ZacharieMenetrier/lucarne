// The meeting point online: the same `Meeting` as in `lucarne dev` (meet.mjs), as a
// Cloudflare Worker, for friends on other networks. Deployed at the address every game meets
// at (`MEETING_POINT` in runtime/net/webrtc.ts), which never changes.
//
// Every room lives in one Durable Object (`Rooms`): a host and its guests must reach the same
// memory, and a meeting point holds only a few small messages per room. A deploy (or a restart
// of the object) forgets the rooms: the games playing go on, and each host opens its room again
// under the same code (see meet.mjs).
//
// Browsers learn their address from the internet through STUN and then connect directly.
// There is no TURN relay. Relaying is paid per gigabyte with no limit, so anyone could run up a
// bill on a meeting point open to all. Without TURN, the meeting point cannot cost anything
// on the Workers Free plan: past its daily limits, requests fail until the next day. The
// price is that two players behind strict networks (some mobile carriers, company networks)
// cannot play together: their join fails with a message that says so.
//
// To deploy a change (the user's call, from their Cloudflare account, on the Workers Free plan,
// once `npx wrangler login` was done): `npx wrangler deploy` (wrangler.toml, at the root of
// the engine). Try it first with `lucarne dev --local-meet`.

import { BODY_LIMIT, Meeting } from './meet.mjs'

/**
 * The STUN servers browsers ask for their address: free, with no limit. Two providers, so
 * that one down does not stop online play.
 */
export const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }]

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

/** The Durable Object that holds every room. */
export class Rooms {
  constructor() {
    this.meeting = new Meeting({ ice: STUN })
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

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...CORS } })
}
