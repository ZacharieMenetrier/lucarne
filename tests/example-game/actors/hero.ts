import { Actor, actorsIn, animation, camera, input, number, screen, sprite, wait, type Script } from 'lucarne'
import Coin from './coin'
import Chest from './chest'
import Guard from './guard'

/** How far around its feet the hero opens and greets. */
const REACH = 12

export default class Hero extends Actor.with({ box: sprite('hero-idle').box('solid'), speed: number(1.25) }) {
  body = animation(sprite('hero-idle'))

  create() {
    camera.follow(this)
    this.start(this.control())
  }

  *control(): Script {
    for (;;) {
      const moving = input.x !== 0 || input.y !== 0
      this.body.play(sprite(moving ? 'hero-walk' : 'hero-idle'))
      if (input.x !== 0) this.body.flipX = input.x < 0
      this.move(input.x * this.speed, input.y * this.speed)
      for (const coin of this.touching(Coin)) coin.collect()   // whoever moves checks
      if (input.pressed('south')) this.interact()
      yield wait()
    }
  }

  interact() {
    const near = { x: this.x - REACH, y: this.y - REACH, width: REACH * 2, height: REACH * 2 }
    actorsIn(near, Chest)[0]?.open()
    actorsIn(near, Guard)[0]?.greet()
  }

  draw() { screen.sprite(this.body.sprite) }
  preview() { this.draw() }
  gizmos() { screen.rect(-REACH, -REACH, REACH * 2, REACH * 2, '#41a6f640') }
}
