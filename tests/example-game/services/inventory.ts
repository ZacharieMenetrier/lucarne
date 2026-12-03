import { Service, signal } from 'lucarne'

export default class Inventory extends Service {
  coins = 0
  items: string[] = []
  changed = signal()
  addCoins(n: number) { this.coins += n; this.changed.emit() }
  addItem(item: string) { this.items.push(item); this.changed.emit() }
}
