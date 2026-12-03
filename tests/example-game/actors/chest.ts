import { Actor, screen, sprite, text, use } from 'lucarne'
import Inventory from '../services/inventory'
import Progress from '../services/progress'

export default class Chest extends Actor.with({ box: sprite('chest').box, item: text('key') }) {
  isOpen = false

  open() {
    if (this.isOpen) return
    this.showOpen()
    use(Inventory).addItem(this.item)
    if (this.id) use(Progress).opened.push(this.id)
  }

  showOpen() { this.isOpen = true }

  draw() { screen.sprite(sprite('chest'), 0, 0, { frame: this.isOpen ? 1 : 0 }) }
}
