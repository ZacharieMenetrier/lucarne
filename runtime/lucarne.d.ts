// The types of Lucarne's runtime, as a game imports it ('lucarne'). Written by `lucarne dev`:
// do not edit, it is written again each time it starts (made by scripts/dts.mjs in the engine).
interface Game {
  /**
   * Freezes every actor, including the ones created while it is on: their scripts don't run,
   * their waits don't count, their animations hold their frame (see `Actor.frozen`). Services
   * go on. Turning it off leaves each actor's own `frozen` as it was.
   */
  frozen: boolean;
  /**
   * Starts the game again from scratch, as ■ then ▶ would: every actor, service and script is
   * thrown away (without their finally blocks), and the game starts as at first. Saves stay,
   * and so do the players online, who join again (see `joined`). The calling script ends here.
   * Works in a script, once the game has started.
   */
  restart(): never;
}
export declare const game: Game;
type Button = 'left' | 'right' | 'up' | 'down' | 'south' | 'east' | 'west' | 'north' | 'l' | 'r' | 'select' | 'start';
/**
 * What a player used last: the keyboard, a gamepad (by who made it, so its letters can be
 * drawn; 'gamepad' when it is not recognised), a finger or the mouse. A game shows its touch
 * controls on 'touch', and draws its prompts for the pad in hand.
 */
type Device = 'keyboard' | 'xbox' | 'playstation' | 'nintendo' | 'gamepad' | 'touch' | 'mouse';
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
declare class Pointer {
  #private;
  readonly id: number;
  /** Where it is on the screen, in game pixels: `ui()`'s coordinates. In the world, add the camera's. */
  get x(): number;
  get y(): number;
  /** Touching, or the mouse's button held. */
  get down(): boolean;
  /**
   * It started touching just now (true for one update only). Not when a script waiting for a
   * tap took it (`yield* tap(area)`): one tap does one thing.
   */
  get pressed(): boolean;
  /** It was lifted just now (true for one update only). */
  get released(): boolean;
}
/** One player's buttons and pointers, as the game reads them (`player.input`). */
declare class Input {
  /** Horizontal direction: -1 (left), 0 or 1 (right). */
  x: number;
  /** Vertical direction: -1 (up), 0 or 1 (down). */
  y: number;
  /** What the player used last (see `Device`). */
  device: Device;
  private now;
  private before;
  /** Presses a script took this update (see `take`): actors no longer see them. */
  private readonly taken;
  /** What the game's code holds for the next update (see `hold`). */
  private readonly holding;
  private list;
  /** The rumble asked for since the last `takeRumble`, and the one going on: until which update. */
  private asked;
  private going;
  /**
   * The fingers on the screen, and the mouse when it is over it, in the order they came: each
   * with `x`, `y` (game pixels, on the screen), `down`, `pressed` and `released`.
   */
  get pointers(): readonly Pointer[];
  /** Is the button held? */
  down(button: Button): boolean;
  /**
   * Was the button pressed just now (true for one update only)? Not when a script waiting for
   * that press took it (`yield press(button)`): one press does one thing.
   */
  pressed(button: Button): boolean;
  /**
   * What is printed on the key that presses the button, on this player's keyboard: what a
   * prompt for the keyboard writes. `'south'` is `'Z'` on QWERTY, `'W'` on AZERTY, `'Y'` on
   * QWERTZ; `'left'` is `'←'`, `'select'` `'Shift'`, `'start'` `'Enter'`.
   *
   *   if (input.device === 'keyboard') screen.text(`${input.key('south')} Talk`, 8, 8, '#fff')
   *
   * In Chrome, Edge and the desktop app, the browser says the layout. In Safari and Firefox,
   * the keys pressed say it: until a letter is pressed, the names are QWERTY's.
   */
  key(button: Button): string;
  /**
   * Holds these buttons for the next update, as if the player held them too: a game's own
   * controls (a touch pad drawn on the screen, read from the pointers) press the same buttons
   * as the keyboard and the gamepads, so `press()`, `input.pressed` and a script taking a press
   * work with them unchanged. Held for one update: call it on every update the buttons stay
   * held (in a script's loop), and they are let go when it stops.
   *
   *   if (fingerOn(A)) player.input.hold('east')
   */
  hold(...buttons: Button[]): void;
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
  rumble(strength: number, updates: number): void;
  /**
   * The pointers of this update: the ones still there are the same objects, moved; a new id
   * is a new pointer; one that is gone while it pressed stays one more update, `released`.
   */
  private feedPointers;
}
/** Player 1's buttons and pointers: the person at the machine running the game. */
export declare const input: Input;
/** Declared for TypeScript only: what makes a value something a script can yield. */
declare const waitable: unique symbol;
/** What a script yields: `wait()`, `press()`, `tap()`, `until()`, a signal, a script's handle, an animation's `play()` or `shows()`. */
interface Waitable {
  readonly [waitable]: true;
}
/** A script: what a `function*` started with `start()` is. `R` is what it returns to `yield*`. */
type Script<R = void> = Generator<Waitable | Script<unknown>, R, unknown>;
/** What `start()` returns: yield it to wait until that script ends. */
interface ScriptHandle extends Waitable {
  /** It ended: returned, stopped, threw, or its owner was removed. */
  readonly done: boolean;
  /** Stops it: its `finally` blocks run, now. */
  stop(): void;
}
/** What a script yields. Subclasses say when it is over (`ready`), checked at the start of updates. */
declare abstract class Waiting implements Waitable {
  readonly [waitable]: true;
}
/** A rectangle of the screen, in game pixels: (x, y) its top left. */
interface ScreenArea {
  x: number;
  y: number;
  width: number;
  height: number;
}
/**
 * Waits `count` updates (60 per second); `wait()` waits for the next one. An actor's script
 * counts only the updates in which it ran: not the ones it spent frozen. `wait(0)` does not
 * wait: the script goes on at once (a computed delay that reached 0).
 */
export declare function wait(count?: number): Waitable;
/**
 * Waits until the button is pressed: a new press, after the wait started (the press that
 * started a conversation never also skips its first line). The script takes the press: the
 * actors don't see it (`input.pressed` is false), and neither does another script waiting for
 * that button. One press does one thing.
 */
export declare function press(button: Button): Waitable;
/**
 * Waits until a finger touches the screen, or the mouse clicks, inside `area` (on the screen,
 * in game pixels: `ui()`'s coordinates), or anywhere without one, and gives that pointer:
 * `const finger = yield* tap(PLAY)`. Like `press`, a new touch, after the wait started, and the
 * script takes it: `pointer.pressed` is false for it, so the tap that opens a menu does not
 * also walk the hero there. The pointer stays the same object while it touches (`down`).
 */
export declare function tap(area?: ScreenArea): Script<Pointer>;
/**
 * Waits until `condition()` is true, checked at the start of each later update, at the
 * script's turn. The condition only reads: changing the game in it throws.
 */
export declare function until(condition: () => boolean): Waitable;
/** Something that happens: `emit()` it, and the scripts that yield it wake at the next update. */
declare class Signal extends Waiting {
  /** The scripts waiting on it (their `n` is the update it was emitted in, or -1). */
  private readonly waiters;
  /**
   * Says it happened: the scripts waiting on it wake at the start of the next update, never
   * during this one. It carries no value: events say that something happened, the state says what.
   */
  emit(): void;
}
/** A new signal: usually a field of a service or an actor. */
export declare function signal(): Signal;
/**
 * A tag's name, as the image card's Boxes list names it. In a game folder, lucarne.d.ts lists the
 * game's own (see server/gametypes.mjs): `'solid' | 'water' | 'hurt'`.
 */
type Tag = string;
/** A rectangle in the world, in game pixels. */
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/**
 * A box: a rectangle in game pixels, (x, y) its top left relative to where it belongs (an
 * actor's feet, a sprite's origin), and its tag (see tags.ts). Drawn on the art with the Box
 * tool, it is read with `sprite.box(tag)`; an actor's `box` is one. Frozen, so that the
 * engine always knows where an actor's is: `as()` gives the same rectangle with another tag.
 *
 *   this.box = this.box!.as('flying')    // the same feet, now crossing water
 */
declare class Box implements Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Its tag. */
  get tag(): Tag;
  /** The same rectangle with another tag. */
  as(tag: Tag): Box;
}
/**
 * A map's place in the world, in game pixels, as `map()`, `mapAt()` and `addMap()` give it,
 * its freeze, and how to take it out of the world.
 */
declare class MapRect {
  /** Its name: its file's (`dungeon`), or that of a map added while the game plays (`dungeon#2`, see `addMap`). */
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Was it taken out of the world? */
  get removed(): boolean;
  /**
   * Freezes the actors this map placed, or lets them run again: a room asleep until the
   * player comes, or a map that is only a pattern for `addMap`. Whoever else walks in (the
   * hero) runs as before, and its own actors stay frozen wherever they walk. An actor runs when
   * neither its own `frozen`, its map's nor `game.frozen` is set. It starts as the editor sets
   * it (the map's Frozen switch); a map added with `addMap` starts with its actors running.
   */
  get frozen(): boolean;
  set frozen(v: boolean);
  /**
   * Takes the map out of the world, now, with every actor standing in it (by its feet): the
   * hero too, if it is still there. A map of the files as well as one added: a bridge that
   * falls, a level left behind. A map of the files comes back only when the game starts again;
   * `addMap` can add it again, as it is drawn. Again: nothing happens.
   */
  remove(): void;
}
/** The map under a world point (game pixels), or null between maps. Maps never overlap. */
export declare function mapAt(x: number, y: number): MapRect | null;
/**
 * A map's place in the world (game pixels), by its name (its file name, without `.json`):
 * where to put the hero, or the edges to keep it in. Throws if the game has no such map.
 */
export declare function map(name: string): MapRect;
/** One of the game's songs (songs/<name>.json): what `player.music` takes. */
declare class Song {
  readonly name: string;
}
/** The song named `name` (songs/<name>.json). */
export declare function song(name: string): Song;
/** A sound playing over and over, from `sound(…).loop()` or `player.loop()`, until `stop()`. */
declare class Loop {
  /** The sound it plays. */
  readonly sound: Sound;
  private readonly key;
  /** Stops it, with a quick fade. Stopped already, or its actor removed: nothing happens. */
  stop(): void;
}
declare class Sound {
  readonly name: string;
  private buffers;
  private last;
  private playing;
  /** Its loop, once made (null: nothing is drawn): the first time round, then from `start` on, repeated. */
  private loopMade;
  /** How its loop is heard now, null when it is not; and what plays it, null until it is made. */
  private loopHeard;
  private loopPlaying;
  /**
   * Plays the sound from its start (if it was still ringing for a player, it starts over).
   * With no place, every player hears it, centered. At an actor (`play(this)`), each player
   * hears it from where that actor is, while it rings; at a point (`play({ x, y })`), from
   * there.
   */
  play(at?: {
    readonly x: number;
    readonly y: number;
  }): void;
  /**
   * Plays the sound over and over, until the loop it gives is stopped: a campfire, an engine
   * running. It is heard from where `play()` would be: everywhere, at an actor, or at a point.
   * Removing the actor stops it; freezing never does. An actor may have several loops, one of
   * each sound: looping a sound where it loops already gives that same loop. The same sound at
   * several actors is heard as one.
   *
   *   const motor = sound('motor').loop(this)
   *   yield* this.cross()
   *   motor.stop()
   */
  loop(at?: {
    readonly x: number;
    readonly y: number;
  }): Loop;
  private checkPlace;
  private ringLoop;
  /** Any take but the last one played. */
  private pick;
}
/** The sound named `name` (sounds/<name>.json). */
export declare function sound(name: string): Sound;
/**
 * One of the game's languages. In a game folder, lucarne.d.ts lists the game's own (see
 * server/gametypes.mjs): `'en' | 'sv'`.
 */
type Language = string;
/**
 * The game's texts, by name, each with the values it takes. In a game folder, lucarne.d.ts
 * lists the game's own (see server/gametypes.mjs): `'coins': { n: number }`.
 */
type Texts = Record<string, Record<string, string | number>>;
/** The texts among `K` that take values (none of them is the note a game without texts has). */
type WithValues<K extends keyof Texts> = { [P in K]: {} extends Texts[P] ? never : P; }[K];
/** The values a text takes: none to give when it has none. */
type TextValues<K extends keyof Texts> = [WithValues<K>] extends [never] ? [values?: Texts[K]] : [values: Texts[K]];
/**
 * The name of a text that takes no values: what an actor's `text()` holds, and what a game's own
 * dialogue is given to say (`say(...texts: TextName[])`), for `player.text()` to read.
 */
type TextName = { [K in keyof Texts]: {} extends Texts[K] ? K : [Texts[K]] extends [never] ? K : never; }[keyof Texts];
/**
 * The game's languages, in the order the Texts page has them: the first is the one it is written
 * in. For a language menu (`player.language = languages[i]`).
 */
export declare const languages: readonly Language[];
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
declare class Volume {
  private levels;
  /** All of it: the music and the sounds. */
  get all(): number;
  set all(v: number);
  /** The songs (`player.music`). */
  get music(): number;
  set music(v: number);
  /** The sounds (`sound(…).play()` and `loop()`). */
  get sounds(): number;
  set sounds(v: number);
}
/** Someone playing: player 1 at the machine running the game, the others online. */
declare class Player {
  /** What this player holds and presses. Player 1's is `input`. */
  readonly input: Input;
  /** What this player's screen shows. Player 1's is `camera`. */
  readonly camera: Camera;
  /** How loud they hear the game: all of it, the music, the sounds (see `Volume`). */
  readonly volume: Volume;
  private song;
  /** The language the game set, null: their device's; and which that is, worked out once. */
  private chosen;
  private picked;
  /**
   * Do they play from another machine, online? False for the player at the machine that runs
   * the game: the one its own menus are for (a game hosted with `lucarne host` has none).
   */
  get remote(): boolean;
  /**
   * Their number, 1 to 8: the smallest free one when they joined, theirs until they leave.
   * The machine running the game is 1.
   */
  get number(): number;
  /**
   * Who they are, the same every time they play on that machine: keep their own things in the
   * game's saves under it (`saves.write(\`player-${player.id}\`, …)`), to find them when they
   * come back.
   */
  get id(): string;
  /**
   * The song this player hears (null: none). Setting the song already playing changes
   * nothing; another one fades the old one out quickly and starts from its beginning.
   * Music for everyone is a loop over `players`.
   */
  get music(): Song | null;
  set music(s: Song | null);
  /**
   * The language this player reads, one of the game's (`languages`, the Texts page): the
   * one that fits their device best, until the game sets another. A language menu is the
   * game's own:
   *
   *   player.language = 'sv'
   *
   * As the volume, nothing remembers it: a game keeps the choice in its saves, and sets it
   * again when it starts. null: their device's again.
   */
  get language(): Language;
  set language(l: Language | null);
  /**
   * A text of the game in the language this player reads, by its name on the Texts page
   * (texts.json), with the values it takes. In the game's first language while it has no translation.
   *
   *   screen.text(screen.viewer.text('coins', { n: 3 }), 8, 8, '#f4f4f4')     // '3 mynt'
   *
   * `{n}` chooses the form of a text that changes with a number (1 coin, 2 coins).
   */
  text<K extends keyof Texts>(name: K, ...values: TextValues<K>): string;
  /** Plays a sound for this player alone, as loud as a sound on screen, centered. */
  play(s: Sound): void;
  /**
   * Plays a sound over and over for this player alone, centered, wherever their screen is,
   * until the loop it gives is stopped: rain, wind. Looping one that loops for them already
   * gives that same loop. A sound that comes from somewhere loops there: `sound(…).loop(this)`.
   *
   *   const rain = player.loop(sound('rain'))
   *   rain.stop()
   */
  loop(s: Sound): Loop;
  /** Waits until this player presses the button (as `press()` does for player 1). */
  press(button: Button): Waitable;
  /** Waits until this player taps the screen, in `area` or anywhere, and gives that pointer (as `tap()` does for player 1). */
  tap(area?: ScreenArea): Script<Pointer>;
  /** Whose a wait is, for `lucarne.scripts()`: nobody's name for player 1. */
  private whose;
}
export declare const players: readonly Player[];
/**
 * Waits for the next player who joins, and gives them: `const player = yield* joined()`.
 * Each player is given once (one script usually waits for them, in a loop). Everyone joins:
 * when the game starts, the player at this machine (player 1, also in `players[0]` from the
 * start), then each one who comes online. After `game.restart()`, everyone still there joins
 * again, in number order. So a game welcomes every player in one place.
 */
export declare function joined(): Script<Player>;
/** Waits for the next player who leaves, and gives them: `const player = yield* left()`. */
export declare function left(): Script<Player>;
/**
 * One frame of a sprite, at a place: what `sprite()` and `anim.sprite` give, and what
 * `screen.sprite()` draws. It never changes; `at()` gives another.
 */
declare class Sprite {
  /** The frame it shows, from 0. */
  readonly frame: number;
  /** Where its origin pixel goes, around what draws it (an actor's feet, in its `draw()`). */
  readonly x: number;
  readonly y: number;
  /** Mirrored left to right, around its origin pixel (a character facing west, drawn facing east). */
  readonly flipX: boolean;
  /** Its name: sprites/<name>.png. */
  get name(): string;
  /** Size of one frame, in pixels. */
  get width(): number;
  get height(): number;
  /** The pixel placed on (x, y), in the frame (its top left if not set). */
  get origin(): {
    readonly x: number;
    readonly y: number;
  };
  /** Number of frames. */
  get frames(): number;
  /** Duration of each frame, in milliseconds. */
  get durations(): readonly number[];
  /** Duration of the whole animation, in milliseconds. */
  get duration(): number;
  /** The same frame with its origin on (x, y), mirrored when `flipX` (not mirrored if left out). */
  at(x: number, y: number, flipX?: boolean): Sprite;
  /**
   * Its box tagged `tag` on its frame, where it is placed and mirrored as the picture is, or
   * null when this frame has none (a frame of a hit without a hurt box: the hero can't be hurt
   * then). Throws for a tag the game has not.
   */
  box(tag: Tag): Box | null;
  /**
   * Where its point named `name` is on its frame, placed and mirrored as the picture is: draw
   * what it holds there, its own origin on it. Every frame has every point of its sprite.
   */
  point(name: string): Readonly<{
    x: number;
    y: number;
  }>;
}
/** The sprite named `name` (sprites/<name>.png), at frame `frame` (from 0), its origin on (0, 0). */
export declare function sprite(name: string, frame?: number): Sprite;
/**
 * A layer's name, as the Settings page names it. In a game folder, lucarne.d.ts lists the
 * game's own (see server/gametypes.mjs): `'water' | 'main' | 'roofs'`.
 */
type Layer = string;
/** What a declaration holds, which says how the editor edits it. */
type Kind = 'number' | 'string' | 'text' | 'flag' | 'place' | 'oneOf' | 'link' | 'sprite';
/**
 * A place in the world: a map, and a point in it. In a map file (and in the editor) the
 * point is in game pixels from the map's top left corner, as a placed actor's feet are, so
 * it moves with its map; in the game it is in the world, like every position.
 */
interface Place {
  map: string;
  x: number;
  y: number;
}
/** A declaration in an actor's header, made by `number()`, `text()`… `T` is its value in the code. */
interface Decl<T> {
  /** What it declares. */
  readonly declares: Kind;
  /** Only for TypeScript: the type of the value the actor gets. Never set. */
  readonly valueType?: T;
}
/** A number: a field in the editor, a number in the map file. */
export declare function number(value?: number): Decl<number>;
/**
 * Any string: a field in the editor, a string in the map file. The game does what it wants with
 * it. For words a player reads, prefer `text()`: they are written with all the others, and translated.
 */
export declare function string(value?: string): Decl<string>;
/**
 * A text of the game, by its name on the Texts page (texts.json): what a sign or a villager says.
 * Picked in the editor, a name in the map file; actors with the same one say the same thing.
 * `player.text()` gives its words:
 *
 *   says: text('guard-halt')                        // in the header
 *   screen.text(screen.viewer.text(this.says), 0, -24, '#f4f4f4')
 *
 * `text()` is null until a map picks one: an actor that may say nothing. A text that takes values
 * (`{n} coins`) is the code's to give, never an actor's.
 */
export declare function text(): Decl<TextName | null>;
export declare function text(name: TextName): Decl<TextName>;
/** True or false: a switch in the editor. (`switch` is a word JavaScript keeps, hence `flag`.) */
export declare function flag(value?: boolean): Decl<boolean>;
/**
 * A place in the world, set on the World page by dragging an arrow from the placed actor to
 * where it leads (a door, a respawn point, a patrol's stop). In the game it is `{ map, x, y }`,
 * in world pixels, or null while it leads nowhere.
 */
export declare function place(): Decl<Place | null>;
/** One of a few words: a dropdown in the editor. The default is the first. */
export declare function oneOf<const T extends readonly string[]>(...options: T): Decl<T[number]>;
/**
 * A link to one placed actor of that class (or of a class extending it), set on the World
 * page with Pick. Read in the code, it is that actor, or null: unset, or removed since. The
 * map holds the target's id, and the link is looked up on every read, so it never holds an
 * actor that was removed.
 */
export declare function link<T>(Type: abstract new (...a: any) => T): Decl<T | null>;
/**
 * A box written in code: a rectangle, and its tag (the first tag, "solid", when it names
 * none), as `{ x, y, width, height, tag }`. A box read from the art (`sprite.box(tag)`) is one.
 */
type BoxInit = Rect & {
  tag?: Tag;
};
/** Declared for TypeScript only: the values an actor's header declares, for `spawn`'s values. */
declare const declared: unique symbol;
/** The values a header declares, as the actor has them. */
type ValuesOf<S> = { -readonly [K in keyof S as K extends 'box' | 'layer' ? never : K]: S[K] extends Decl<infer T> ? T : S[K] extends Sprite ? Sprite : never; };
/** A class of actors, for queries: `find(Hero)`, `this.touching(Slime)`. */
type ActorClass<T extends Actor> = abstract new (...a: any) => T;
/**
 * Something in the game's world, with a position that means something. Extend it, declare
 * what the editor may set in its header (`Actor.with({ … })`), place it on maps or `spawn` it.
 *
 * - `create()` runs once, in the world, with its values set: what a constructor would do.
 * - `draw()` draws the actor around itself: (0, 0) is its position, where a sprite drawn at
 *   (0, 0) puts its origin pixel. Actors are drawn from the top of the world down (by `y`), so
 *   the lower one is in front. Without `draw()` an actor draws nothing.
 * - `preview()` draws it in the editor, and `gizmos()` guides around it there: never in the game.
 * - What it does over time is a script: `this.start(this.patrol())`.
 *
 * The UI is not an actor's: the game draws it, in `services/game.ts`'s `ui()`.
 */
export declare class Actor {
  /** Only for TypeScript: what its header declares (see `spawn`). Never set. */
  readonly [declared]?: {};
  /** Actors have no update(): start a script in create() (a loop with yield wait() runs every update). */
  update?: never;
  /**
   * A class with these declarations added: what the editor can set on each placed actor, and
   * `spawn` on each spawned one. Extend it: `class Guard extends Actor.with({ speed: number(1) })`.
   * `box` is the engine's box (not editable): `box: sprite('hero').box('solid')`, and `layer`
   * the layer it is drawn on (`layer: 'sky'`, see `layer`). Every other key is a declaration
   * made with `number()`, `string()`, `text()`, `flag()`, `place()`, `oneOf()`, `link()`, or a
   * sprite.
   */
  static with<C extends abstract new (...a: any) => Actor, const S extends Record<string, Decl<unknown> | Sprite | Box | BoxInit | Layer | null>>(this: C, header: S): C & (abstract new (...a: any) => InstanceType<C> & ValuesOf<S> & {
    readonly [declared]?: ValuesOf<S>;
  });
  /**
   * Not called by the game: `spawn` creates actors, and maps place them. The engine sets the
   * position and every declared value here, before the class's own fields, which see them.
   */
  constructor();
  /** Called once, in the world, when its values are set. Scripts start here. */
  create?(): void;
  /**
   * What its player does with it, every update: called with their buttons while `player` is
   * set (and the actor is not frozen), before the scripts wake.
   *
   *   control(input: Input) {
   *     this.move(input.x * this.speed, input.y * this.speed)
   *     if (input.pressed('south')) spawn(Bullet, { x: this.x, y: this.y })
   *   }
   *
   * Online, the server runs it, and the player's own machine runs it too, at once, without
   * waiting for the server: it guesses ahead, and is put right when the server answers by
   * playing the buttons since again. So it must give the same result from the same start: it
   * reads `input` (never `player.input` of another), the actor's fields and the world, and
   * keeps what it needs in fields, never in a script's variables. `random()` picks the same
   * numbers on both machines here. What it spawns belongs to the same player, and what it plays
   * is heard at once.
   */
  control?(input: Input): void;
  /** Draws the actor, around (0, 0). Only draws: changes nothing in the game. */
  draw?(): void;
  /**
   * Draws the actor in the editor, around (0, 0), as `draw()` does in the game: on the World page,
   * in its list and on the maps, and in the search. The game never calls it. It sees the values
   * its header declares and what its fields start with; `create()` has not run, links read null
   * and time is 0. When `draw()` needs no more than that: `preview() { this.draw() }`. Without
   * `preview()`, the editor shows a dashed frame with its name.
   */
  preview?(): void;
  /**
   * Draws guides around the actor on the World page, around (0, 0), over everything on the maps:
   * how far it sees, what sets it off. The game never calls it. It sees what `preview()` sees,
   * and draws with `screen` too; the page's Gizmos button shows or hides everyone's.
   */
  gizmos?(): void;
  /** Position in the world, in game pixels (fractions are fine). */
  get x(): number;
  set x(v: number);
  get y(): number;
  set y(v: number);
  /**
   * Its physics box: `{ x, y, width, height, tag }` in game pixels, (x, y) its top left
   * relative to the actor's position, never mirrored. Walls stop it, and the boxes of other
   * actors, those whose tag collides with its own (the collision matrix, on the Settings page).
   * Null: it goes through everything, and nothing bumps into it. Its header gives it one,
   * usually a sprite's: `Actor.with({ box: sprite('hero').box('solid') })`. It may change as
   * the game runs, for this actor alone, by setting a new one: a hero crouching, or flying,
   * the same rectangle with another tag (`this.box = this.box!.as('flying')`). A box written
   * by hand has the first tag unless it names one.
   */
  get box(): Box | null;
  set box(v: Box | BoxInit | null);
  /**
   * The layer it is drawn on (see "Layers"): among the actors and placed sprites of that layer,
   * by `y`, over the layer's tiles and under the layers above. Its header gives it
   * (`Actor.with({ layer: 'sky' })`), else it is on the game's default layer; its scripts may
   * change it (a bird taking off, a hero climbing onto a bridge). Only drawing: what stops it
   * is its box's tag.
   */
  get layer(): Layer;
  set layer(v: Layer);
  /** Its permanent id when placed on a map (the same after `game.restart()`), null when spawned. */
  get id(): string | null;
  /**
   * The player who controls it, or null: its `control()` runs with their buttons every update,
   * and online their machine guesses it ahead (see `control`). An actor spawned inside a
   * `control()` gets the same player.
   *
   *   const hero = spawn(Hero, { x: 40, y: 96 })
   *   hero.player = player
   */
  get player(): Player | null;
  set player(p: Player | null);
  /** The name of the map under its feet now, or null outside every map. */
  get map(): string | null;
  /** Was it removed from the world? */
  get removed(): boolean;
  /**
   * Frozen, it stands still in time: its scripts don't run (they keep their place), its waits
   * don't count, its animations hold their frame. It is still drawn and solid, and a service
   * can still move it. `game.frozen` freezes every actor at once, `map.frozen` the actors a map
   * placed; this one stays frozen while its own is set, whatever the others do. Reads its own.
   */
  get frozen(): boolean;
  set frozen(v: boolean);
  /**
   * Starts a script owned by this actor: it runs now, until its first `yield`. Removing the
   * actor stops it. `this.start(this.patrol())`, with the ().
   */
  start(script: Generator<unknown, unknown, unknown>): ScriptHandle;
  /**
   * Moves by (dx, dy), drawn smoothly between its two positions. An actor with a `box`
   * slides along the walls and the other actors' boxes whose tags collide with its own, and
   * around the corners it only clips. Returns whether it went the whole way (false: something
   * stopped it, to turn around for instance).
   */
  move(dx: number, dy: number): boolean;
  /**
   * Could it go straight to (x, y), its box swept along the line, without a wall in the way?
   * An enemy that can't stops instead of walking into the wall. The walls are the ones that
   * never move (tiles, placed sprites, outside the maps) whose tags collide with its box's:
   * actors are not, since the one it goes to would always be in the way and the others move.
   * Without a box, its feet go, as the first tag.
   */
  canReach(x: number, y: number): boolean;
  /**
   * Occupies an area for this update: `area` (`{ x, y, width, height }`, relative to the
   * actor where it is now, as a box is) is a `tag` for queries, a blade, a spot where it can be
   * hurt. It lives this update only: an actor occupies what it occupies every update, from a
   * script (`for (;;) { this.occupy('hurt', this.body.sprite.box('hurt')); yield wait() }`).
   * Null occupies nothing (a frame without that box). Queries see the areas of the update
   * before, once every actor occupied its own (see `touching`): who occupied first never
   * matters. Areas never block anything: physics is `box`'s.
   */
  occupy(tag: Tag, area: Rect | null): void;
  /**
   * Moves straight to (x, y), with no in-between: a teleport, a door to another room.
   * Walls do not stop it (and an actor placed inside a wall can walk out of it).
   */
  place(x: number, y: number): void;
  /**
   * Takes the actor out of the world, now: it leaves every query, its scripts stop (their
   * finally blocks run before this returns), and it is no longer drawn. Called by its own
   * script, that script ends here too, as `return` would. Again: nothing happens.
   */
  remove(): void;
  /**
   * The actors whose box overlaps this one's (its feet when it has none), in creation order,
   * itself left out, whatever their tags: the collision matrix only says what blocks. With a
   * class, only those of that class (or extending it). Whoever moves does the checking:
   * `for (const coin of this.touching(Coin)) coin.collect()`.
   *
   * With two tags, the areas occupied in the update before (see `occupy`) instead: the actors
   * of that class whose area tagged `theirs` overlaps one of this actor's tagged `mine`.
   *
   *   for (const s of this.touching(Slime, 'blade', 'hurt')) s.hurtBy(this)
   */
  touching<T extends Actor = Actor>(Type?: ActorClass<T>): T[];
  touching<T extends Actor>(Type: ActorClass<T>, mine: Tag, theirs: Tag): T[];
}
/** What `spawn` can set on an actor: its position, and what its header declares. */
type SpawnValues<T extends Actor> = Partial<NonNullable<T[typeof declared]>> & {
  x?: number;
  y?: number;
};
/**
 * Creates an actor in the world: its declared defaults, then `values`, then its `create()`.
 * Returns it once `create()` is done (the scripts it started have run to their first `yield`).
 *
 *   spawn(Villager, { x: 40, y: 96, says: 'nice-weather' })
 */
export declare function spawn<T extends Actor>(Type: abstract new (...a: any) => T, values?: SpawnValues<T>): T;
/**
 * Adds a map of the files to the world again, while the game plays, as it is drawn: its
 * tiles, its sprites, and its actors as it places them, in a free place of its own, away from
 * every other map. What the game changed in the maps of that file is not in it, and its actors
 * run even if the map is Frozen in the editor: a map that is only a pattern stays frozen, and
 * each map added from it plays. Each of its actors is built and put in the world, then their
 * `create()` runs, as when the game starts: a link to an actor of the map leads to its twin in
 * this one, a place into the map leads into this one. Returns where it is, once every
 * `create()` is done.
 *
 *   const floor = addMap('dungeon')                // dungeon#1, then dungeon#2…
 *   hero.place(floor.x + 40, floor.y + 96)
 *   …
 *   floor.remove()                                 // and every actor still in it
 *
 * It is named after its file and its number, counting every map added from that file since
 * the game started, and its actors' ids are their file's followed by the same `#<number>`. A
 * restart has none.
 */
export declare function addMap(name: string): MapRect;
/**
 * The first actor of that class in the world (of a class that extends it too), in creation
 * order, or null: to read the hero from anywhere.
 *
 *   const hero = find(Hero)
 */
export declare function find<T extends Actor>(Type: abstract new (...a: any) => T): T | null;
/**
 * The placed actor with that id, in the world, or null (removed, or no such id). With a
 * class, throws when that actor is not one: `byId(id, Chest)` is a `Chest | null`.
 */
export declare function byId(id: string): Actor | null;
export declare function byId<T extends Actor>(id: string, Type: abstract new (...a: any) => T): T | null;
/** A rectangle of the world, in game pixels: (x, y) its top left. */
interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}
/**
 * The actors in a part of the world, in creation order: the ones whose box overlaps it,
 * and the ones without a box whose feet are in it, whatever their tags. With a class, only
 * actors of that class (or of a class that extends it). Edges that only touch do not count.
 *
 *   // what stands just in front of the hero, facing east
 *   const ahead = actorsIn({ x: this.x + 6, y: this.y - 4, width: 8, height: 8 })
 *
 * With a tag, the actors of that class whose area tagged so, occupied in the update before
 * (see `occupy`), overlaps it: `actorsIn(blast, Slime, 'hurt')`.
 *
 * The engine looks only near the area, however many actors the world holds.
 */
export declare function actorsIn(area: Area): Actor[];
export declare function actorsIn<T extends Actor>(area: Area, Type: ActorClass<T>): T[];
export declare function actorsIn<T extends Actor>(area: Area, Type: ActorClass<T>, tag: Tag): T[];
/** A point of the world, as a camera's follow function gives it. */
interface Point {
  x: number;
  y: number;
}
/**
 * What part of the world a player's screen shows: (x, y) is the world position at the top
 * left of the screen. It stays at (0, 0) unless the game moves it or makes it follow an actor.
 * Each player has one (`player.camera`); `camera` is player 1's.
 */
declare class Camera {
  x: number;
  y: number;
  /**
   * Moves the picture of the world, in pixels, after the camera followed and stopped at its
   * map's edges: a shake, a jolt, a sway. It may show past the map's edge, and only the world
   * moves (`ui()` stays). `x` and `y` keep where the camera looks.
   *
   *   camera.offset = { x: Math.round(Math.sin(time.ticks * 2.3) * shake), y: 0 }
   */
  offset: Point;
  /**
   * The name of the map the camera is in: the map of the actor it follows, so the room the
   * player is in. Null when it follows nothing, or its actor is outside every map.
   */
  get map(): string | null;
  /** Emitted when `map` changes (not when a game starts): the player went into another room. */
  get moved(): Signal;
  /**
   * Keeps an actor in the middle of the screen (or stops following, with null). The camera
   * moves after every actor has updated, so it always shows where the actor ended up.
   *
   * It stays inside the map the actor is in, stopping at its edges. When the actor goes
   * into another map, the camera snaps to it at once: maps are never smaller than the
   * screen, so the maps around the one shown never appear.
   *
   * With `look`, it keeps the point `look` gives in the middle instead, still inside the
   * actor's map: a camera that looks ahead, eases, or frames two players. `look` is called
   * after every script of the update, so it sees where every actor ended up, and only reads.
   *
   *   camera.follow(hero, () => ({ x: hero.x + hero.facing * 24, y: hero.y - 8 }))
   */
  follow(actor: Actor | null, look?: () => Point): void;
}
/** Player 1's camera: what the screen of the machine running the game shows. */
export declare const camera: Camera;
interface TextOptions {
  /** The font to write with (the game's font by default). */
  font?: Font;
  /** Wraps lines at this width, in pixels, between words (Chinese and Japanese, between characters). */
  width?: number;
}
declare class Font {
  readonly name: string;
  /** How far a line is from the next, in pixels: a cell's height. */
  readonly lineHeight: number;
  private readonly glyphs;
  private readonly spaceAdvance;
  /** Does the font have this character? */
  has(ch: string): boolean;
  /** How far the next character starts after this one, in pixels. */
  advance(ch: string): number;
  /**
   * The lines a text is written on: at its line breaks, and between words to fit `width`.
   * Chinese and Japanese have no spaces: they wrap between characters, a closing mark never
   * first on a line, an opening one never last.
   */
  lines(text: string, width?: number): string[];
  /** Width of one line, in pixels. */
  lineWidth(line: string): number;
  /**
   * Size of a text as written, wrapped at `width` if given: from the top of its first line's
   * capitals to the foot of its last line's. Accents rise above it, descenders (g, p) hang
   * below it, as `screen.text` writes it.
   */
  measure(text: string, width?: number): {
    width: number;
    height: number;
  };
}
/**
 * The font named `name` (fonts/<name>.png). Without a name, the game's font: the only one
 * in fonts/ (with several, name the one you want).
 */
export declare function font(name?: string): Font;
/**
 * Every shader the game can draw with, by name, with its values: the engine's (sprite, fill,
 * text) and the game's own (shaders/<name>.glsl). In a game folder, lucarne.d.ts lists them
 * (see server/gametypes.mjs): a `float` or `int` is a number, a `bool` a boolean, a `vec2`
 * `{ x, y }`, a `vec3` or `vec4` a color ('#rrggbb'), a `sampler2D` a sprite.
 */
type Shaders = Record<string, Record<string, unknown>>;
/**
 * A shader to draw with, by name, and its values: what `shader()` gives. It never changes:
 * `with()` gives another.
 */
declare class Shader<N extends keyof Shaders = keyof Shaders> {
  /** Its name: shaders/<name>.glsl, or one of the engine's (sprite, fill, text). */
  readonly name: N;
  /**
   * The same shader with these values, the others as they were: `shader('smoke').with({
   * density: 0.4 })`. A number for a `float` or `int` (a whole one), a boolean for a `bool`,
   * `{ x, y }` for a `vec2`, a color ('#rrggbb', '#rrggbbaa') for a `vec3` or `vec4`, a sprite
   * for a `sampler2D` (read in the shader with `picture(name, at)`).
   */
  with(values: Partial<Shaders[N]>): Shader<N>;
}
/**
 * The shader named `name` (shaders/<name>.glsl, or one of the engine's: sprite, fill, text),
 * its values the file's defaults: draw with it where a color goes, `screen.rect(0, 0, 8, 8,
 * shader('smoke'))`, or after a sprite, `screen.sprite(sprite('hero'), shader('flash'))`.
 * `with()` gives it other values.
 */
export declare function shader<N extends keyof Shaders>(name: N): Shader<N>;
/**
 * The values a game's own render.ts declares (`export const values = { night: number(0) }`),
 * each as its code reads it: what `screen.set` gives, and `frame.values` and `thing.values`
 * hold. In a game folder, lucarne.d.ts types them from render.ts (see server/gametypes.mjs); a
 * game without its own render.ts has none.
 */
type RenderValues = Record<string, number | string | boolean>;
export declare const screen: {
  /** Width of the screen, in game pixels. */
  width: number;
  /** Height of the screen, in game pixels. */
  height: number;
  /**
   * The player this is drawn for, in `draw()` and `ui()`: each player sees their own screen
   * (their camera, their UI). An actor's `draw()` that reads it is drawn once per player, so
   * it may draw something for one player only (a marker over your own hero). Anywhere else it
   * throws: what the game does never depends on who looks.
   */
  readonly viewer: Player;
  /**
   * Fills the whole screen with a color: "#rrggbb", "#rrggbbaa" (see-through), or
   * "rgba(r, g, b, a)" with `a` from 0 to 1. Any other color throws. A shader goes wherever a
   * color goes: `shader('fog')` draws every pixel through it.
   */
  clear(color: string | Shader): void;
  /**
   * Fills a rectangle with a color ("#1a1c2c", see `clear`), or draws it through a shader
   * (`shader('smoke')`): its `at` runs over the rectangle, in game pixels.
   */
  rect(x: number, y: number, width: number, height: number, color: string | Shader): void;
  /**
   * Draws a sprite: its frame, its origin pixel where it is placed (`sprite('chest').at(0, -4)`),
   * around the actor drawing it in its `draw()`, on the world in the ground's, on the screen in
   * `ui()`. An animation's is `anim.sprite`, the frame it shows where it is.
   *
   * Through a shader when one is given (`shader('flash')`): it runs over the frame, its `at`
   * in the frame's pixels (mirrored when the sprite is), `picture(at)` the sprite's art.
   */
  sprite(s: Sprite, shader?: Shader): void;
  /**
   * Draws a sprite's frame as a box of any size, its top left on (x, y): its middle row and
   * middle column stretch, its edges and corners stay as drawn. A window frame is drawn once
   * and fits any text.
   *
   * Through a shader when one is given: its `at` runs over the box drawn, `size` is the box,
   * `picture(at)` the panel's art stretched as it is drawn.
   */
  panel(s: Sprite, x: number, y: number, width: number, height: number, shader?: Shader): void;
  /**
   * Writes text with the top of its capitals on y, its first character at x, in the game's
   * font (see fonts.ts): accents rise above y, descenders (g, p) hang below. Lines break at
   * "\n", and between words to fit `options.width`, `font().lineHeight` apart. In a color,
   * as `clear` takes it, or through a shader: each character is drawn through it, its `at` in
   * the character's pixels, `picture(at)` its glyph.
   */
  text(text: string, x: number, y: number, color: string | Shader, options?: TextOptions): void;
  /**
   * Labels what is being drawn with values for the game's own render.ts, which declares them
   * with their defaults (`export const values = { night: number(0) }`). In an actor's `draw()`,
   * the actor: render.ts reads `thing.values` (a depth to sort by, a glow to gather). In the game
   * service's `draw()` or `ui()`, the whole frame: `frame.values`. What an update does not set
   * keeps its default; the last set wins. Values are the last update's, never between two:
   * what moves smoothly is `time` in a shader.
   *
   *   screen.set({ night: this.dusk })
   */
  set(values: Partial<RenderValues>): void;
};
/** A server players can join: a game run by `lucarne host`, for this version of the game. */
interface Server {
  /** What `net.join()` takes. */
  readonly code: string;
  /** How many play there, as of a few seconds ago. */
  readonly players: number;
}
/** Why the last session of this machine as a guest ended, for the game to say. */
type Ended = 'closed' | 'lost';
export declare const net: {
  /**
   * Opens this game to guests: waits until the meeting point gives it a code, and returns it
   * (5 letters, no I or O; a server run by `lucarne host` has 12, and keeps them for good). From then on, anyone with the code joins, until `net.close()` or
   * the game stops. Hosting again returns the same code (after `net.close()`, a new one).
   */
  host(): Script<string>;
  /**
   * Joins the game hosted under `code`. On success, this machine's game stops and it shows
   * the host's: the script never goes on. Throws when it cannot (no game with that code,
   * another version of the game, full, no connection): the message says why. A script stopped
   * while it joins (a "cancel" in the game's menu) cancels the join.
   */
  join(code: string): Script<void>;
  /**
   * The servers of this game that are up (each a game run by `lucarne host`, from the same
   * files as this one), the fullest first: an empty list when there is none. Join one with
   * `net.join(server.code)`; a game lists them in its own menu, or joins the first by itself.
   * A game a player hosts is never listed: only its code leads to it. Throws when the meeting
   * point cannot be reached: the message says why.
   */
  servers(): Script<Server[]>;
  /** Takes no more guests: the code stops working. The players online stay. */
  close(): void;
  /**
   * Sends a player away (a "leave" in their menu, or the host's choice): a guest's machine goes
   * back to its own game. A player who already left is left alone; player 1 is this machine.
   */
  leave(player: Player): void;
  /**
   * The code guests join with while hosting, else null: after `net.close()`, and when the
   * meeting point forgot the room (the host's page was hidden a long while). Host again for a
   * new code; the players online stay.
   */
  readonly code: string | null;
  /**
   * Why this machine's last visit to another's game ended, once its own game started again:
   * `'closed'` (the host stopped, or sent it away), `'lost'` (the connection was lost), or
   * null (it never joined one).
   */
  readonly ended: Ended | null;
};
/**
 * A singleton of the game: extend it in services/<name>.ts, and reach it with `use()`. Its
 * `create()` runs once all services are built, before any placed actor exists.
 */
export declare abstract class Service {
  /** Services have no update(): start a script in create() (a loop with yield wait() runs every update). */
  update?: never;
  /** Not called by the game: the engine builds every service when the game starts. */
  constructor();
  /** Called once when the game starts, after every service is built and before the placed actors. */
  create?(): void;
  /**
   * Starts a script owned by this service: it runs now, until its first `yield`. A service is
   * never frozen: its scripts run while the actors are.
   */
  start(script: Generator<unknown, unknown, unknown>): ScriptHandle;
}
/**
 * The one instance of that service, built if needed. Throws for a class that is not a
 * service of the game, and at the top of a file (call it in a field or a method).
 *
 *   inventory = use(Inventory)
 */
export declare function use<T extends Service>(Type: abstract new (...a: any) => T): T;
/** How what is drawn combines with what is there: over it, added to it, or multiplying it. */
type Blend = 'normal' | 'add' | 'multiply';
/** Which pixels drawing keeps: all, the opaque ones only, or the see-through ones only (an alpha test). */
type Keep = 'all' | 'opaque' | 'see-through';
/**
 * Something a layer holds besides its tiles, the ground, the UI, or a layer's tiles: what
 * `target.draw` takes. Each is drawn through its own shader.
 */
declare class Thing {
  /** Where it is in the world, in game pixels: an actor's feet (between its last two places), a placed sprite's origin. */
  readonly x: number;
  readonly y: number;
  /** Its creation order: an actor's, or a placed sprite's (behind the actors at the same y). */
  readonly order: number;
  /** Its layer, by its place from the bottom. */
  readonly layer: number;
  /**
   * What its `draw()` set with `screen.set`, over the defaults render.ts declares: a placed
   * sprite and a layer's tiles hold the defaults. The last update's, never between two.
   */
  get values(): Readonly<RenderValues>;
}
/** A layer of the frame, from the bottom: its tiles, and its things in no order. */
interface FrameLayer {
  readonly name: string;
  readonly tiles: Thing;
  readonly things: Thing[];
}
/** What `draw` takes besides the things. */
interface DrawOptions {
  /** Game pixels added to where every thing lands. */
  offset?: {
    x: number;
    y: number;
  };
  /** 'normal' (over what is there), 'add' or 'multiply'. */
  blend?: Blend;
  /** Keeps only the 'opaque' or the 'see-through' pixels of what is drawn ('all' by default). */
  keep?: Keep;
}
/** A texture a pipeline draws into, or the screen. */
declare class Target {
  private readonly frame;
  /** Its area, in game pixels. */
  readonly width: number;
  readonly height: number;
  /** Its pixels per game pixel. */
  readonly density: number;
  /** Draws things into the target, each through its own shader, in the order given. */
  draw(things: Thing | readonly Thing[], options?: DrawOptions): void;
  /**
   * Runs a shader once per pixel of the whole target, other targets as its inputs, by the names
   * its shader gives them (`uniform sampler2D world;`: `{ world: aTarget }`). Its other values
   * are its defaults, or the ones given: `pass(shader('present').with({ shift }), { world })`.
   */
  pass(shader: keyof Shaders | Shader, inputs?: Record<string, Target>): void;
  /** Fills the whole target with a color ("#00000000" empties it). */
  clear(color: string): void;
}
/** What a pipeline gets for one displayed frame. */
interface Frame {
  /** What the player sees: `width` × `height` game pixels at `scale` display pixels each. */
  readonly screen: Target;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  /** Where the camera's top left is in the world, in game pixels, between the last two updates. */
  readonly camera: {
    readonly x: number;
    readonly y: number;
  };
  /** The game's clock, in seconds, between the last two updates. */
  readonly time: number;
  /**
   * What the game service set with `screen.set` in its `draw()`, then its `ui()`, over the
   * defaults render.ts declares. The last update's, never between two.
   */
  readonly values: Readonly<RenderValues>;
  /** The game service's `draw()`: the ground, through the camera. */
  readonly ground: Thing;
  /** The layers, from the bottom. */
  readonly layers: readonly FrameLayer[];
  /** The game service's `ui()`, on the screen itself. */
  readonly ui: Thing;
  /** A texture for this frame, `width` × `height` game pixels, `density` of its pixels per game pixel, transparent. */
  target(width: number, height: number, density: number): Target;
}
/**
 * A tileset's name, as in tiles/ (`tiles/farm.png`: `'farm'`). In a game folder, lucarne.d.ts
 * lists the game's own (see server/gametypes.mjs): `'farm' | 'house' | 'water'`.
 */
type Tileset = string;
/**
 * A tile as the game names it: a tile of a tileset by its column and row there, an animation
 * of the tileset by its name, or the tileset alone for its autotile (Dual grid, Lines). `turn`
 * is how it is laid down, as on the World page: its quarter turns clockwise (0 to 3), plus 4
 * when it is mirrored left to right first; 0 if left out.
 */
type Tile = {
  tileset: Tileset;
  col: number;
  row: number;
  turn?: number;
} | {
  tileset: Tileset;
  animation: string;
  turn?: number;
} | {
  tileset: Tileset;
};
/**
 * Puts a tile in the cell under a point of the world (game pixels), on its layer (its
 * tileset's, as everywhere): it replaces the tile that layer had there, and leaves the others.
 * From then on the cell is drawn and stops what its new boxes stop, as if the map had it.
 *
 *   setTile(x, y, { tileset: 'farm', col: 3, row: 0 })              // hoed soil
 *   setTile(x, y, { tileset: 'house', col: 0, row: 2, turn: 1 })    // a door, turned
 *   setTile(x, y, { tileset: 'outdoor', animation: 'torch' })
 *   setTile(x, y, { tileset: 'water' })                             // an autotile
 *
 * Throws outside every map, and for a tile its tileset does not have.
 */
export declare function setTile(x: number, y: number, tile: Tile): void;
/**
 * Empties a layer of the cell under a point of the world (game pixels): the tile that layer had
 * there is gone, the others stay. Throws outside every map.
 */
export declare function clearTile(x: number, y: number, layer: Layer): void;
/**
 * The tile of a layer in the cell under a point of the world (game pixels), as `setTile` takes
 * it (its `turn` always said, but for an autotile), or null when that layer has none there, or
 * outside every map.
 *
 *   const t = tileAt(x, y, 'ground')
 *   if (t && 'col' in t && t.tileset === 'farm' && t.col === 3) …   // hoed already
 */
export declare function tileAt(x: number, y: number, layer: Layer): Tile | null;
interface AnimationOptions {
  /** 1 normal, 2 twice as fast, 0 holds the frame. */
  speed?: number;
}
interface Animation {
  /** The frame it shows now, where it is: what `screen.sprite()` draws. */
  readonly sprite: Sprite;
  /** The frame it shows now, from 0. */
  readonly frame: number;
  /** Where its sprite's origin goes, around its owner (an actor's feet): (0, 0) at first. */
  x: number;
  y: number;
  /** Mirrored left to right, around its sprite's origin. */
  flipX: boolean;
  /** 1 normal, 2 twice as fast, 0 holds the frame. Changing it never makes the animation jump. */
  speed: number;
  /**
   * Plays `s` from its first frame (nothing changes when it plays already, so calling it every
   * update is fine). Yield it to wait until `s` has played once from here: the animation keeps
   * looping after that, until something else plays.
   */
  play(s: Sprite, options?: AnimationOptions): Waitable;
  /** Yield it to wait until frame `frame` (of `s`, else of what plays) begins. */
  shows(frame: number, s?: Sprite): Waitable;
}
/**
 * An animation playing `s`, on the clock of the actor or service that makes it (a field,
 * create(), a script): an actor's holds still while it is frozen. Make it in a field or a method.
 */
export declare function animation(s: Sprite, options?: AnimationOptions): Animation;
export declare const time: {
  /** Updates since the game started (60 per second). */
  readonly ticks: number;
  /** Milliseconds since the game started. */
  readonly ms: number;
};
/**
 * Writes values in Play's Log, with the update, who logged them and the line of code:
 * `log('hit', this.health)`. Numbers, texts, lists, sprites; an actor (`log(this)`) shows its
 * values. They are kept as they are now, whatever they become later. A line that logs at every
 * update stays one row, with its last values and a count. Works everywhere, `draw()` included.
 * An exported game logs nothing.
 */
export declare function log(...values: unknown[]): void;
export declare const saves: {
  /** The value saved under `key` (a copy: changing it changes no save), or null. */
  read(key: string): unknown;
  /**
   * Saves a value under `key`, replacing what was there. Only plain JSON goes in (objects,
   * lists, text, finite numbers, true and false, null): anything that would not come back the
   * same throws. Save an actor's id, not the actor.
   */
  write(key: string, value: unknown): void;
  /** Every key saved, sorted. */
  list(): string[];
  /** Removes the save under `key` (nothing when there is none). */
  remove(key: string): void;
};
interface Random {
  /** A number from 0 to 1 (never 1), from the game's seeded generator. */
  (): number;
  /** The generator's state: four whole numbers from 0 to 2^32 − 1. Set it back to repeat what follows. */
  state: [number, number, number, number];
}
export declare const random: Random;
export type { Animation, AnimationOptions, Area, Blend, Box, BoxInit, Button, Camera, Decl, Device, DrawOptions, Ended, Font, Frame, FrameLayer, Game, Input, Keep, Kind, Language, Layer, Loop, MapRect, Place, Player, Pointer, Random, Rect, RenderValues, ScreenArea, Script, ScriptHandle, Server, Shader, Shaders, Signal, Song, Sound, SpawnValues, Sprite, Tag, Target, TextName, TextOptions, Texts, Thing, Tile, Tileset, ValuesOf, Volume, Waitable };
