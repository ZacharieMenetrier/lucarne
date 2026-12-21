// The players: one per machine, at most 8. Player 1 is the person at the machine running the
// game; the others join online, as guests (see net.ts), and leave when they want.
//
//   *welcome(): Script {                      // a script of the game service
//     for (;;) {
//       const player = yield* joined()        // the next player who joined
//       const hero = spawn(Hero, { x: 40, y: 96 })
//       hero.player = player                  // the hero reads player.input, follows with player.camera
//       player.camera.follow(hero)
//     }
//   }
//
// The game itself has no networking code: a guest's buttons arrive as `player.input`, and
// each player sees their own screen (their camera, their `ui()`) and hears their own sounds
// and music, at their own volume. `input` and `camera` are player 1's: a game for one player never reads `players`.
//
// A player who joined is in `players` at once, and `joined()` gives them to the game at the
// next update. `game.restart()` keeps the players online: the fresh game sees them join
// again, in number order. The machine running the game is always there: player 1 never
// joins nor leaves.

import { Input, input, setSource, type Button, type Held, type Pointer } from './input'
import { pickLanguage } from './language'
import { checkChange, checkWorld } from './phase'
import { Waiting, pressOf, tapOf, type ScreenArea, type Script, type Waitable } from './scripts'
import { Song } from './sound/music'
import { checkLooping, type Sound } from './sound/sounds'
import { languages, lineIn, textIn, type Language, type TextValues, type Texts } from './texts'
import { Camera, addCamera, camera, dropCamera } from './world'

/** At most this many players, one per machine: a fixed convention, not a setting. */
export const MAX_PLAYERS = 8

/** @internal A player's place, kept across restarts: their number, their id, where their buttons come from. */
export interface Seat {
  readonly number: number
  readonly id: string
  /** Where their buttons come from; null for player 1 (this machine's keyboard, gamepads and screen). */
  readonly source: (() => Held) | null
  /** The languages their device says they read, best first (see language.ts). */
  languages: readonly string[]
}

/**
 * How loud a player hears the game: all of it, the music and the sounds, each from 0 (silent)
 * to 1 (as made, where each starts). The steps are even to the ear: 0.5 is half way down.
 *
 *   player.volume.music = 0.5
 *
 * Each player has their own, heard on their machine: a guest's options menu, drawn by the
 * host's game, sets theirs. Nothing remembers it: a fresh game starts at 1. A game that lets
 * players change it keeps it in its saves and sets it again when it starts (or when they
 * join, under `player.id`).
 */
export class Volume {
  private levels = { all: 1, music: 1, sounds: 1 }

  /** All of it: the music and the sounds. */
  get all(): number {
    return this.levels.all
  }
  set all(v: number) {
    this.levels.all = level('all', v)
  }

  /** The songs (`player.music`). */
  get music(): number {
    return this.levels.music
  }
  set music(v: number) {
    this.levels.music = level('music', v)
  }

  /** The sounds (`sound(…).play()`). */
  get sounds(): number {
    return this.levels.sounds
  }
  set sounds(v: number) {
    this.levels.sounds = level('sounds', v)
  }
}

function level(name: string, v: number): number {
  checkChange('setting volume')
  if (typeof v !== 'number' || !(v >= 0 && v <= 1)) throw new Error(`player.volume.${name} = ${String(v)}: a number from 0 (silent) to 1 (as made).`)
  return v
}

/** Someone playing: player 1 at the machine running the game, the others online. */
export class Player {
  /** @internal */
  readonly seat: Seat
  /** What this player holds and presses. Player 1's is `input`. */
  readonly input: Input
  /** What this player's screen shows. Player 1's is `camera`. */
  readonly camera: Camera
  /** How loud they hear the game: all of it, the music, the sounds (see `Volume`). */
  readonly volume = new Volume()
  private song: Song | null = null
  private loop: Sound | null = null
  /** The language the game set, null: their device's; and which that is, worked out once. */
  private chosen: Language | null = null
  private picked: Language | null = null
  /** @internal Still in the game. */
  here = true

  /** @internal Made by the engine only. */
  constructor(seat: Seat, inputOf: Input, cameraOf: Camera) {
    this.seat = seat
    this.input = inputOf
    this.camera = cameraOf
  }

  /**
   * Their number, 1 to 8: the smallest free one when they joined, theirs until they leave.
   * The machine running the game is 1.
   */
  get number(): number {
    return this.seat.number
  }

  /**
   * Who they are, the same every time they play on that machine: keep their own things in the
   * game's saves under it (`saves.write(\`player-${player.id}\`, …)`), to find them when they
   * come back.
   */
  get id(): string {
    return this.seat.id
  }

  /**
   * The song this player hears (null: none). Setting the song already playing changes
   * nothing; another one fades the old one out quickly and starts from its beginning.
   * Music for everyone is a loop over `players`.
   */
  get music(): Song | null {
    return this.song
  }
  set music(s: Song | null) {
    checkChange('setting music')
    if (s !== null && !(s instanceof Song)) throw new Error(`player.music = ${String(s)}: a song, song('forest'), or null.`)
    this.song = s
  }

  /**
   * The sound this player hears over and over, centered, wherever their screen is (null: none):
   * rain, wind. Setting the one already looping changes nothing; another one, or null, fades it
   * out quickly. A sound that comes from somewhere is an actor's (`actor.looping`).
   *
   *   for (const p of players) p.looping = sound('rain')
   */
  get looping(): Sound | null {
    return this.loop
  }
  set looping(s: Sound | null) {
    checkChange('setting looping')
    this.loop = checkLooping(s, 'player.looping')
  }

  /**
   * The language this player reads, one of the game's (`languages`, the Languages page): the
   * one that fits their device best, until the game sets another. A language menu is the
   * game's own:
   *
   *   player.language = 'sv'
   *
   * As the volume, nothing remembers it: a game keeps the choice in its saves, and sets it
   * again when it starts. null: their device's again.
   */
  get language(): Language {
    checkWorld('player.language')
    return this.chosen ?? (this.picked ??= pickLanguage(this.seat.languages, languages))
  }
  set language(l: Language | null) {
    checkChange('setting language')
    if (l !== null && !languages.includes(l)) throw new Error(`player.language = ${JSON.stringify(l)}: one of the game's languages (${languages.join(', ')}), or null.`)
    this.chosen = l
  }

  /**
   * A text of the game in the language this player reads, by its name on the Languages page
   * (texts.json), with the values it takes. In the game's first language while it has no translation.
   *
   *   screen.text(screen.viewer.text('coins', { n: 3 }), 8, 8, '#f4f4f4')     // '3 mynt'
   *
   * `{n}` chooses the form of a text that changes with a number (1 coin, 2 coins).
   */
  text<K extends keyof Texts>(name: K, ...values: TextValues<K>): string {
    return textIn(this.language, name, values[0])
  }

  /**
   * A line written on a map or in an actor's header (`text()`, `lines()`), in the language this
   * player reads: translated on the Languages page, as it was written while it is not.
   *
   *   screen.text(screen.viewer.line(this.says), 0, -24, '#f4f4f4')
   */
  line(written: string): string {
    return lineIn(this.language, written)
  }

  /** @internal Their device's languages changed (the AI handle's `language`). */
  readsNow(languages: readonly string[]) {
    this.seat.languages = languages
    this.picked = null
  }

  /** Plays a sound for this player alone, as loud as a sound on screen, centered. */
  play(s: Sound) {
    s.playFor(this)
  }

  /** Waits until this player presses the button (as `press()` does for player 1). */
  press(button: Button): Waitable {
    return pressOf(this.input, button, this.whose())
  }

  /** Waits until this player taps the screen, in `area` or anywhere, and gives that pointer (as `tap()` does for player 1). */
  tap(area?: ScreenArea): Script<Pointer> {
    return tapOf(this.input, area, this.whose())
  }

  /** Whose a wait is, for `lucarne.scripts()`: nobody's name for player 1. */
  private whose() {
    return this.number === 1 ? '' : ` (player ${this.number})`
  }
}

/** The players in the game now, by number: player 1 first. */
const list: Player[] = []
export const players: readonly Player[] = list

/** Players kept across restarts: player 1, and the ones online. */
let seats: Seat[] = [{ number: 1, id: 'local', source: null, languages: [] }]
/** Who joined and was not given to the game yet (see `joined`), and who left. */
const joinQueue: Player[] = []
const leftQueue: Player[] = []

/** @internal Who plays at this machine: their id (the editor keeps one, see editor/src/play/gamedata.ts)
 * and the languages they read. */
export function setLocalPlayer(id: string, languages: readonly string[]) {
  seats[0] = { number: 1, id, source: null, languages }
}

/** @internal Only player 1 is kept (a new Play: nobody is online any more). */
export function resetSeats() {
  seats = [seats[0]]
}

/** @internal This machine's player id. */
export function localId() {
  return seats[0].id
}

/** @internal The languages this machine's player reads. */
export function localLanguages() {
  return seats[0].languages
}

/**
 * @internal The players of a fresh game (called by `loadGame`, after the world and the input
 * are reset): player 1, and the ones online, who join again.
 */
export function seatPlayers() {
  list.length = 0
  joinQueue.length = 0
  leftQueue.length = 0
  for (const seat of seats) {
    const p = seat.number === 1 ? new Player(seat, input, camera) : new Player(seat, new Input(), addCamera())
    if (seat.source) setSource(p.input, seat.source)
    list.push(p)
    if (seat.number !== 1) joinQueue.push(p)
  }
}

/**
 * @internal Someone joins, between two updates: a guest online, or a player the AI handle
 * adds. Returns their player, in `players` at once and given by `joined()` at the next update.
 * `languages` are the ones their device says they read. Throws when the game is full.
 */
export function addPlayer(id: string, source: () => Held, languages: readonly string[] = []): Player {
  if (seats.length >= MAX_PLAYERS) throw new Error(`The game is full: ${MAX_PLAYERS} players at most.`)
  let number = 2
  while (seats.some((s) => s.number === number)) number++
  // Two windows of one machine share its id (two players at one Mac, to try a game online):
  // the later one is told apart, `<id>-2`, so that what a game keeps under a player's id is
  // never shared by two players (which window is which goes by the order they join).
  let unique = id
  for (let k = 2; seats.some((s) => s.id === unique); k++) unique = `${id}-${k}`
  const seat: Seat = { number, id: unique, source, languages }
  seats.push(seat)
  seats.sort((a, b) => a.number - b.number)
  const p = new Player(seat, new Input(), addCamera())
  setSource(p.input, source)
  list.push(p)
  list.sort((a, b) => a.number - b.number)
  joinQueue.push(p)
  return p
}

/** @internal Someone leaves (a guest closed the connection). The game hears of it through `left()`. */
export function removePlayer(number: number) {
  if (number === 1) throw new Error('Player 1 is the machine running the game: they never leave.')
  seats = seats.filter((s) => s.number !== number)
  const i = list.findIndex((p) => p.number === number)
  if (i < 0) return
  const p = list[i]
  list.splice(i, 1)
  p.here = false
  dropCamera(p.camera)
  setSource(p.input, null)
  const queued = joinQueue.indexOf(p)
  // Never given to the game: it never hears of them.
  if (queued >= 0) joinQueue.splice(queued, 1)
  else leftQueue.push(p)
}

/** @internal The player with that number, if in the game. */
export function playerNumbered(n: number): Player | null {
  return list.find((p) => p.number === n) ?? null
}

/** Waits until a queue has someone: at the start of an update, never the one it was yielded in. */
class Arrival extends Waiting {
  constructor(
    private readonly queue: Player[],
    private readonly name: string,
  ) {
    super()
  }
  ready() {
    return this.queue.length > 0
  }
  label() {
    return this.name
  }
}

const JOINED = new Arrival(joinQueue, 'joined')
const LEFT = new Arrival(leftQueue, 'left')

/**
 * Waits for the next player who joins, and gives them: `const player = yield* joined()`.
 * Each player is given once (one script usually waits for them, in a loop). After
 * `game.restart()`, the players still online join again, in number order. Player 1 never
 * joins: they are there from the start (`players[0]`).
 */
export function* joined(): Script<Player> {
  yield JOINED
  return joinQueue.shift()!
}

/** Waits for the next player who leaves, and gives them: `const player = yield* left()`. */
export function* left(): Script<Player> {
  yield LEFT
  return leftQueue.shift()!
}
