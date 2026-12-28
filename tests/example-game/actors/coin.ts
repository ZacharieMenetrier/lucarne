import { Actor, screen, sprite, use } from 'lucarne'
import Inventory from '../services/inventory'

export default class Coin extends Actor {
  collect() { use(Inventory).addCoins(1); this.remove() }
  draw() { screen.sprite(sprite('coin')) }
  preview() { this.draw() }
}
