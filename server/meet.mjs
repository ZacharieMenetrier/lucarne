// The meeting point of games online: where a host opens a room under a short code, and where
// a guest who knows the code finds the host. Only the first messages go through it (the two
// browsers' WebRTC offers and addresses); once they are connected, the game goes straight
// between them, and the meeting point no longer sees it.
//
// Games meet through the one online, a Cloudflare Worker (worker.mjs); `lucarne dev
// --local-meet` serves the same `Meeting` on the Mac instead (`lucarneMeet`), to work on it.
// `Meeting` knows nothing of the server around it, only requests, answers, and who asks
// (`client`, to limit how often one address opens rooms or tries codes).
//
//   POST /__lucarne/meet/host   { version, code?, key? }  → { code, key, ice } (with the code
//                                                           and key of a room the meeting point
//                                                           forgot: that room again, if free;
//                                                           with a key alone: that key's server)
//   POST /__lucarne/meet/list   { version }              → [{ code, players }]: the servers
//                                                           open for that version of the game
//   POST /__lucarne/meet/join   { code, version }        → { guest, ice } (404: no such room,
//                                                           409: another version of the game)
//   POST /__lucarne/meet/send   { code, from, to, key?, data } → {}
//   POST /__lucarne/meet/inbox  { code, who, key?, players? } → [{ from, data }] (waits up to 20 s;
//                                                           a server says how many play)
//   POST /__lucarne/meet/close  { code, key }            → {}: no more guests (the room stays for the ones joining)
//   POST /__lucarne/meet/end    { code, key }            → {}: the room is gone
//
// The host proves it is the host with `key`, given when it opened the room. A guest is known
// by `guest`, given when it joined: a secret too, as its messages go through the meeting point.
// Guests only speak with the host, never with each other. A room whose host has not asked for
// its messages for a minute is gone: the host left.
//
// A server (`lucarne host`, a game with nobody at it) keeps one code for good. Its code is
// worked out from its key (`serverCode`), which only its computer has: whoever asks with the
// key gets that room, and nobody else can ever open it, also while the server is down. Nothing
// is kept for that: there is no list of reserved codes to store. Such a code is 12 letters,
// so it is never one of the 5-letter codes players type, and long enough that no key can be
// searched for to match it. Servers are the rooms `list` tells: a game finds them without a
// code. A room a player opened is told to nobody.
//
// Everything is in memory: a restart forgets every room. The games already playing go on (they
// no longer need the meeting point), and each host opens its room again, under the same code.

/** Letters a code is made of: no I or O, which read as 1 and 0. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
/** Letters in a code: 24⁵, nearly 8 million rooms. */
const CODE_LENGTH = 5
const CODE = /^[A-HJ-NP-Z]{5}$/
/** Letters in a server's code: 24¹², too many to find a key for (see `serverCode`). */
const SERVER_CODE_LENGTH = 12
const SERVER_CODE = /^[A-HJ-NP-Z]{12}$/
const KEY = /^[0-9a-f]{32}$/
/** Servers told at once: a game shows a list a person reads. */
const MAX_LISTED = 50
/** The most players a server says it has. */
const MAX_PLAYERS = 999
/** How long a request for messages waits for one, in milliseconds. */
const WAIT_MS = 20000
/** A room whose host has not asked for messages for this long is gone. */
const IDLE_MS = 60000

// Limits: a meeting point online is open to anyone, and holds everything in one memory.
/** The largest request, in bytes: an offer with its addresses is a few kilobytes. */
export const BODY_LIMIT = 64 * 1024
/** Rooms open at once. */
const MAX_ROOMS = 5000
/** Joins one room takes at once, tries included: far more than its 8 players. */
const MAX_JOINS = 64
/**
 * How long a join is remembered: two machines meet in seconds, and talk directly from then on.
 * A room open for days (a server with nobody at it) takes new players all along.
 */
const JOIN_MS = 60000
/** Messages waiting in one inbox: a join sends about ten. */
const MAX_QUEUE = 100
/** What one address may do per minute: open rooms, and try codes. */
const PER_MINUTE = { host: 10, join: 30, list: 30 }

export class Meeting {
  /**
   * `ice`: the STUN servers browsers learn their address from (see worker.mjs). None locally:
   * two windows on one machine, or on one network, reach each other directly. `random` makes
   * codes (tests give their own).
   */
  constructor({ ice = [], random = Math.random, now = Date.now } = {}) {
    this.ice = ice
    this.random = random
    this.now = now
    /** code → { version, key, open, seen, server, players, guests: Map<guest, when they joined>, boxes: Map<who, { queue, waiting }> } */
    this.rooms = new Map()
    /** `${route} ${client}` → { count, since }: what each address did this minute. */
    this.counts = new Map()
  }

  /** Answers a request: `route` is what follows /meet/, `body` its JSON, `client` who asks. */
  async handle(route, body, client = '') {
    this.sweep()
    if (!body || typeof body !== 'object') throw failure(400, 'A request is a JSON object.')
    switch (route) {
      case 'host':
        this.count('host', client)
        return this.host(body)
      case 'join':
        this.count('join', client)
        return this.join(body)
      case 'list':
        this.count('list', client)
        return this.list(body)
      case 'send':
        return this.send(body)
      case 'inbox':
        return this.inbox(body)
      case 'close':
        this.hostOf(body).open = false
        return {}
      case 'end':
        this.hostOf(body)
        this.rooms.delete(normalize(body.code))
        return {}
      default:
        throw failure(404, `No route /meet/${route}.`)
    }
  }

  /** One more `route` from `client` this minute: too many, and it is refused. */
  count(route, client) {
    const key = `${route} ${client}`
    const now = this.now()
    let c = this.counts.get(key)
    if (!c || now - c.since > 60000) this.counts.set(key, (c = { count: 0, since: now }))
    if (++c.count > PER_MINUTE[route]) throw failure(429, 'Too many tries: wait a minute.')
  }

  async host({ version, code: wanted, key: theirs }) {
    if (typeof version !== 'string' || version.length > 100) throw failure(400, 'A room is opened with the version of the game.')
    // A room the meeting point forgot (it restarted, or the host's page was hidden a long
    // while): the same room again, so the code the players were given still works.
    const keyed = typeof theirs === 'string' && KEY.test(theirs)
    // A server: the one room its key opens, whatever became of it. Asked again (the game
    // started again, perhaps changed), it is the same room, open, for the version it runs now.
    if (keyed && (wanted === undefined || (typeof wanted === 'string' && SERVER_CODE.test(wanted)))) {
      const code = await serverCode(theirs)
      const known = this.rooms.get(code)
      if (!known) return this.open(code, version, theirs, true)
      // Two keys with one code: never, in practice.
      if (known.key !== theirs) throw failure(409, 'That code is another server\'s.')
      known.version = version
      known.open = true
      known.seen = this.now()
      return { code, key: theirs, ice: this.ice }
    }
    if (keyed && typeof wanted === 'string' && CODE.test(wanted)) {
      const known = this.rooms.get(wanted)
      if (known && known.key === theirs) return { code: wanted, key: theirs, ice: this.ice }
      if (!known) return this.open(wanted, version, theirs)
    }
    let code
    do code = Array.from({ length: CODE_LENGTH }, () => LETTERS[Math.floor(this.random() * LETTERS.length)]).join('')
    while (this.rooms.has(code))
    return this.open(code, version, secret())
  }

  async open(code, version, key, server = false) {
    if (this.rooms.size >= MAX_ROOMS) throw failure(503, 'The meeting point is full: try again later.')
    this.rooms.set(code, { version, key, open: true, seen: this.now(), server, players: 0, guests: new Map(), boxes: new Map() })
    return { code, key, ice: this.ice }
  }

  /** The servers open for `version` of a game, the fullest first: what a game lists or joins by itself. */
  list({ version }) {
    if (typeof version !== 'string') throw failure(400, 'Servers are listed for a version of the game.')
    const found = []
    for (const [code, room] of this.rooms) if (room.server && room.open && room.version === version) found.push({ code, players: room.players })
    return found.sort((a, b) => b.players - a.players || (a.code < b.code ? -1 : 1)).slice(0, MAX_LISTED)
  }

  async join({ code, version }) {
    const room = this.rooms.get(normalize(code))
    if (!room || !room.open) throw failure(404, 'no-room')
    if (room.version !== version) throw failure(409, 'version')
    const now = this.now()
    // The joins that are over are forgotten, with their messages.
    for (const [name, since] of room.guests) {
      if (now - since <= JOIN_MS) break
      room.guests.delete(name)
      room.boxes.delete(name)
    }
    if (room.guests.size >= MAX_JOINS) throw failure(429, 'Too many joins for that game.')
    const guest = secret()
    room.guests.set(guest, now)
    return { guest, ice: this.ice }
  }

  send({ code, from, to, key, data }) {
    const room = this.rooms.get(normalize(code))
    if (!room) throw failure(404, 'no-room')
    // The host speaks to its guests; a guest to the host alone.
    if (from === 'host') {
      if (key !== room.key) throw failure(403, 'Only the host speaks as the host.')
      if (!room.guests.has(to)) throw failure(404, 'No such guest.')
    } else {
      if (!room.guests.has(from)) throw failure(403, 'Only a guest who joined speaks as one.')
      if (to !== 'host') throw failure(403, 'A guest speaks with the host only.')
    }
    const box = boxOf(room, to)
    if (box.queue.length >= MAX_QUEUE) throw failure(429, 'Too many messages waiting.')
    box.queue.push({ from, data })
    for (const wake of box.waiting.splice(0)) wake()
    return {}
  }

  async inbox({ code, who, key, players }) {
    const room = this.rooms.get(normalize(code))
    if (!room) throw failure(404, 'no-room')
    if (who === 'host') {
      if (key !== room.key) throw failure(403, 'Only the host reads the host\'s messages.')
      room.seen = this.now()
      if (Number.isInteger(players) && players >= 0) room.players = Math.min(players, MAX_PLAYERS)
    } else if (!room.guests.has(who)) throw failure(403, 'Only a guest who joined reads its messages.')
    const box = boxOf(room, who)
    if (!box.queue.length) {
      // One reader waits at a time: an older request answers now (with nothing), the newer waits.
      for (const wake of box.waiting.splice(0)) wake()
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

  /** Forgets the rooms whose host left, and the counts of past minutes. */
  sweep() {
    const now = this.now()
    for (const [code, room] of this.rooms) if (now - room.seen > IDLE_MS + WAIT_MS) this.rooms.delete(code)
    for (const [key, c] of this.counts) if (now - c.since > 60000) this.counts.delete(key)
  }
}

/** 128 random bits, as hex: a host's key, a guest's name. Never guessed. */
function secret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The code of the server that has `key`: the first letters of the key's SHA-256. Nobody can
 * open a server's room without its key, and finding another key with the same 12 letters
 * takes 24¹² tries (about 10¹⁶).
 */
async function serverCode(key) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))
  let n = 0n
  for (let i = 0; i < 8; i++) n = (n << 8n) | BigInt(hash[i])
  let code = ''
  for (let i = 0; i < SERVER_CODE_LENGTH; i++) {
    code += LETTERS[Number(n % 24n)]
    n /= 24n
  }
  return code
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

/**
 * A meeting point inside `lucarne dev --local-meet`: a Vite plugin serving /__lucarne/meet/,
 * for working on the meeting point itself (games otherwise meet through the one online, see
 * MEETING_POINT in runtime/net/webrtc.ts). The page says it is there, and the editor meets here.
 */
export function lucarneMeet() {
  const meeting = new Meeting()
  return {
    name: 'lucarne-meet',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'lucarne-meet', content: '/__lucarne/meet' }, injectTo: 'head' }]
    },
    configureServer(server) {
      server.middlewares.use('/__lucarne/meet', (req, res) => {
        const route = (req.url ?? '').replace(/^\//, '').split('?')[0]
        let text = ''
        let tooLarge = false
        req.on('data', (chunk) => {
          // Past the limit, the rest is not kept: the request is refused once it ends.
          if (tooLarge) return
          text += chunk
          if (text.length > BODY_LIMIT) tooLarge = true
        })
        req.on('end', async () => {
          res.setHeader('Content-Type', 'application/json')
          try {
            if (req.method !== 'POST') throw failure(405, 'POST only.')
            if (tooLarge) throw failure(413, 'Too large.')
            let body
            try {
              body = text ? JSON.parse(text) : {}
            } catch {
              throw failure(400, 'Not JSON.')
            }
            const answer = await meeting.handle(route, body, req.socket.remoteAddress ?? '')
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
