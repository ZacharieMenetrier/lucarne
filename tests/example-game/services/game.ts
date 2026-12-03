import { Service, screen, use } from 'lucarne'
import Hud from './hud'
import Dialogue from './dialogue'
import Menus from './menus'

export default class Game extends Service {
  draw() { screen.clear('#1a1c2c') }
  ui() { use(Hud).render(); use(Dialogue).render(); use(Menus).render() }
}
