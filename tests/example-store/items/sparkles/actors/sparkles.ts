import { Actor, number, random, screen, string, time, wait, type Script } from 'lucarne'

interface Spark {
  born: number
  dx: number
  dy: number
}

/**
 * A fountain of sparks: place it on a map, or `spawn(Sparkles, { x, y, updates: 10 })` for a
 * burst that ends by itself.
 */
export default class Sparkles extends Actor.with({
  color: string('#ffcd75'),
  // How long it makes sparks, in updates; 0: always.
  updates: number(0),
  // How long a spark lives, in seconds.
  life: number(0.8),
}) {
  sparks: Spark[] = []

  create() { this.start(this.shower()) }

  *shower(): Script {
    for (let n = 0; this.updates === 0 || n < this.updates; n++) {
      this.sparks = this.sparks.filter((s) => time.ms - s.born < this.life * 1000)
      this.sparks.push({ born: time.ms, dx: random() * 40 - 20, dy: -40 - random() * 30 })
      yield wait(2)
    }
    yield wait(Math.ceil(this.life * 60))
    this.remove()
  }

  draw() {
    for (const s of this.sparks) {
      const t = (time.ms - s.born) / 1000
      if (t > this.life) continue
      const size = t < this.life / 2 ? 2 : 1
      screen.rect(Math.round(s.dx * t), Math.round(s.dy * t + 60 * t * t), size, size, this.color)
    }
  }

  /** A few sparks in the air: none is there before it runs. */
  preview() {
    for (const [x, y] of [[-6, -9], [-1, -13], [4, -10], [1, -5]]) screen.rect(x, y, 2, 2, this.color)
  }
}
