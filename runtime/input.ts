// What a player does: a controller's buttons, and pointers (fingers and the mouse). The game
// never sees a key, a gamepad's index or a DOM event.
//
// The controller is a fixed one, a SNES pad: a D-pad, four face buttons, two shoulders,
// select and start, all digital. The face buttons are named by where they are (`south`,
// `east`, `west`, `north`), not by the letters printed on them: the letters differ between
// pads (A is the bottom button on an Xbox pad, the right one on a Nintendo pad), the places
// don't. A game that writes "Press A" reads `input.device` and draws the right letter.
// Keyboard and gamepads map onto it the same way in every game (KEYS, PAD): there is nothing
// to configure. Digital like a SNES: a stick moves the D-pad, never by a fraction, so a game
// plays the same with a keyboard, a gamepad, or the touch controls it draws.
//
// Pointers are positions on the game's screen, in game pixels. The engine never decides what
// a touch means: the game knows where it drew its buttons, and finds what is under a finger
// in the world with the camera and `actorsIn()`.
//
// The keys are places too, but a prompt writes what is printed on them: `input.key(button)`
// is the letter on the player's own keyboard ('A' for `l` on a French one). The browser
// gives a keyboard's layout in Chromium (Chrome, Edge, the desktop app); elsewhere (Safari,
// Firefox) the keys pressed say what they print, and one letter of AZERTY pressed says the
// rest of them. Until then, the keys are named as on QWERTY.
//
// The state is read once per update, so it never changes in the middle of one.
//
// The game's code can hold buttons too (`input.hold`): the touch controls a game draws press
// the same buttons as the keyboard and the pad, so everything that reads buttons works with
// them.
//
// Each player has their own (`player.input`): `input` is player 1's, the person at the
// machine running the game. A guest's buttons and pointers come over the network (see net.ts):
// read on the guest's machine, the same way.

import { checkChange } from './phase'
import { currentUpdate } from './time'

export type Button =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'south'
  | 'east'
  | 'west'
  | 'north'
  | 'l'
  | 'r'
  | 'select'
  | 'start'

/** Every button, in a fixed order (the network sends them as bits in this order). */
export const BUTTONS: readonly Button[] = ['left', 'right', 'up', 'down', 'south', 'east', 'west', 'north', 'l', 'r', 'select', 'start']

/** A button named outside the type checker (a script, the AI handle): throws, saying `where`, for no such button. */
export function checkButton(b: unknown, where: string): Button {
  if (!BUTTONS.includes(b as Button)) throw new Error(`${where}(${JSON.stringify(b)}): no such button. The buttons are ${BUTTONS.join(', ')}.`)
  return b as Button
}

/**
 * What a player used last: the keyboard, a gamepad (by who made it, so its letters can be
 * drawn; 'gamepad' when it is not recognised), a finger or the mouse. A game shows its touch
 * controls on 'touch', and draws its prompts for the pad in hand.
 */
export type Device = 'keyboard' | 'xbox' | 'playstation' | 'nintendo' | 'gamepad' | 'touch' | 'mouse'

/** Every device, in a fixed order (the network sends one by its place here). */
export const DEVICES: readonly Device[] = ['keyboard', 'xbox', 'playstation', 'nintendo', 'gamepad', 'touch', 'mouse']

/**
 * Physical keys (`KeyboardEvent.code`, the same places on every layout: W A S D on QWERTY
 * are Z Q S D on AZERTY). One layout for both ways a keyboard is played. With the mouse, the
 * left hand is on W A S D (the D-pad), its thumb on Space (`south`), the shoulders on Q and E
 * beside it and the other face buttons on X C V under it. With the arrows, the right hand is
 * on them and the left on the bottom row, Z X C V (the face buttons) and Space. Esc is left to
 * the editor, which pauses with it.
 */
const KEYS: Record<string, Button> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  KeyA: 'left',
  KeyD: 'right',
  KeyW: 'up',
  KeyS: 'down',
  Space: 'south',
  KeyZ: 'south',
  KeyX: 'east',
  KeyC: 'west',
  KeyV: 'north',
  KeyQ: 'l',
  KeyE: 'r',
  ShiftLeft: 'select',
  ShiftRight: 'select',
  Enter: 'start',
}

/**
 * A gamepad's buttons, by the browser's standard mapping, which numbers them by place: 0 is
 * the bottom face button whatever is printed on it. Each side's bumper and trigger are the
 * same shoulder: a SNES has one on each side.
 */
const PAD: readonly (readonly [number, Button])[] = [
  [0, 'south'],
  [1, 'east'],
  [2, 'west'],
  [3, 'north'],
  [4, 'l'],
  [5, 'r'],
  [6, 'l'],
  [7, 'r'],
  [8, 'select'],
  [9, 'start'],
  [12, 'up'],
  [13, 'down'],
  [14, 'left'],
  [15, 'right'],
]

/** The buttons on letter keys, whose names depend on the layout, in a fixed order (sent online in it). */
export const LETTER_BUTTONS: readonly Button[] = ['east', 'west', 'north', 'l', 'r']

/**
 * The keys of the other buttons: the same on every keyboard. The D-pad is named by the arrows
 * and `south` by Space, the keys both hands' layouts share (W A S D and Z press them too).
 */
const FIXED_KEYS: Partial<Record<Button, string>> = { left: '←', right: '→', up: '↑', down: '↓', south: 'Space', select: 'Shift', start: 'Enter' }

/** Each letter button's key on QWERTY, the names until the keyboard says otherwise. */
const QWERTY = 'XCVQE'

/**
 * Layouts that move the letter keys the buttons are on, told by one key pressed: the
 * button's names on them, in LETTER_BUTTONS' order. Dvorak and others are known only through
 * the browser's layout, or from each key pressed.
 */
const LAYOUTS: readonly { tells: Readonly<Record<string, string>>; keys: string }[] = [
  // AZERTY (French, Belgian): A and Q, Z and W change places; M is right of L. (QWERTZ moves
  // no letter a button is named by.)
  { tells: { KeyQ: 'A', KeyA: 'Q', KeyW: 'Z', KeyZ: 'W', Semicolon: 'M' }, keys: 'XCVAE' },
]

/** How far the left stick must go to press a direction: halfway, like a D-pad pressed. */
const STICK_PRESS = 0.5

/** A pointer as read for one update: where it is, and whether it presses. */
export interface PointerAt {
  /** The same for as long as the finger touches (the mouse keeps one). */
  id: number
  /** On the game's screen, in game pixels (whole numbers; outside it while a drag goes past its edges). */
  x: number
  y: number
  /** Touching, or the mouse's button held. */
  down: boolean
}

/** What a player holds for an update. */
export interface Held {
  buttons: Iterable<Button>
  /** The pointers on the screen (none when not given). */
  pointers?: readonly PointerAt[]
  /** What they used last: unchanged when not given. */
  device?: Device
  /** What their letter keys print, in LETTER_BUTTONS' order: unchanged when not given. */
  keys?: string
}

/** @internal Nothing held. */
export const NO_HELD: Held = Object.freeze({ buttons: Object.freeze([]) as unknown as Button[] })

/**
 * A finger on the screen, or the mouse: where it is, on the screen, in game pixels. The same
 * object for as long as it touches, so a script can follow a drag:
 *
 *   const finger = yield* tap(PIECE)
 *   while (finger.down) { this.x = camera.x + finger.x; yield wait() }
 *
 * The mouse is there whenever it is over the screen, pressing or not (to hover); a finger only
 * while it touches, and for the update it is lifted (`released`).
 */
export class Pointer {
  #x = 0
  #y = 0
  #down = false
  #began = false
  #ended = false
  #taken = false

  /** @internal Made by the engine only. */
  constructor(readonly id: number) {}

  /** Where it is on the screen, in game pixels: `ui()`'s coordinates. In the world, add the camera's. */
  get x(): number {
    return this.#x
  }
  get y(): number {
    return this.#y
  }
  /** Touching, or the mouse's button held. */
  get down(): boolean {
    return this.#down
  }
  /**
   * It started touching just now (true for one update only). Not when a script waiting for a
   * tap took it (`yield* tap(area)`): one tap does one thing.
   */
  get pressed(): boolean {
    return this.#began && !this.#taken
  }
  /** It was lifted just now (true for one update only). */
  get released(): boolean {
    return this.#ended
  }

  /** @internal Where it is for this update, and whether it presses now. */
  feed(at: PointerAt | null) {
    const was = this.#down
    if (at) {
      this.#x = at.x
      this.#y = at.y
    }
    this.#down = at?.down ?? false
    this.#began = this.#down && !was
    this.#ended = !this.#down && was
    this.#taken = false
  }

  /** @internal A script takes this update's press: `pressed` is false until the next update. */
  take() {
    this.#taken = true
  }
}

/** @internal A gamepad's rumble: how hard, from 0 to 1, and how many updates it lasts. */
export interface Rumble {
  strength: number
  updates: number
}

/** The longest rumble, in updates: 5 seconds, what browsers allow. */
const RUMBLE_MOST = 300

/** One player's buttons and pointers, as the game reads them (`player.input`). */
export class Input {
  /** Horizontal direction: -1 (left), 0 or 1 (right). */
  x = 0
  /** Vertical direction: -1 (up), 0 or 1 (down). */
  y = 0
  /** What the player used last (see `Device`). */
  device: Device = 'keyboard'
  /** @internal What the letter keys print, in LETTER_BUTTONS' order (see `key`). */
  keys = QWERTY
  private now = new Set<Button>()
  private before = new Set<Button>()
  /** Presses a script took this update (see `take`): actors no longer see them. */
  private readonly taken = new Set<Button>()
  /** What the game's code holds for the next update (see `hold`). */
  private readonly holding = new Set<Button>()
  private list: Pointer[] = []
  /** The rumble asked for since the last `takeRumble`, and the one going on: until which update. */
  private asked: Rumble | null = null
  private going = { strength: 0, until: 0 }

  /**
   * The fingers on the screen, and the mouse when it is over it, in the order they came: each
   * with `x`, `y` (game pixels, on the screen), `down`, `pressed` and `released`.
   */
  get pointers(): readonly Pointer[] {
    return this.list
  }

  /** Is the button held? */
  down(button: Button): boolean {
    return this.now.has(button)
  }

  /**
   * Was the button pressed just now (true for one update only)? Not when a script waiting for
   * that press took it (`yield press(button)`): one press does one thing.
   */
  pressed(button: Button): boolean {
    return this.now.has(button) && !this.before.has(button) && !this.taken.has(button)
  }

  /**
   * What is printed on the key that presses the button, on this player's keyboard: what a
   * prompt for the keyboard writes. `'l'` is `'Q'` on QWERTY, `'A'` on AZERTY; `'south'` is
   * `'Space'`, `'left'` `'←'`, `'select'` `'Shift'`, `'start'` `'Enter'`.
   *
   *   if (input.device === 'keyboard') screen.text(`${input.key('east')} Talk`, 8, 8, '#fff')
   *
   * In Chrome, Edge and the desktop app, the browser says the layout. In Safari and Firefox,
   * the keys pressed say it: until a letter is pressed, the names are QWERTY's.
   */
  key(button: Button): string {
    const fixed = FIXED_KEYS[checkButton(button, 'input.key')]
    if (fixed) return fixed
    return [...this.keys][LETTER_BUTTONS.indexOf(button)] ?? QWERTY[LETTER_BUTTONS.indexOf(button)]
  }

  /**
   * Holds these buttons for the next update, as if the player held them too: a game's own
   * controls (a touch pad drawn on the screen, read from the pointers) press the same buttons
   * as the keyboard and the gamepads, so `press()`, `input.pressed` and a script taking a press
   * work with them unchanged. Held for one update: call it on every update the buttons stay
   * held (in a script's loop), and they are let go when it stops.
   *
   *   if (fingerOn(A)) player.input.hold('east')
   */
  hold(...buttons: Button[]) {
    checkChange('input.hold()')
    for (const b of buttons) this.holding.add(checkButton(b, 'input.hold'))
  }

  /**
   * Makes the player's gamepad rumble: how hard, from 0 (nothing) to 1, and for how many
   * updates (60 a second, 300 at most). While it lasts, a weaker one changes nothing, and one
   * as strong or stronger takes its place: a big hit is never cut short by a small one.
   *
   *   input.rumble(0.8, 12)            // a hard hit; for another player, player.input.rumble(…)
   *
   * Only the gamepad the player is using rumbles, if it can: with a keyboard, or on a pad or a
   * browser that cannot, nothing happens. So a game never tells anything by it alone. Changing
   * the game, it works in scripts and `create()`, not in `draw()` or `ui()`.
   */
  rumble(strength: number, updates: number) {
    checkChange('input.rumble()')
    if (typeof strength !== 'number' || !(strength >= 0 && strength <= 1)) throw new Error(`input.rumble(${String(strength)}, …): how hard, a number from 0 (nothing) to 1.`)
    if (!Number.isInteger(updates) || updates < 1 || updates > RUMBLE_MOST) throw new Error(`input.rumble(…, ${String(updates)}): how long, a whole number of updates from 1 to ${RUMBLE_MOST}.`)
    const now = currentUpdate()
    if (!strength || (now < this.going.until && strength < this.going.strength)) return
    this.going = { strength, until: now + updates }
    this.asked = { strength, updates }
  }

  /** @internal The rumble asked for since the last call, if any (see rumble.ts). */
  takeRumble(): Rumble | null {
    const r = this.asked
    this.asked = null
    return r
  }

  /**
   * @internal A script takes this update's press of the button: `pressed` is false for it
   * until the next update (the button is still `down`).
   */
  take(button: Button) {
    this.taken.add(button)
  }

  /** @internal What the player holds for the next update. */
  feed(held: Held) {
    this.before = this.now
    this.now = new Set(held.buttons)
    for (const b of this.holding) this.now.add(b)
    this.holding.clear()
    this.taken.clear()
    if (held.device) this.device = held.device
    if (held.keys) this.keys = held.keys
    this.x = (this.now.has('right') ? 1 : 0) - (this.now.has('left') ? 1 : 0)
    this.y = (this.now.has('down') ? 1 : 0) - (this.now.has('up') ? 1 : 0)
    this.feedPointers(held.pointers ?? [])
  }

  /**
   * The pointers of this update: the ones still there are the same objects, moved; a new id
   * is a new pointer; one that is gone while it pressed stays one more update, `released`.
   */
  private feedPointers(at: readonly PointerAt[]) {
    const next: Pointer[] = []
    for (const a of at) {
      const p = this.list.find((q) => q.id === a.id) ?? new Pointer(a.id)
      p.feed(a)
      next.push(p)
    }
    for (const p of this.list) {
      if (next.includes(p) || !p.down) continue
      p.feed(null)
      next.push(p)
    }
    this.list = next
  }

  /** @internal Nothing held, nothing pressed, no pointer. */
  reset() {
    this.now = new Set()
    this.before = new Set()
    this.taken.clear()
    this.holding.clear()
    this.list = []
    this.asked = null
    this.going = { strength: 0, until: 0 }
    this.x = 0
    this.y = 0
  }
}

/** Player 1's buttons and pointers: the person at the machine running the game. */
export const input = new Input()

// --- The keyboard, gamepads, fingers and mouse of this machine -----------------------

const held = new Set<string>()
/** Keys pressed since the last read, even if already released: a quick tap still counts. */
const tapped = new Set<string>()

/** A pointer of this machine, as the events left it. */
interface Contact extends PointerAt {
  /** It touched since the last read: down for that read, even if lifted already (a quick tap). */
  tapped: boolean
  mouse: boolean
}
/** The fingers and the mouse on the screen, by pointer id, in the order they came. */
const contacts = new Map<number, Contact>()

/** The screen the pointers are on: the canvas, and the game's size in game pixels. */
interface Surface {
  canvas: HTMLCanvasElement
  width: number
  height: number
}
let surface: Surface | null = null

/**
 * Called the moment a key or a pointer of this machine is pressed or let go, before any frame:
 * a guest online sends its buttons at once (see net.ts), not at its next frame. Gamepads are
 * only read, at each frame.
 */
let changed: (() => void) | null = null

/** Calls `fn` whenever this machine's keys or pointers are pressed or let go (null: no more). */
export function whenInputChanges(fn: (() => void) | null) {
  changed = fn
}

/** What this machine used last (see `Device`); its first guess is the screen's (see `firstDevice`). */
let device: Device = 'keyboard'
/** What this machine's keys print, by code (`KeyZ`: 'W'), from the browser's layout. */
let layoutKeys = new Map<string, string>()
/** What the keys pressed on this machine printed, by code. */
const pressedKeys = new Map<string, string>()

/** This machine's letter keys' names, in LETTER_BUTTONS' order (see `Input.key`). */
export function localKeys(): string {
  const layout = LAYOUTS.find((l) => Object.entries(l.tells).some(([code, key]) => pressedKeys.get(code) === key))
  const codes = Object.keys(KEYS)
  return LETTER_BUTTONS.map((b, i) => {
    const code = codes.find((c) => KEYS[c] === b)!
    return layoutKeys.get(code) ?? pressedKeys.get(code) ?? (layout ?? { keys: QWERTY }).keys[i]
  }).join('')
}

/** A key's printed name, as a prompt writes it: a letter in capitals, any other as it is. */
function printed(key: unknown): string | null {
  // One character, not a name ("Dead", "Unidentified", "Shift").
  if (typeof key !== 'string' || [...key].length !== 1 || /[\s\p{C}]/u.test(key)) return null
  return key.toUpperCase()
}

/** Asks the browser what this keyboard's keys print (Chromium only; elsewhere, nothing). */
function readLayout() {
  const keyboard = (typeof navigator !== 'undefined' ? navigator : null) as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } } | null
  keyboard?.keyboard?.getLayoutMap?.()
    .then((map) => {
      const next = new Map<string, string>()
      for (const [code, key] of map) {
        const p = printed(key)
        if (p) next.set(code, p)
      }
      layoutKeys = next
    })
    // Refused in a frame without permission: the keys pressed tell instead.
    .catch(() => {})
}

/** Each gamepad's buttons at the last read, by index: a new press says the pad is in hand. */
const padsBefore = new Map<number, number>()
/** The gamepad pressed last, by index. */
let lastPad = -1

/** Is it a gamepad, of any kind? */
export function isPad(d: Device): boolean {
  return d !== 'keyboard' && d !== 'touch' && d !== 'mouse'
}

/** The gamepad this machine's player is using, when they are: the one pressed last. */
export function padInHand(): Gamepad | null {
  if (!isPad(device) || typeof navigator === 'undefined') return null
  return navigator.getGamepads?.()[lastPad] ?? null
}

/** What this machine's keyboard, gamepads, fingers and mouse hold now (taps since the last read included). */
export function readLocal(): Held {
  const buttons = new Set<Button>()
  for (const code of [...held, ...tapped]) {
    const b = KEYS[code]
    if (b) buttons.add(b)
  }
  tapped.clear()
  // Every gamepad plays for this machine's player: one player per machine.
  for (const pad of (typeof navigator !== 'undefined' && navigator.getGamepads?.()) || []) {
    if (!pad) continue
    let bits = 0
    for (const [i, b] of PAD) {
      if (!pad.buttons[i]?.pressed) continue
      buttons.add(b)
      bits |= 1 << BUTTONS.indexOf(b)
    }
    const [ax = 0, ay = 0] = pad.axes
    const stick: [boolean, Button][] = [
      [ax < -STICK_PRESS, 'left'],
      [ax > STICK_PRESS, 'right'],
      [ay < -STICK_PRESS, 'up'],
      [ay > STICK_PRESS, 'down'],
    ]
    for (const [on, b] of stick) {
      if (!on) continue
      buttons.add(b)
      bits |= 1 << BUTTONS.indexOf(b)
    }
    if (bits & ~(padsBefore.get(pad.index) ?? 0)) {
      device = padKind(pad.id)
      lastPad = pad.index
    }
    padsBefore.set(pad.index, bits)
  }
  const pointers: PointerAt[] = []
  for (const c of contacts.values()) {
    pointers.push({ id: c.id, x: c.x, y: c.y, down: c.down || c.tapped })
    c.tapped = false
    // A lifted finger is gone: the game sees it released at the next update.
    if (!c.down && !c.mouse) contacts.delete(c.id)
  }
  return { buttons, pointers, device, keys: localKeys() }
}

/**
 * Who made a gamepad, from the name the browser gives it: Chrome and Firefox put the maker's
 * USB id in it (Microsoft 045e, Sony 054c, Nintendo 057e), Safari the pad's own name.
 */
export function padKind(id: string): Device {
  if (/057e|nintendo|pro controller|joy-con/i.test(id)) return 'nintendo'
  if (/054c|sony|playstation|dualshock|dualsense|^wireless controller/i.test(id)) return 'playstation'
  if (/045e|microsoft|xbox|xinput/i.test(id)) return 'xbox'
  return 'gamepad'
}

/** Before anything is used: a touch screen without a mouse is played with fingers, anything else with keys. */
function firstDevice(): Device {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard'
}

// --- Where each player's buttons come from -----------------------------------------

/** Players other than player 1, and where their buttons come from (a guest's last message). */
const sources = new Map<Input, () => Held>()
/** What a script holds instead of a player (`lucarne.step`), by player. */
const forced = new Map<Input, Held>()

/** @internal Where a player's buttons come from (null: nowhere, the player left). */
export function setSource(who: Input, source: (() => Held) | null) {
  if (source) sources.set(who, source)
  else {
    sources.delete(who)
    forced.delete(who)
  }
}

/** @internal What this machine's player holds now: what a script holds for them (`forceInput`), else their own devices. */
export function heldLocal(): Held {
  return forced.get(input) ?? readLocal()
}

/** Reads every player's buttons and pointers: called by the loop before each update. */
export function sampleInput() {
  // Player 1 plays from another machine on a server with nobody at it: then it is a source.
  if (!sources.has(input)) input.feed(forced.get(input) ?? readLocal())
  for (const [who, source] of sources) who.feed(forced.get(who) ?? source())
}

/**
 * Holds these buttons and pointers instead of reading the player's (null: back to the player):
 * player 1's unless another is given. Used to drive a game from a script: the AI handle, tests.
 */
export function forceInput(what: Held | null, who: Input = input) {
  if (what) forced.set(who, what)
  else forced.delete(who)
}

/** Nothing held or pressed, no script holding buttons: called by `loadGame`. */
export function resetInput() {
  held.clear()
  tapped.clear()
  contacts.clear()
  forced.clear()
  sources.clear()
  input.reset()
  input.device = device
  input.keys = localKeys()
}

function onKeyDown(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, dialog')) return
  // Any key tells what it prints, a button's or not: an AZERTY's Z, pressed in vain, says the layout.
  const p = printed(e.key)
  if (p && e.code) pressedKeys.set(e.code, p)
  if (!(e.code in KEYS)) return
  e.preventDefault()
  // A key held down repeats: nothing changed.
  if (held.has(e.code)) return
  held.add(e.code)
  tapped.add(e.code)
  device = 'keyboard'
  changed?.()
}

function onKeyUp(e: KeyboardEvent) {
  if (held.delete(e.code) && e.code in KEYS) changed?.()
}

function onBlur() {
  held.clear()
  tapped.clear()
  contacts.clear()
}

/** Where a pointer event is on the game's screen, in game pixels. */
function placeOf(e: PointerEvent): { x: number; y: number } {
  const s = surface!
  const r = s.canvas.getBoundingClientRect()
  return {
    x: Math.floor(((e.clientX - r.left) / r.width) * s.width),
    y: Math.floor(((e.clientY - r.top) / r.height) * s.height),
  }
}

function onPointerDown(e: PointerEvent) {
  // The mouse's left button only: the right one and the wheel stay the browser's.
  if (e.pointerType === 'mouse' && e.button !== 0) return
  const mouse = e.pointerType === 'mouse'
  // A finger keeps its events when it slides off the screen (the mouse too, while pressed).
  surface?.canvas.setPointerCapture?.(e.pointerId)
  contacts.set(e.pointerId, { id: e.pointerId, ...placeOf(e), down: true, tapped: true, mouse })
  // A press says what is in hand; a mouse that only moves does not (a nudged mouse must not
  // turn a game's prompts into mouse ones).
  device = mouse ? 'mouse' : 'touch'
  e.preventDefault()
  changed?.()
  // Cancelled, the press no longer moves the focus: a game in an iframe (a web build on
  // itch.io) whose page took the keys would never get them back. A press on the game gives
  // them to it.
  window.focus()
}

function onPointerMove(e: PointerEvent) {
  const c = contacts.get(e.pointerId)
  if (c) Object.assign(c, placeOf(e))
  else if (e.pointerType === 'mouse') contacts.set(e.pointerId, { id: e.pointerId, ...placeOf(e), down: false, tapped: false, mouse: true })
}

function onPointerUp(e: PointerEvent) {
  const c = contacts.get(e.pointerId)
  if (!c) return
  Object.assign(c, placeOf(e))
  c.down = false
  changed?.()
}

function onPointerLeave(e: PointerEvent) {
  // The mouse off the screen, not pressing: no longer there. (A pressing one is captured.)
  const c = contacts.get(e.pointerId)
  if (c?.mouse && !c.down) contacts.delete(e.pointerId)
}

function onPointerCancel(e: PointerEvent) {
  const c = contacts.get(e.pointerId)
  if (!c) return
  c.down = false
  changed?.()
}

/** A long press on a phone would open the browser's menu over the game. */
function onContextMenu(e: Event) {
  e.preventDefault()
}

const POINTER_EVENTS = {
  pointerdown: onPointerDown,
  pointermove: onPointerMove,
  pointerup: onPointerUp,
  pointerleave: onPointerLeave,
  pointercancel: onPointerCancel,
  contextmenu: onContextMenu,
} as unknown as Record<string, (e: Event) => void>

/**
 * Starts listening to the keyboard, and to the pointers on the game's screen (the canvas,
 * showing `width` × `height` game pixels), or stops (null): only while a game runs, or a
 * guest watches one.
 */
export function listenInput(on: Surface | null) {
  if (surface) for (const [type, fn] of Object.entries(POINTER_EVENTS)) surface.canvas.removeEventListener(type, fn)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
  window.removeEventListener('focus', readLayout)
  surface = on
  if (on) {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    // The layout may have changed while the window was away.
    window.addEventListener('focus', readLayout)
    readLayout()
    for (const [type, fn] of Object.entries(POINTER_EVENTS)) on.canvas.addEventListener(type, fn)
  }
  // What was held is let go: the next update reads nothing held, so its buttons and pointers
  // are released as when the player lets go (a script following a drag sees the finger lifted).
  held.clear()
  tapped.clear()
  contacts.clear()
}

device = firstDevice()
input.device = device
