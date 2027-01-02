// Lucarne's runtime: what a game's code imports, and nothing else (the engine's own parts are
// imported by the editor from their modules). lucarne.d.ts, written into every game folder,
// is made from this file's exports (see scripts/dts.mjs).
//
//   import { Actor, camera, input, number, screen, sprite, wait, type Script } from 'lucarne'
//
//   export default class Hero extends Actor.with({ speed: number(1.25) }) {   // actors/hero.ts
//     create() { camera.follow(this); this.start(this.control()) }
//     *control(): Script {
//       for (;;) {
//         this.move(input.x * this.speed, input.y * this.speed)
//         yield wait()
//       }
//     }
//     draw() { screen.sprite(sprite('hero')) }                             // around itself
//   }

export { game, type Game } from './game'
export { camera, type Camera } from './camera'
export { Actor, actorsIn, byId, find, spawn, type Area, type SpawnValues, type ValuesOf } from './world'
export { languages, type Language, type TextName, type Texts } from './texts'
export { joined, left, players, type Player, type Volume } from './players'
export { net, type Ended, type Server } from './net/net'
export { ask, type Answer, type Asking } from './ask'
export { Service, use } from './services'
export { type Box, type Rect } from './collision'
export { type Tag } from './tags'
export { type Layer } from './layers'
export { shader, type Shader, type Shaders } from './shader'
export { type DrawOptions, type Frame, type FrameLayer, type Target, type Thing } from './frame'
export { type Blend, type Keep } from './paint'
export { type BoxInit } from './values'
export { map, mapAt, type MapRect } from './maps'
export { addMap } from './world'
export { clearTile, setTile, tileAt, type Tile, type Tileset } from './tiles'
export { flag, link, number, oneOf, place, string, text, type Decl, type Kind, type Place } from './values'
export { input, type Button, type Device, type Input, type Pointer } from './input'
export { screen, type RenderValues } from './screen'
export { sprite, type Sprite } from './sprites'
export { animation, type Animation, type AnimationOptions } from './animation'
export { sound, type Loop, type Sound } from './sound/sounds'
export { song, type Song } from './sound/music'
export { font, type Font, type TextOptions } from './fonts'
export { press, signal, tap, until, wait, type ScreenArea, type Script, type ScriptHandle, type Signal, type Waitable } from './scripts'
export { time } from './time'
export { log } from './log'
export { saves } from './saves'
export { random, type Random } from './random'
