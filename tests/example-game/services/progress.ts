import { Service, byId, find, saves, use } from 'lucarne'
import Inventory from './inventory'
import Hero from '../actors/hero'
import Chest from '../actors/chest'

interface SaveData { version: 1; coins: number; items: string[]; opened: string[]; at: { x: number; y: number } }

export default class Progress extends Service {
  opened: string[] = []                           // ids of the chests opened

  save() {
    const hero = find(Hero)!
    const inv = use(Inventory)
    const data: SaveData = { version: 1, coins: inv.coins, items: inv.items, opened: this.opened, at: { x: hero.x, y: hero.y } }
    saves.write('slot1', data)
  }

  load() {                                        // always on a fresh world: only apply differences
    const s = saves.read('slot1') as SaveData | null
    if (!s) return
    const inv = use(Inventory)
    inv.coins = s.coins
    inv.items = [...s.items]
    this.opened = [...s.opened]
    for (const id of s.opened) byId(id, Chest)?.showOpen()
    find(Hero)!.place(s.at.x, s.at.y)
  }
}
