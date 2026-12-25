import { Service, screen, use } from 'lucarne'
import Inventory from './inventory'

export default class Hud extends Service {
  render() { screen.text(screen.viewer.text('coins', { n: use(Inventory).coins }), 4, 4, '#f4f4f4') }
}
