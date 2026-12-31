// What a player does: the controller's buttons from the keyboard and gamepads, the pointers
// from fingers and the mouse, the device used last, and scripts waiting for a tap.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeCanvas } from './browser'
import { loadGame, playGame, updateGame } from '../runtime/engine'
import { Input, forceInput, input, listenInput, padKind, readLocal, sampleInput, type Held } from '../runtime/input'
import { players } from '../runtime/players'
import { Runner } from '../runtime/runner'
import { Service, use } from '../runtime/services'
import { press, tap, wait, waitingScripts, type Script } from '../runtime/scripts'
import { Actor, spawn } from '../runtime/world'
import type { Pointer } from '../runtime/input'

beforeEach(() => loadGame({}))

/** Updates the game `n` times holding that, as the runner does. */
function step(n = 1, held: Held = { buttons: [] }) {
  forceInput(held)
  try {
    for (let i = 0; i < n; i++) {
      sampleInput()
      updateGame()
    }
  } finally {
    forceInput(null)
  }
}

const finger = (x: number, y: number, down = true, id = 0) => ({ id, x, y, down })

describe('pointers', () => {
  it('press when they start touching, stay the same object, and are released once when lifted', () => {
    const i = new Input()
    i.feed({ buttons: [], pointers: [finger(10, 20)] })
    const p = i.pointers[0]
    expect([p.id, p.x, p.y, p.down, p.pressed, p.released]).toEqual([0, 10, 20, true, true, false])
    i.feed({ buttons: [], pointers: [finger(12, 22)] })
    expect(i.pointers[0]).toBe(p)
    expect([p.x, p.y, p.down, p.pressed]).toEqual([12, 22, true, false])
    // Lifted (gone from the list): released for one update, where it was, then gone.
    i.feed({ buttons: [] })
    expect(i.pointers).toEqual([p])
    expect([p.x, p.y, p.down, p.released]).toEqual([12, 22, false, true])
    i.feed({ buttons: [] })
    expect(i.pointers).toEqual([])
  })

  it('include a mouse that hovers without pressing', () => {
    const i = new Input()
    i.feed({ buttons: [], pointers: [finger(5, 5, false)] })
    expect([i.pointers[0].down, i.pointers[0].pressed]).toEqual([false, false])
    i.feed({ buttons: [], pointers: [finger(5, 5, true)] })
    expect(i.pointers[0].pressed).toBe(true)
    i.feed({ buttons: [], pointers: [finger(5, 5, false)] })
    expect([i.pointers[0].down, i.pointers[0].released]).toEqual([false, true])
  })
})

describe("this machine's screen", () => {
  afterEach(() => listenInput(null))

  /** A game of 100 × 50 shown at ×3. */
  function screenAt() {
    const c = fakeCanvas(300, 150)
    listenInput({ canvas: c.canvas, width: 100, height: 50 })
    return c
  }

  it('gives the pointers in game pixels, and a quick tap between two reads still presses', () => {
    const { send } = screenAt()
    send('pointerdown', { clientX: 31, clientY: 62 })
    send('pointerup', { clientX: 31, clientY: 62 })
    const read = readLocal()
    expect(read.pointers).toEqual([{ id: 1, x: 10, y: 20, down: true }])
    expect(read.device).toBe('touch')
    // Lifted: gone at the next read.
    expect(readLocal().pointers).toEqual([])
  })

  it('takes the keys when pressed: in an iframe whose page took them, a press gives them back', () => {
    const w = window as unknown as { focus: () => void }
    const before = w.focus
    let focused = 0
    w.focus = () => focused++
    try {
      const { send } = screenAt()
      send('pointerdown', { clientX: 31, clientY: 62 })
      expect(focused).toBe(1)
    } finally {
      w.focus = before
    }
  })

  it('follows a finger that moves, and several at once', () => {
    const { send } = screenAt()
    send('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 })
    send('pointerdown', { pointerId: 2, clientX: 297, clientY: 147 })
    send('pointermove', { pointerId: 1, clientX: 30, clientY: 3 })
    expect(readLocal().pointers).toEqual([
      { id: 1, x: 10, y: 1, down: true },
      { id: 2, x: 99, y: 49, down: true },
    ])
  })

  it('keeps the mouse while it is over the screen, and only a press makes it the device', () => {
    const { send } = screenAt()
    send('pointerdown', { pointerId: 5, pointerType: 'touch', clientX: 3, clientY: 3 })
    send('pointerup', { pointerId: 5, pointerType: 'touch', clientX: 3, clientY: 3 })
    readLocal()
    send('pointermove', { pointerId: 9, pointerType: 'mouse', clientX: 6, clientY: 6 })
    let read = readLocal()
    expect(read.pointers).toEqual([{ id: 9, x: 2, y: 2, down: false }])
    expect(read.device).toBe('touch')
    // The right button is the browser's.
    send('pointerdown', { pointerId: 9, pointerType: 'mouse', button: 2, clientX: 6, clientY: 6 })
    expect(readLocal().pointers![0].down).toBe(false)
    send('pointerdown', { pointerId: 9, pointerType: 'mouse', clientX: 6, clientY: 6 })
    read = readLocal()
    expect([read.pointers![0].down, read.device]).toEqual([true, 'mouse'])
    send('pointerup', { pointerId: 9, pointerType: 'mouse', clientX: 6, clientY: 6 })
    expect(readLocal().pointers).toEqual([{ id: 9, x: 2, y: 2, down: false }])
    send('pointerleave', { pointerId: 9, pointerType: 'mouse' })
    expect(readLocal().pointers).toEqual([])
  })
})

describe('gamepads', () => {
  const nav = navigator as { getGamepads?: () => unknown[] }
  afterEach(() => {
    delete nav.getGamepads
  })

  /** A pad with these buttons pressed (standard mapping) and its left stick at (x, y). */
  function pad(id: string, pressed: number[], x = 0, y = 0) {
    return { id, index: 0, axes: [x, y, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })) }
  }

  it('give the buttons by place, the shoulders from bumpers and triggers, and the stick as the D-pad', () => {
    nav.getGamepads = () => [pad('Pro Controller', [1, 6, 9], -0.7, 0.2)]
    const read = readLocal()
    expect([...read.buttons].sort()).toEqual(['east', 'l', 'left', 'start'])
    nav.getGamepads = () => [pad('Pro Controller', [], 0.4, 0.6)]
    expect([...readLocal().buttons]).toEqual(['down'])
  })

  it('say who made them once one is pressed', () => {
    nav.getGamepads = () => [null, pad('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', [0])]
    expect(readLocal().device).toBe('xbox')
    expect(padKind('Pro Controller')).toBe('nintendo')
    expect(padKind('057e-2009-Pro Controller')).toBe('nintendo')
    expect(padKind('DualSense Wireless Controller')).toBe('playstation')
    expect(padKind('054c-09cc-Wireless Controller')).toBe('playstation')
    expect(padKind('8BitDo SN30 Pro')).toBe('gamepad')
  })
})

describe('the keyboard', () => {
  it('has the D-pad on the arrows and W A S D, south on Space and Z, the rest around them', () => {
    const listeners = new Map<string, (e: unknown) => void>()
    const w = window as unknown as { addEventListener: unknown }
    const before = w.addEventListener
    w.addEventListener = (type: string, fn: (e: unknown) => void) => listeners.set(type, fn)
    try {
      listenInput({ canvas: fakeCanvas(10, 10).canvas, width: 10, height: 10 })
      const down = (...codes: string[]) => {
        for (const code of codes) listeners.get('keydown')!({ code, target: null, preventDefault() {} })
        const held = [...readLocal().buttons]
        for (const code of codes) listeners.get('keyup')!({ code, target: null, preventDefault() {} })
        return held
      }
      expect(down('KeyW', 'KeyA')).toEqual(['up', 'left'])
      expect(down('KeyS', 'KeyD')).toEqual(['down', 'right'])
      expect(down('ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight')).toEqual(['up', 'left', 'down', 'right'])
      expect(down('Space')).toEqual(['south'])
      expect(down('KeyZ')).toEqual(['south'])
      expect(down('KeyQ', 'KeyE', 'KeyX', 'KeyC', 'KeyV', 'ShiftLeft', 'Enter')).toEqual(['l', 'r', 'east', 'west', 'north', 'select', 'start'])
      expect(down('KeyF', 'KeyR')).toEqual([])
      listeners.get('keydown')!({ code: 'KeyW', target: null, preventDefault() {} })
      const read = readLocal()
      expect(read.device).toBe('keyboard')
    } finally {
      w.addEventListener = before
      listenInput(null)
    }
  })
})

describe('the names of the keys', () => {
  it('are QWERTY until the keyboard says otherwise; an AZERTY letter pressed names them all; the browser\'s layout wins', async () => {
    const listeners = new Map<string, (e: unknown) => void>()
    const w = window as unknown as { addEventListener: unknown }
    const before = w.addEventListener
    w.addEventListener = (type: string, fn: (e: unknown) => void) => listeners.set(type, fn)
    const nav = navigator as unknown as { keyboard?: unknown }
    const key = (code: string, key: string) => listeners.get('keydown')!({ code, key, target: null, preventDefault() {} })
    try {
      listenInput({ canvas: fakeCanvas(10, 10).canvas, width: 10, height: 10 })
      const names = () => {
        const p = new Input()
        p.feed(readLocal())
        return (['south', 'east', 'west', 'north', 'l', 'r', 'left', 'select', 'start'] as const).map((b) => p.key(b))
      }
      expect(names()).toEqual(['Space', 'X', 'C', 'V', 'Q', 'E', '←', 'Shift', 'Enter'])
      // The X of QWERTY says nothing: X is X on AZERTY too.
      key('KeyX', 'x')
      expect(names().slice(1, 6).join('')).toBe('XCVQE')
      // The key where QWERTY has W prints Z: AZERTY, whose Q key prints A. A dead key or a name is no letter.
      key('BracketLeft', 'Dead')
      key('KeyW', 'z')
      expect(names().slice(0, 6).join(' ')).toBe('Space X C V A E')
      // The browser's layout, read when the game listens, says better than any guess.
      nav.keyboard = { getLayoutMap: async () => new Map([['KeyX', 'x'], ['KeyC', 'j'], ['KeyV', 'k'], ['KeyQ', "'"], ['KeyE', '.']]) }
      listenInput({ canvas: fakeCanvas(10, 10).canvas, width: 10, height: 10 })
      await Promise.resolve()
      await Promise.resolve()
      expect(names().slice(1, 6).join('')).toBe("XJK'.")
    } finally {
      delete nav.keyboard
      w.addEventListener = before
      listenInput(null)
    }
  })

  it('are what the player sends, checked by the type', () => {
    const p = new Input()
    p.feed({ buttons: [], keys: 'XCVAE' })
    expect(p.key('l')).toBe('A')
    p.feed({ buttons: [] })
    expect(p.key('l')).toBe('A')
    expect(p.key('south')).toBe('Space')
    expect(() => p.key('jump' as never)).toThrow('no such button')
  })
})

describe('tap()', () => {
  const PLAY = { x: 10, y: 10, width: 20, height: 10 }

  it('waits for a touch that starts in its area, gives it, and takes it', async () => {
    const log: unknown[] = []
    let taken: Pointer | null = null
    class Menu extends Service {
      create() {
        this.start(this.menu())
      }
      *menu(): Script {
        taken = yield* tap(PLAY)
        log.push(`play at ${taken.x},${taken.y}`)
      }
    }
    class Hero extends Actor {
      create() {
        this.start(this.look())
      }
      *look(): Script {
        for (;;) {
          const p = yield* tap()
          log.push(`hero at ${p.x},${p.y}`)
        }
      }
    }
    await playGame({}, async () => ({ services: { menu: Menu }, actors: { hero: Hero } }), 1)
    use(Menu)
    spawn(Hero)
    expect(waitingScripts().map((w) => w.waiting)).toEqual(['tap 10,10 20×10', 'tap'])
    // Outside the area: the menu waits on, the hero's tap() takes it.
    step(1, { buttons: [], pointers: [finger(5, 5)] })
    expect(log).toEqual(['hero at 5,5'])
    step(1)
    // Inside: the menu, which waited first, takes it; the hero does not see it.
    step(1, { buttons: [], pointers: [finger(29, 19)] })
    expect(log).toEqual(['hero at 5,5', 'play at 29,19'])
    expect(input.pointers[0]).toBe(taken)
    expect(input.pointers[0].pressed).toBe(false)
  })

  it('refuses an area that is not one', async () => {
    let error = ''
    class Menu extends Service {
      create() {
        this.start(this.menu())
      }
      *menu(): Script {
        try {
          yield* tap({ x: 1 } as never)
        } catch (err) {
          error = (err as Error).message
        }
      }
    }
    await playGame({}, async () => ({ services: { menu: Menu } }), 1)
    use(Menu)
    expect(error).toContain('an area of the screen, in game pixels')
  })

  it("waits for one player's tap with player.tap()", async () => {
    const log: string[] = []
    class Menu extends Service {
      create() {
        this.start(this.menu())
      }
      *menu(): Script {
        const p = yield* players[0].tap()
        log.push(`${p.x}`)
      }
    }
    await playGame({}, async () => ({ services: { menu: Menu } }), 1)
    use(Menu)
    step(1, { buttons: [], pointers: [finger(3, 4)] })
    expect(log).toEqual(['3'])
  })
})

describe('input.hold()', () => {
  it("holds buttons for the next update, with the player's own, and a script waiting takes the press", async () => {
    const log: string[] = []
    let pad = false
    class Pad extends Service {
      create() {
        this.start(this.read())
        this.start(this.talk())
      }
      /** A touch pad of the game's own: a finger anywhere holds east. */
      *read(): Script {
        for (;;) {
          if (input.pointers.some((p) => p.down)) input.hold('east')
          yield wait()
        }
      }
      *talk(): Script {
        yield press('east')
        log.push('talked')
      }
    }
    class Hero extends Actor {
      create() {
        this.start(this.look())
      }
      *look(): Script {
        for (;;) {
          yield wait()
          log.push(`${input.down('east')} ${input.pressed('east')} ${input.x}`)
          if (pad) input.hold('right')
        }
      }
    }
    await playGame({}, async () => ({ services: { pad: Pad }, actors: { hero: Hero } }), 1)
    use(Pad)
    spawn(Hero)
    step(1, { buttons: [], pointers: [finger(1, 1)] })
    // Held from the next update on: the waiting script took the press, the hero sees it held.
    step(1, { buttons: [], pointers: [finger(1, 1)] })
    step(1)
    step(1)
    expect(log).toEqual(['false false 0', 'talked', 'true false 0', 'true false 0', 'false false 0'])
    // Directions held by the code move like the keys.
    pad = true
    log.length = 0
    step(2)
    expect(log).toEqual(['false false 0', 'false false 1'])
  })

  it('refuses a button that is not one, and holding while drawing', async () => {
    let error = ''
    let inUi = false
    class Game extends Service {
      create() {
        try {
          input.hold('action' as never)
        } catch (err) {
          error = (err as Error).message
        }
      }
      ui() {
        if (inUi) input.hold('south')
      }
    }
    await playGame({}, async () => ({ services: { game: Game } }), 1)
    expect(error).toContain('input.hold("action"): no such button. The buttons are left, right')
    inUi = true
    expect(() => updateGame()).toThrow('input.hold() during ui()')
  })
})

describe('lucarne.step', () => {
  it('holds pointers and a device, each pointer by its place in the list', async () => {
    const seen: string[] = []
    class Game extends Service {
      create() {
        this.start(this.watch())
      }
      *watch(): Script {
        for (;;) {
          yield* tap()
          seen.push(`${input.device} ${input.pointers.map((p) => `${p.id}:${p.x},${p.y}`).join(' ')}`)
        }
      }
    }
    const r = new Runner(fakeCanvas(100, 50).canvas, (e) => { throw e }, async (seed) => {
      await playGame({}, async () => ({ services: { game: Game } }), seed)
    }, 1, { width: 100, height: 50 })
    await r.start()
    await r.step(1, { pointers: [{ x: 4.6, y: 5 }] })
    await r.step(1, { device: 'nintendo' })
    expect(input.device).toBe('nintendo')
    await r.step(1, { 1: { pointers: [{ x: 1, y: 1, down: false }, { x: 2, y: 2 }] } })
    expect(seen).toEqual(['touch 0:4,5', 'touch 0:1,1 1:2,2'])
    r.stop()
  })

  it('refuses a button that is not one', async () => {
    const r = new Runner(fakeCanvas(100, 50).canvas, (e) => { throw e }, async (seed) => {
      await playGame({}, async () => ({}), seed)
    }, 1, { width: 100, height: 50 })
    await r.start()
    await expect(r.step(1, ['action' as never])).rejects.toThrow('step("action"): no such button')
    await expect(r.step(1, { buttons: ['A' as never] })).rejects.toThrow('step("A"): no such button')
    r.stop()
  })

  it('lets go of a drag when the game is paused and resumed: the finger was lifted meanwhile', async () => {
    let following = ''
    class Game extends Service {
      create() {
        this.start(this.follow())
      }
      *follow(): Script {
        const f = yield* tap()
        following = 'down'
        while (f.down) yield wait()
        following = 'lifted'
      }
    }
    const r = new Runner(fakeCanvas(100, 50).canvas, (e) => { throw e }, async (seed) => {
      await playGame({}, async () => ({ services: { game: Game } }), seed)
    }, 1, { width: 100, height: 50 })
    await r.start()
    await r.step(2, { pointers: [{ x: 4, y: 5 }] })
    expect(following).toBe('down')
    r.resume()
    r.pause()
    await r.step(2)
    expect(following).toBe('lifted')
    r.stop()
  })
})
