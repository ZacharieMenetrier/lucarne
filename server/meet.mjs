// The meeting point of games online: where a host opens a room under a short code, and where
// a guest who knows the code finds the host. Only the first messages go through it (the two
// browsers' WebRTC offers and addresses); once they are connected, the game goes straight
// between them, and the meeting point no longer sees it.
//
// `lucarne dev` serves it (`lucarneMeet`), so two windows on the same Mac play together with
// nothing else. The same `Meeting` runs elsewhere later (a Cloudflare Worker): it knows
// nothing of the server around it, only requests and answers.
//
//   POST /__lucarne/meet/host   { version }              → { code, key, ice }
//   POST /__lucarne/meet/join   { code, version }        → { guest, ice } (404: no such room,
//                                                           409: another version of the game)
//   POST /__lucarne/meet/send   { code, from, to, key?, data } → {}
//   POST /__lucarne/meet/inbox  { code, who, key? }      → [{ from, data }] (waits up to 20 s)
//   POST /__lucarne/meet/close  { code, key }            → {}: no more guests (the room stays for the ones joining)
//   POST /__lucarne/meet/end    { code, key }            → {}: the room is gone
//
// The host proves it is the host with `key`, given when it opened the room. A room whose host
// has not asked for its messages for a minute is gone: the host left.

/** Letters a code is made of: no I or O, which read as 1 and 0. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
/** Letters in a code: 24⁵, nearly 8 million rooms. */
const CODE_LENGTH = 5
/** How long a request for messages waits for one, in milliseconds. */
const WAIT_MS = 20000
/** A room whose host has not asked for messages for this long is gone. */
const IDLE_MS = 60000

export class Meeting {
  /**
   * `ice`: the ICE servers browsers connect through (STUN, TURN), or a function that makes
   * them (short-lived TURN credentials, see worker.mjs). None locally: two windows on one
   * machine, or on one network, reach each other directly.
   */
  constructor({ ice = [], random = Math.random, now = Date.now } = {}) {
    this.ice = ice
    this.random = random
    this.now = now
    /** code → { version, key, open, seen, boxes: Map<who, { queue, waiting }> } */
    this.rooms = new Map()
    this.guests = 0
  }

  /** Answers a request: `route` is what follows /meet/, `body` its JSON. */
  async handle(route, body) {
    this.sweep()
    switch (route) {
      case 'host':
        return this.host(body)
      case 'join':
        return this.join(body)
      case 'send':
        return this.send(body)
      case 'inbox':
        return this.inbox(body)
      case 'close':
        this.hostOf(body).open = false
        return {}
      case 'end':
        this.hostOf(body)
        this.rooms.delete(body.code)
        return {}
      default:
        throw failure(404, `No route /meet/${route}.`)
    }
  }

  /** The ICE servers to give a browser now. */
  async iceServers() {
    return typeof this.ice === 'function' ? await this.ice() : this.ice
  }

  async host({ version }) {
    if (typeof version !== 'string') throw failure(400, 'A room is opened with the version of the game.')
    let code
    do code = Array.from({ length: CODE_LENGTH }, () => LETTERS[Math.floor(this.random() * LETTERS.length)]).join('')
    while (this.rooms.has(code))
    const key = Array.from({ length: 16 }, () => Math.floor(this.random() * 16).toString(16)).join('')
    this.rooms.set(code, { version, key, open: true, seen: this.now(), boxes: new Map() })
    return { code, key, ice: await this.iceServers() }
  }

  async join({ code, version }) {
    const room = this.rooms.get(normalize(code))
    if (!room || !room.open) throw failure(404, 'no-room')
    if (room.version !== version) throw failure(409, 'version')
    const guest = `g${++this.guests}`
    return { guest, ice: await this.iceServers() }
  }

  send({ code, from, to, key, data }) {
    const room = this.rooms.get(normalize(code))
    if (!room) throw failure(404, 'no-room')
    if (from === 'host' && key !== room.key) throw failure(403, 'Only the host speaks as the host.')
    const box = boxOf(room, to)
    box.queue.push({ from, data })
    for (const wake of box.waiting.splice(0)) wake()
    return {}
  }

  async inbox({ code, who, key }) {
    const room = this.rooms.get(normalize(code))
    if (!room) throw failure(404, 'no-room')
    if (who === 'host') {
      if (key !== room.key) throw failure(403, 'Only the host reads the host\'s messages.')
      room.seen = this.now()
    }
    const box = boxOf(room, who)
    if (!box.queue.length) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, WAIT_MS)
        box.waiting.push(() => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
    if (who === 'host') room.seen = this.now()
    return box.queue.splice(0)
  }

  /** The room asked by its host (`key`). */
  hostOf({ code, key }) {
    const room = this.rooms.get(normalize(code))
    if (!room) throw failure(404, 'no-room')
    if (key !== room.key) throw failure(403, 'Only the host closes the room.')
    return room
  }

  /** Forgets the rooms whose host left. */
  sweep() {
    const now = this.now()
    for (const [code, room] of this.rooms) if (now - room.seen > IDLE_MS + WAIT_MS) this.rooms.delete(code)
  }
}

function normalize(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : ''
}

function boxOf(room, who) {
  let box = room.boxes.get(who)
  if (!box) room.boxes.set(who, (box = { queue: [], waiting: [] }))
  return box
}

function failure(status, message) {
  const err = new Error(message)
  err.status = status
  return err
}

/** The meeting point inside `lucarne dev`: a Vite plugin serving /__lucarne/meet/. */
export function lucarneMeet() {
  const meeting = new Meeting()
  return {
    name: 'lucarne-meet',
    configureServer(server) {
      server.middlewares.use('/__lucarne/meet', (req, res) => {
        const route = (req.url ?? '').replace(/^\//, '').split('?')[0]
        let text = ''
        req.on('data', (chunk) => {
          text += chunk
          if (text.length > 64 * 1024) req.destroy()
        })
        req.on('end', async () => {
          res.setHeader('Content-Type', 'application/json')
          try {
            if (req.method !== 'POST') throw failure(405, 'POST only.')
            const answer = await meeting.handle(route, text ? JSON.parse(text) : {})
            res.end(JSON.stringify(answer))
          } catch (err) {
            res.statusCode = err.status ?? 500
            res.end(JSON.stringify({ error: err.message }))
          }
        })
      })
    },
  }
}
