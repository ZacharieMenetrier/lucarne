import { Actor, actorsIn, animation, camera, input, number, screen, sprite, wait, type Script } from 'lucarne'
import Coin from './coin'
import Chest from './chest'
import Guard from './guard'

export default class Hero extends Actor.with({ box: sprite('hero-idle').box, speed: number(1.25) }) {
  body = animation(sprite('hero-idle'))
  flip = false

  create() {
    camera.follow(this)
    this.start(this.control())
  }

  *control(): Script {
    for (;;) {
      const moving = input.x !== 0 || input.y !== 0
      this.body.play(sprite(moving ? 'hero-walk' : 'hero-idle'))
      if (input.x !== 0) this.flip = input.x < 0
      this.move(input.x * this.speed, input.y * this.speed)
      for (const coin of this.touching(Coin)) coin.collect()   // whoever moves checks
      if (input.pressed('action')) this.interact()
      yield wait()
    }
  }

  interact() {
    const near = { x: this.x - 12, y: this.y - 12, width: 24, height: 24 }
    actorsIn(near, Chest)[0]?.open()
    actorsIn(near, Guard)[0]?.greet()
  }

  draw() { screen.sprite(this.body, 0, 0, { flipX: this.flip }) }
}
