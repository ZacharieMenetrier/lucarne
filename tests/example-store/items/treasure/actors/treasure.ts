import { Actor, screen, shader, sound, sprite } from 'lucarne'

/** A chest that twinkles until someone opens it: the hero that touches it calls `open()`. */
export default class Treasure extends Actor.with({
  box: sprite('treasure').box('solid'),
}) {
  opened = false

  open() {
    if (this.opened) return
    this.opened = true
    sound('treasure-open').play(this)
  }

  draw() {
    if (this.opened) screen.sprite(sprite('treasure', 1))
    else screen.sprite(sprite('treasure'), shader('glint'))
  }

  preview() { this.draw() }
}
