// What the AI handle (window.lucarne) says of a running game: its actors and services as JSON.

import { describe, expect, it } from 'vitest'
import { describeActors, describeBoxes, describeServices, plain } from '../editor/src/play/handle'
import { animation } from '../runtime/animation'
import { loadGame, startGame, updateGame } from '../runtime/engine'
import { parseSettings } from '../runtime/game'
import { setMaps } from '../runtime/maps'
import { signal, wait, type Script } from '../runtime/scripts'
import { Service, registerServices } from '../runtime/services'
import { sprite } from '../runtime/sprites'
import { number, oneOf } from '../runtime/values'
import { Actor, registerActors, spawn } from '../runtime/world'

const sheet = {} as CanvasImageSource

describe('the AI handle', () => {
  it('lists each actor with its id, map, declared values, then its plain fields as JSON', () => {
    loadGame({ sprites: [{ name: 'walk', frameWidth: 8, frameHeight: 8, durations: [100, 100], sheet }] })
    class Guard extends Actor.with({ speed: number(0.5), mode: oneOf('idle', 'patrol'), box: { x: -2, y: -2, width: 4, height: 2 } }) {
      body = animation(sprite('walk'))
      spotted = signal()
      friend: Actor | null = null
      seen = new Map()
      #secret = 1
      peek() {
        return this.#secret
      }
    }
    registerActors({ guard: Guard })
    setMaps(16, [], [{ name: 'room', x: 0, y: 0, width: 4, height: 4, tilesets: [], planes: [new Uint32Array(16)], actors: [
      { actor: 'guard', id: 'aaaaaaaa', x: 8, y: 8, values: { mode: 'patrol' } },
      { actor: 'guard', id: 'bbbbbbbb', x: 24, y: 8, values: {} },
    ], sprites: [] }])
    class Inventory extends Service {
      coins = 3
      items = ['key']
      changed = signal()
    }
    registerServices({ inventory: Inventory })
    startGame()
    const [a, b] = describeActors()
    expect(a).toEqual({
      actor: 'guard', id: 'aaaaaaaa', map: 'room', x: 8, y: 8, layer: 'main', speed: 0.5, mode: 'patrol',
      body: { sprite: 'walk', frame: 0, speed: 1 }, spotted: 'signal', friend: null, box: { x: 6, y: 6, width: 4, height: 2, tag: 'solid' },
    })
    expect(b.mode).toBe('idle')
    expect(describeServices()).toEqual({ inventory: { coins: 3, items: ['key'], changed: 'signal' } })
  })

  it('turns actors into their name and id, and leaves out what has no plain form', () => {
    expect(plain({ a: 1.23456, f: () => 1, m: new Map(), n: NaN })).toEqual({ a: 1.235, n: 'NaN' })
  })

  it('shows sprites by name, placed ones with where they are, and boxes with their tag', () => {
    loadGame({ sprites: [{ name: 'walk', frameWidth: 8, frameHeight: 8, durations: [100, 100], sheet }] })
    expect(plain(sprite('walk'))).toBe('walk')
    expect(plain(sprite('walk', 1).at(2, 3, true))).toEqual({ sprite: 'walk', frame: 1, x: 2, y: 3, flipX: true })
    expect(plain({ x: 1, y: 2, width: 3, height: 4 })).toEqual({ x: 1, y: 2, width: 3, height: 4 })
  })

  it('lists the physics boxes, then the areas the last update occupied, in the world', () => {
    loadGame({ settings: { ...parseSettings(null), tags: ['solid', 'hurt'] } })
    class Slime extends Actor.with({ box: { x: -2, y: -2, width: 4, height: 2 } }) {
      create() {
        this.start(this.live())
      }
      *live(): Script {
        for (;;) {
          this.occupy('hurt', { x: -4, y: -6, width: 8, height: 6 })
          yield wait()
        }
      }
    }
    spawn(Slime, { x: 10, y: 20 })
    updateGame()
    expect(describeBoxes()).toEqual([
      { actor: 'Slime', id: null, kind: 'box', tag: 'solid', x: 8, y: 18, width: 4, height: 2 },
      { actor: 'Slime', id: null, kind: 'area', tag: 'hurt', x: 6, y: 14, width: 8, height: 6 },
    ])
  })
})
