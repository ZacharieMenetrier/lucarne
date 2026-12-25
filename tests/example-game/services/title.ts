import { Service, game, use, type Script } from 'lucarne'
import Menus from './menus'
import Progress from './progress'

export default class Title extends Service {
  create() { this.start(this.menu()) }            // every Play and every restart begins here

  *menu(): Script {
    game.frozen = true                            // the world waits behind the title
    try {
      const pick = yield* use(Menus).choose(['title-new-game', 'title-continue'])
      if (pick === 1) use(Progress).load()
    } finally {
      game.frozen = false
    }
  }
}
