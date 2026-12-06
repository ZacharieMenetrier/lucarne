import { Actor, animation, lines, screen, sprite, use, type Script } from 'lucarne'
import Dialogue from '../services/dialogue'
import Progress from '../services/progress'

export default class Guard extends Actor.with({
  box: sprite('guard').box('solid'),
  face: sprite('guard'),
  lines: lines('Halt!', 'The chest is yours, traveler.', 'Your progress is saved.'),
}) {
  body = animation(this.face)
  talking = false

  greet() { if (!this.talking) this.start(this.talk()) }

  *talk(): Script {
    this.talking = true
    try {
      yield use(Dialogue).say(...this.lines)      // the guard freezes; the dialogue runs
      use(Progress).save()                        // a save point
    } finally {
      this.talking = false
    }
  }

  draw() { screen.sprite(this.body.sprite) }
}
