// What a player does, as actions rather than keys: the game never sees a key.
//
// Keyboard: arrows or WASD (the same keys as ZQSD on an AZERTY keyboard),
// Space or Enter for the action. Gamepad: left stick or D-pad, A (bottom) button.
// The state is read once per update, so it never changes in the middle of one.
//
// Each player has their own (`player.input`): `input` is player 1's, the person at the
// machine running the game. A guest's buttons come over the network (see net.ts): the
// guest's keyboard is read on the guest's machine, the same way.

export type Button = 'left' | 'right' | 'up' | 'down' | 'action'

/** Every button, in a fixed order (the network sends them as bits in this order). */
export const BUTTONS: readonly Button[] = ['left', 'right', 'up', 'down', 'action']

/** Physical keys (`KeyboardEvent.code`, independent of the keyboard layout). */
const KEYS: Record<string, Button> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  KeyA: 'left',
  KeyD: 'right',
  KeyW: 'up',
  KeyS: 'down',
  Space: 'action',
  Enter: 'action',
}

const STICK_DEADZONE = 0.25

/** What a player holds for an update: the buttons, and the stick (when it is used). */
export interface Held {
  buttons: Iterable<Button>
  /** The stick, from -1 to 1 each way; null when it is at rest (the buttons say the direction). */
  stick?: { x: number; y: number } | null
}

/** One player's buttons, as the game reads them (`player.input`). */
export class Input {
  /** Horizontal direction, from -1 (left) to 1 (right). */
  x = 0
  /** Vertical direction, from -1 (up) to 1 (down). */
  y = 0
  private now = new Set<Button>()
  private before = new Set<Button>()
  /** Presses a script took this update (see `take`): actors no longer see them. */
  private readonly taken = new Set<Button>()

  /** Is the button held? */
  down(button: Button): boolean {
    return this.now.has(button)
  }

  /**
   * Was the button pressed just now (true for one update only)? Not when a script waiting
   * for that press took it (`yield press(button)`): one press does one thing.
   */
  pressed(button: Button): boolean {
    return this.now.has(button) && !this.before.has(button) && !this.taken.has(button)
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
    this.taken.clear()
    const stick = held.stick
    const digitalX = (this.now.has('right') ? 1 : 0) - (this.now.has('left') ? 1 : 0)
    const digitalY = (this.now.has('down') ? 1 : 0) - (this.now.has('up') ? 1 : 0)
    this.x = stick ? stick.x : digitalX
    this.y = stick ? stick.y : digitalY
  }

  /** @internal Nothing held, nothing pressed. */
  reset() {
    this.now = new Set()
    this.before = new Set()
    this.taken.clear()
    this.x = 0
    this.y = 0
  }
}

/** Player 1's buttons: the person at the machine running the game. */
export const input = new Input()

/**
 * A script takes this update's press of the button, for player 1 (`input`). Kept for the
 * engine's tests; scripts take presses through `press()`.
 */
export function takePress(button: Button, who: Input = input) {
  who.take(button)
}

// --- The keyboard and gamepads of this machine ------------------------------------

const held = new Set<string>()
/** Keys pressed since the last update, even if already released: a quick tap still counts. */
const tapped = new Set<string>()

/** What this machine's keyboard and gamepads hold now (taps since the last read included). */
export function readKeyboard(): Held {
  const buttons = new Set<Button>()
  for (const code of [...held, ...tapped]) {
    const b = KEYS[code]
    if (b) buttons.add(b)
  }
  tapped.clear()
  let stick: { x: number; y: number } | null = null
  for (const pad of (typeof navigator !== 'undefined' && navigator.getGamepads?.()) || []) {
    if (!pad) continue
    const [ax = 0, ay = 0] = pad.axes
    if (Math.hypot(ax, ay) > STICK_DEADZONE) stick = { x: ax, y: ay }
    const pressed = (i: number) => pad.buttons[i]?.pressed ?? false
    if (pressed(0)) buttons.add('action')
    if (pressed(12) || ay < -0.5) buttons.add('up')
    if (pressed(13) || ay > 0.5) buttons.add('down')
    if (pressed(14) || ax < -0.5) buttons.add('left')
    if (pressed(15) || ax > 0.5) buttons.add('right')
  }
  return { buttons, stick }
}

// --- Where each player's buttons come from -----------------------------------------

/** Players other than player 1, and where their buttons come from (a guest's last message). */
const sources = new Map<Input, () => Held>()
/** Buttons held by a script instead of a player's (`lucarne.step`), by player. */
const forced = new Map<Input, Set<Button>>()

/** @internal Where a player's buttons come from (null: nowhere, the player left). */
export function setSource(who: Input, source: (() => Held) | null) {
  if (source) sources.set(who, source)
  else {
    sources.delete(who)
    forced.delete(who)
  }
}

/** Reads every player's buttons: called by the loop before each update. */
export function sampleInput() {
  input.feed(forced.has(input) ? { buttons: forced.get(input)! } : readKeyboard())
  for (const [who, source] of sources) who.feed(forced.has(who) ? { buttons: forced.get(who)! } : source())
}

/**
 * Holds these buttons instead of reading the player's (null: back to the player): player 1's
 * unless another is given. Used to drive a game from a script: the AI handle, tests.
 */
export function forceInput(buttons: Iterable<Button> | null, who: Input = input) {
  if (buttons) forced.set(who, new Set(buttons))
  else forced.delete(who)
}

/** Nothing held or pressed, no script holding buttons: called by `loadGame`. */
export function resetInput() {
  held.clear()
  tapped.clear()
  forced.clear()
  sources.clear()
  input.reset()
}

function onKeyDown(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, dialog')) return
  if (!(e.code in KEYS)) return
  held.add(e.code)
  tapped.add(e.code)
  e.preventDefault()
}

function onKeyUp(e: KeyboardEvent) {
  held.delete(e.code)
}

function onBlur() {
  held.clear()
  tapped.clear()
}

/** Starts or stops listening to the keyboard (only while a game runs, or a guest watches one). */
export function listenInput(on: boolean) {
  if (on) {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
  } else {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
  }
  held.clear()
  tapped.clear()
  input.reset()
}
