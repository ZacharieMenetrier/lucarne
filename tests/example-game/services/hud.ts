import { Service, screen, use } from 'lucarne'
import Inventory from './inventory'

export default class Hud extends Service {
  render() { screen.text(`${use(Inventory).coins} coins`, 4, 4, '#f4f4f4') }
}
