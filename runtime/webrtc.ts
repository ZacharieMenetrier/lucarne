// Connections between browsers: WebRTC data channels, found through a meeting point (see
// server/meet.mjs). Each connection has two channels: `ctl`, reliable and in order, for
// hello and goodbye; `play`, which never resends and keeps no order, for pictures and
// buttons (a late picture is worth nothing: the next one is already on its way).
//
// The meeting point only passes the first messages (the offer, the answer, the addresses
// each browser can be reached at); then the two browsers talk directly. Locally (`lucarne
// dev`, two windows on one Mac or on one network) they reach each other with no help; online,
// the meeting point also gives the servers that relay when they cannot (STUN, TURN).

import type { Network, Peer } from './net'

/** How long joining waits for the host's browser to answer. */
const JOIN_MS = 15000

interface Signal {
  sdp?: RTCSessionDescriptionInit
  ice?: RTCIceCandidateInit
}

/** Two data channels to one other browser. */
class Link implements Peer {
  onControl: (text: string) => void = () => {}
  onPlay: (text: string) => void = () => {}
  onClose: (lost: boolean) => void = () => {}
  private closed = false
  private byeSent = false

  constructor(
    readonly pc: RTCPeerConnection,
    readonly ctl: RTCDataChannel,
    readonly play: RTCDataChannel,
  ) {
    ctl.onmessage = (e) => this.onControl(String(e.data))
    play.onmessage = (e) => this.onPlay(String(e.data))
    const lost = () => this.finish(true)
    ctl.onclose = () => this.finish(!this.byeSent)
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') lost()
    })
  }

  sendControl(text: string) {
    if (this.ctl.readyState !== 'open') return
    if (text.includes('"bye"')) this.byeSent = true
    this.ctl.send(text)
  }

  sendPlay(text: string) {
    // A full buffer means the other side does not keep up: this picture is skipped.
    if (this.play.readyState !== 'open' || this.play.bufferedAmount > 256 * 1024) return
    this.play.send(text)
  }

  close() {
    // The goodbye goes before the connection closes.
    setTimeout(() => this.pc.close(), 50)
    this.finish(false)
  }

  private finish(lost: boolean) {
    if (this.closed) return
    this.closed = true
    this.onClose(lost)
  }
}

/** The meeting point's routes, at `base` (`/__lucarne/meet` in `lucarne dev`). */
async function ask<T>(base: string, route: string, body: unknown): Promise<T> {
  const res = await fetch(`${base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const answer = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) {
    const err = new Error(answer.error ?? `Error ${res.status}`) as Error & { status: number }
    err.status = res.status
    throw err
  }
  return answer
}

export class WebNetwork implements Network {
  private room: { code: string; key: string; ice: RTCIceServer[] } | null = null
  private readonly links = new Set<RTCPeerConnection>()

  constructor(private readonly base: string) {}

  async host(version: string, onPeer: (peer: Peer) => void): Promise<string> {
    if (this.room) return this.room.code
    let room: { code: string; key: string; ice: RTCIceServer[] }
    try {
      room = await ask(this.base, 'host', { version })
    } catch {
      throw new Error('The meeting point could not be reached.')
    }
    this.room = room
    void this.listen(room, onPeer)
    return room.code
  }

  /** The host reads its messages for as long as its room lives: each guest's offer and addresses. */
  private async listen(room: { code: string; key: string; ice: RTCIceServer[] }, onPeer: (peer: Peer) => void) {
    const guests = new Map<string, RTCPeerConnection>()
    while (this.room === room) {
      let messages: { from: string; data: Signal }[]
      try {
        messages = await ask(this.base, 'inbox', { code: room.code, who: 'host', key: room.key })
      } catch (err) {
        if ((err as { status?: number }).status === 404) return
        await new Promise((r) => setTimeout(r, 1000))
        continue
      }
      for (const { from, data } of messages) {
        let pc = guests.get(from)
        if (!pc) {
          pc = new RTCPeerConnection({ iceServers: room.ice })
          this.links.add(pc)
          guests.set(from, pc)
          const send = (data: Signal) => void ask(this.base, 'send', { code: room.code, from: 'host', key: room.key, to: from, data }).catch(() => {})
          pc.onicecandidate = (e) => e.candidate && send({ ice: e.candidate.toJSON() })
          const channels: Record<string, RTCDataChannel> = {}
          const made = pc
          let reported = false
          pc.ondatachannel = (e) => {
            channels[e.channel.label] = e.channel
            const check = () => {
              if (reported || channels.ctl?.readyState !== 'open' || channels.play?.readyState !== 'open') return
              reported = true
              onPeer(new Link(made, channels.ctl, channels.play))
            }
            e.channel.onopen = check
            check()
          }
        }
        const p = pc
        try {
          if (data.sdp) {
            await p.setRemoteDescription(data.sdp)
            const answer = await p.createAnswer()
            await p.setLocalDescription(answer)
            void ask(this.base, 'send', { code: room.code, from: 'host', key: room.key, to: from, data: { sdp: p.localDescription!.toJSON() } }).catch(() => {})
          } else if (data.ice) await p.addIceCandidate(data.ice)
        } catch {
          // A broken offer: that guest's join fails on its side.
        }
      }
    }
  }

  closeRoom() {
    const room = this.room
    if (!room) return
    void ask(this.base, 'close', { code: room.code, key: room.key }).catch(() => {})
  }

  async join(code: string, version: string): Promise<Peer> {
    let joined: { guest: string; ice: RTCIceServer[] }
    try {
      joined = await ask(this.base, 'join', { code, version })
    } catch (err) {
      const status = (err as { status?: number }).status
      if (status === 404) throw new Error(`There is no game with the code ${code}.`)
      if (status === 409) throw new Error('That game is another version of this one: both must be the same to play together.')
      throw new Error('The meeting point could not be reached.')
    }
    const pc = new RTCPeerConnection({ iceServers: joined.ice })
    this.links.add(pc)
    const ctl = pc.createDataChannel('ctl', { ordered: true })
    const play = pc.createDataChannel('play', { ordered: false, maxRetransmits: 0 })
    const send = (data: Signal) => ask(this.base, 'send', { code, from: joined.guest, to: 'host', data }).catch(() => {})
    pc.onicecandidate = (e) => e.candidate && void send({ ice: e.candidate.toJSON() })
    await pc.setLocalDescription(await pc.createOffer())
    void send({ sdp: pc.localDescription!.toJSON() })
    let waiting = true
    // The host's answer and addresses, until both channels are open.
    void (async () => {
      while (waiting) {
        let messages: { from: string; data: Signal }[]
        try {
          messages = await ask(this.base, 'inbox', { code, who: joined.guest })
        } catch {
          return
        }
        for (const { data } of messages) {
          try {
            if (data.sdp) await pc.setRemoteDescription(data.sdp)
            else if (data.ice) await pc.addIceCandidate(data.ice)
          } catch {}
        }
      }
    })()
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('The connection could not be made.')), JOIN_MS)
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
      pc.close()
      throw err
    } finally {
      waiting = false
    }
    return new Link(pc, ctl, play)
  }

  shutdown() {
    const room = this.room
    this.room = null
    if (room) void ask(this.base, 'end', { code: room.code, key: room.key }).catch(() => {})
    for (const pc of this.links) pc.close()
    this.links.clear()
  }
}
