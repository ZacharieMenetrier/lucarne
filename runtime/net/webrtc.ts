// Connections between browsers: WebRTC data channels, found through a meeting point (see
// server/meet.mjs). Each connection has two channels: `ctl`, reliable and in order, for
// hello and goodbye; `play`, which never resends and keeps no order, for pictures and
// buttons (a late picture is worth nothing: the next one is already on its way).
//
// The meeting point only passes the first messages (the offer, the answer, the addresses
// each browser can be reached at); then the two browsers talk directly. It also gives STUN
// servers, where each browser learns its address on the internet. Nothing relays a game (no TURN, see server/worker.mjs): two browsers whose networks
// do not let them reach each other cannot play together, and the join says so.

import type { Network, Peer } from './net'

/**
 * The meeting point every game meets through: in the editor, on any machine, and in web
 * builds (server/worker.mjs, on Cloudflare's free plan). One address, never a game's setting:
 * every web build carries it, so it never changes. `lucarne dev --local-meet` serves one on the
 * Mac instead, for working on the meeting point itself.
 */
export const MEETING_POINT = 'https://lucarne-meet.lucarne.workers.dev'

/** How long joining waits for the host's browser to answer. */
const JOIN_MS = 15000
/** Why a join fails when the host answered but the two browsers could not reach each other. */
const NO_DIRECT_ROUTE = 'The two networks do not let these machines connect directly: try from another network (a phone\'s connection, home Wi-Fi).'

/** How long a last word (a goodbye) has to arrive before the connection closes anyway. */
const LAST_WORD_MS = 2000

interface Signal {
  sdp?: RTCSessionDescriptionInit
  ice?: RTCIceCandidateInit
}

/** A room this host opened: listened to while `live` (open, or closed and finishing its joins). */
interface Room {
  code: string
  key: string
  ice: RTCIceServer[]
  /** The version of the game it was opened for: to open it again, the same. */
  version: string
  live: boolean
}

/**
 * Posts one side's signals one after another. Each is its own request, and requests sent at
 * once may arrive in any order: an address must never overtake the offer or the answer.
 */
function inOrder(post: (data: Signal) => Promise<unknown>): (data: Signal) => void {
  let last: Promise<unknown> = Promise.resolve()
  return (data) => {
    last = last.then(() => post(data)).catch(() => {})
  }
}

/**
 * The other side's signals, applied to a connection. An address that comes before the
 * description it belongs to waits for it (one added too early is refused, and lost).
 */
class Signals {
  private early: RTCIceCandidateInit[] | null = []

  constructor(private readonly pc: RTCPeerConnection) {}

  /** The offer or the answer, then the addresses that waited for it. */
  async describe(sdp: RTCSessionDescriptionInit) {
    await this.pc.setRemoteDescription(sdp)
    const waited = this.early ?? []
    this.early = null
    for (const ice of waited) await this.pc.addIceCandidate(ice).catch(() => {})
  }

  async address(ice: RTCIceCandidateInit) {
    if (this.early) this.early.push(ice)
    else await this.pc.addIceCandidate(ice)
  }
}

/** Two data channels to one other browser. */
class Link implements Peer {
  onControl: (text: string) => void = () => {}
  onPlay: (text: string) => void = () => {}
  onClose: (lost: boolean) => void = () => {}
  private closed = false

  constructor(
    readonly pc: RTCPeerConnection,
    readonly ctl: RTCDataChannel,
    readonly play: RTCDataChannel,
    /** Closes the connection for good, and forgets it (see `WebNetwork.connect`). */
    private readonly release: () => void,
  ) {
    ctl.onmessage = (e) => this.onControl(String(e.data))
    play.onmessage = (e) => this.onPlay(String(e.data))
    // Closed by the other side without a last word, or the connection failed: lost. (A last
    // word reached this side first, and the game already ended the visit with it.)
    const lost = () => {
      this.finish(true)
      release()
    }
    ctl.onclose = lost
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') lost()
    })
  }

  /** Throws when the message cannot go (larger than the other browser takes). */
  sendControl(text: string) {
    if (this.ctl.readyState !== 'open') return
    this.ctl.send(text)
  }

  /** Throws when the message cannot go (larger than the other browser takes): the host lets that guest go. */
  sendPlay(text: string) {
    // A full buffer means the other side does not keep up: this picture is skipped.
    if (this.play.readyState !== 'open' || this.play.bufferedAmount > 256 * 1024) return
    this.play.send(text)
  }

  close(lastWord?: string) {
    this.finish(false)
    const end = () => this.release()
    if (lastWord === undefined || this.ctl.readyState !== 'open') return end()
    try {
      this.ctl.send(lastWord)
    } catch {
      return end()
    }
    // Closing now could lose the last word (still on its way, or resent after a loss): the
    // other side closes once it has it, or the connection goes after a while all the same.
    const timer = setTimeout(end, LAST_WORD_MS)
    this.ctl.addEventListener('close', () => {
      clearTimeout(timer)
      end()
    })
  }

  private finish(lost: boolean) {
    if (this.closed) return
    this.closed = true
    this.onClose(lost)
  }
}

/** What went wrong with the meeting point, for a person to read. */
function refusal(err: unknown): string {
  const { status, answered } = err as { status?: number; answered?: boolean }
  // Without its own answer, a 429 is Cloudflare's: the free plan's requests for the day are spent.
  if (status === 429) return answered ? 'Too many tries from here: wait a minute.' : 'Online play is busy today: try again tomorrow.'
  if (status === 503) return 'The meeting point is full: try again later.'
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'This machine is not connected to the internet.'
  // Cloudflare's own refusals (the day's requests spent) may not let the page read them at all.
  return 'The meeting point could not be reached: try again in a while (online play may be busy today).'
}

/** The meeting point's routes, at `base` (MEETING_POINT, or `/__lucarne/meet` locally). */
async function ask<T>(base: string, route: string, body: unknown): Promise<T> {
  const res = await fetch(`${base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const answer = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) {
    const err = new Error(answer.error ?? `Error ${res.status}`) as Error & { status: number; answered: boolean }
    err.status = res.status
    // The meeting point's own refusal (JSON, with its error), not Cloudflare's in front of it.
    err.answered = typeof answer.error === 'string'
    throw err
  }
  return answer
}

export class WebNetwork implements Network {
  /** The open room, while there is one. */
  private room: Room | null = null
  /** Every room still listened to: the open one, and closed ones finishing their joins. */
  private readonly rooms = new Set<Room>()
  private readonly links = new Set<RTCPeerConnection>()
  /** Shut down for good (the game stopped): an answer that comes after opens nothing. */
  private shut = false

  constructor(private readonly base: string) {}

  async host(version: string, onPeer: (peer: Peer) => void, onLost: () => void): Promise<string> {
    if (this.room) return this.room.code
    if (this.shut) throw new Error('Playing online stopped.')
    let answer: { code: string; key: string; ice: RTCIceServer[] }
    try {
      answer = await ask(this.base, 'host', { version })
    } catch (err) {
      throw new Error(refusal(err))
    }
    const room: Room = { ...answer, version, live: true }
    if (this.shut) {
      // The game stopped while the meeting point answered.
      void ask(this.base, 'end', { code: room.code, key: room.key }).catch(() => {})
      throw new Error('Playing online stopped.')
    }
    this.room = room
    this.rooms.add(room)
    void this.listen(room, onPeer, onLost)
    return room.code
  }

  /** The host reads its messages for as long as its room lives: each guest's offer and addresses. */
  private async listen(room: Room, onPeer: (peer: Peer) => void, onLost: () => void) {
    const guests = new Map<string, { pc: RTCPeerConnection; signals: Signals; send: (data: Signal) => void }>()
    while (room.live) {
      let messages: { from: string; data: Signal }[]
      try {
        messages = await ask(this.base, 'inbox', { code: room.code, who: 'host', key: room.key })
      } catch (err) {
        const status = (err as { status?: number }).status
        if (status === 404 || status === 403) {
          // The meeting point forgot the room (it restarted, or this page was hidden a long
          // while), and another room may have its code now (403: another key): the open room is
          // opened again under the same code, the one the players were given. Only if another
          // room took the code is it lost.
          if (this.room === room && room.live) {
            let again: { code: string; key: string } | null = null
            try {
              again = await ask(this.base, 'host', { version: room.version, code: room.code, key: room.key })
            } catch {
              // Not reached: asked again in a moment.
            }
            if (again?.code === room.code) continue
            if (again) void ask(this.base, 'end', { code: again.code, key: again.key }).catch(() => {})
            if (!again) {
              await new Promise((r) => setTimeout(r, 1000))
              continue
            }
          }
          room.live = false
          this.rooms.delete(room)
          if (this.room === room) {
            this.room = null
            onLost()
          }
          return
        }
        await new Promise((r) => setTimeout(r, 1000))
        continue
      }
      for (const { from, data } of messages) {
        let guest = guests.get(from)
        if (!guest) {
          const [pc, release] = this.connect(room.ice)
          // The answer and this side's addresses, in the order they are made.
          const send = inOrder((data) => ask(this.base, 'send', { code: room.code, from: 'host', key: room.key, to: from, data }))
          pc.onicecandidate = (e) => e.candidate && send({ ice: e.candidate.toJSON() })
          const channels: Record<string, RTCDataChannel> = {}
          let reported = false
          pc.ondatachannel = (e) => {
            channels[e.channel.label] = e.channel
            const check = () => {
              if (reported || channels.ctl?.readyState !== 'open' || channels.play?.readyState !== 'open') return
              reported = true
              onPeer(new Link(pc, channels.ctl, channels.play, release))
            }
            e.channel.onopen = check
            check()
          }
          guest = { pc, signals: new Signals(pc), send }
          guests.set(from, guest)
          // The join is over by then: its messages are forgotten, and a connection that never
          // opened (the guest gave up, or could not reach this machine) is closed.
          setTimeout(() => {
            guests.delete(from)
            if (!reported) release()
          }, JOIN_MS * 2)
        }
        try {
          if (data.sdp) {
            await guest.signals.describe(data.sdp)
            await guest.pc.setLocalDescription(await guest.pc.createAnswer())
            guest.send({ sdp: guest.pc.localDescription!.toJSON() })
          } else if (data.ice) await guest.signals.address(data.ice)
        } catch {
          // A broken offer: that guest's join fails on its side.
        }
      }
    }
  }

  closeRoom() {
    const room = this.room
    if (!room) return
    this.room = null
    void ask(this.base, 'close', { code: room.code, key: room.key }).catch(() => {})
    // The guests joining now still need their answers: the room is read a while longer.
    setTimeout(() => this.end(room), JOIN_MS)
  }

  /** The room is gone for good. */
  private end(room: Room) {
    if (!room.live) return
    room.live = false
    this.rooms.delete(room)
    void ask(this.base, 'end', { code: room.code, key: room.key }).catch(() => {})
  }

  async join(code: string, version: string): Promise<Peer> {
    let joined: { guest: string; ice: RTCIceServer[] }
    try {
      joined = await ask(this.base, 'join', { code, version })
    } catch (err) {
      const status = (err as { status?: number }).status
      if (status === 404) throw new Error(`There is no game with the code ${code}.`)
      if (status === 409) throw new Error('That game is another version of this one: both must be the same to play together.')
      throw new Error(refusal(err))
    }
    const [pc, release] = this.connect(joined.ice)
    const ctl = pc.createDataChannel('ctl', { ordered: true })
    const play = pc.createDataChannel('play', { ordered: false, maxRetransmits: 0 })
    // The offer and this side's addresses, in the order they are made.
    const send = inOrder((data) => ask(this.base, 'send', { code, from: joined.guest, to: 'host', data }))
    const early: RTCIceCandidateInit[] = []
    let offered = false
    pc.onicecandidate = (e) => {
      if (!e.candidate) return
      // An address found before the offer was sent waits for it.
      if (offered) send({ ice: e.candidate.toJSON() })
      else early.push(e.candidate.toJSON())
    }
    await pc.setLocalDescription(await pc.createOffer())
    send({ sdp: pc.localDescription!.toJSON() })
    offered = true
    for (const ice of early) send({ ice })
    const signals = new Signals(pc)
    let waiting = true
    // The host's answer and addresses, until both channels are open.
    void (async () => {
      while (waiting) {
        let messages: { from: string; data: Signal }[]
        try {
          messages = await ask(this.base, 'inbox', { code, who: joined.guest })
        } catch (err) {
          // No room any more: the join fails at its timeout. Otherwise, asked again.
          if ((err as { status?: number }).status === 404) return
          await new Promise((r) => setTimeout(r, 500))
          continue
        }
        for (const { data } of messages) {
          try {
            if (data.sdp) await signals.describe(data.sdp)
            else if (data.ice) await signals.address(data.ice)
          } catch {}
        }
      }
    })()
    try {
      await new Promise<void>((resolve, reject) => {
        // The host answered and the browsers tried each other's addresses (checking), or not.
        const timer = setTimeout(() => reject(new Error(pc.iceConnectionState === 'new' ? 'The host\'s game did not answer.' : NO_DIRECT_ROUTE)), JOIN_MS)
        // Every address tried and none reached: no need to wait for the timeout.
        pc.oniceconnectionstatechange = () => {
          if (pc.iceConnectionState !== 'failed') return
          clearTimeout(timer)
          reject(new Error(NO_DIRECT_ROUTE))
        }
        const check = () => {
          if (ctl.readyState === 'open' && play.readyState === 'open') {
            clearTimeout(timer)
            resolve()
          }
        }
        ctl.onopen = check
        play.onopen = check
      })
    } catch (err) {
      release()
      throw err
    } finally {
      waiting = false
    }
    return new Link(pc, ctl, play, release)
  }

  /**
   * A new connection, kept until it is released (closed and forgotten): every connection is
   * closed when online play stops, and one that ended is not kept until then.
   */
  private connect(iceServers: RTCIceServer[]): [RTCPeerConnection, () => void] {
    const pc = new RTCPeerConnection({ iceServers })
    this.links.add(pc)
    return [pc, () => {
      this.links.delete(pc)
      pc.close()
    }]
  }

  shutdown() {
    this.shut = true
    this.room = null
    for (const room of [...this.rooms]) this.end(room)
    for (const pc of this.links) pc.close()
    this.links.clear()
  }
}
