import { Service, game, use, type Script } from 'lucarne'
import Menus from './menus'
import Progress from './progress'

export default class Title extends Service {
  create() { this.start(this.menu()) }            // every Play and every restart begins here

  *menu(): Script {
    game.pause()                                  // the world waits behind the title
    const pick = yield* use(Menus).choose(['New game', 'Continue'])
    if (pick === 1) use(Progress).load()
  }                                               // ends: the pause is released
}
