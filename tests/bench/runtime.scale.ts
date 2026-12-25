// The engine at the size of a large game: what one update or one frame costs.
// `npm run bench`. Drawing is measured without a GPU (node has none): what it counts is the
// engine's own work, up to the vertices the WebGL2 painter uploads (tests/painter.ts).

import { describe } from 'vitest'
import { FRAME_BUDGET, measure } from './measure'
import '../browser'
import { loadGame } from '../../runtime/engine'
import { Rects } from '../../runtime/collision'
import { mapAt, solidsIn, type MapData } from '../../runtime/maps'
import { tileCode } from '../../runtime/tilecodes'
import { attachScreen } from '../../runtime/frame'
import { recordingPainter } from '../painter'
import { sprite } from '../../runtime/sprites'
import { wait, type Script } from '../../runtime/scripts'
import { updateGame } from '../../runtime/engine'
import { DEFAULT_SETTINGS } from '../../runtime/game'
import { camera } from '../../runtime/camera'
import { Actor, find, spawn } from '../../runtime/world'
import { drawWorld } from '../../runtime/pictures'
import { setTile } from '../../runtime/tiles'
import { screen } from '../../runtime/screen'

const T = 16
const sheet = {} as CanvasImageSource
const body = { tag: 0, x: 4, y: 12, width: 8, height: 4 }
const spriteData = { name: 'body', frameWidth: 16, frameHeight: 16, durations: [100, 100], origin: { x: 8, y: 15 }, boxes: [[body], [body]], sheet }

/** `count` maps of 80 × 64 tiles side by side, rows of 15, ground with walls around. */
function maps(count: number): MapData[] {
  const out: MapData[] = []
  for (let m = 0; m < count; m++) {
    const w = 80
    const h = 64
    const cells = Uint32Array.from({ length: w * h }, (_, i) => {
      const x = i % w
      const y = Math.floor(i / w)
      const wall = x === 0 || y === 0 || x === w - 1 || y === h - 1
      return tileCode(0, i % 8, wall ? 3 : 0)
    })
    out.push({ name: `map-${m}`, x: (m % 15) * w, y: Math.floor(m / 15) * h, width: w, height: h, tilesets: ['ground'], planes: [cells], actors: [], sprites: [] })
  }
  return out
}

function world(mapCount: number) {
  const boxes = Array.from({ length: 8 }, (_, c) => ({ column: c, row: 3, tag: 0, x: 0, y: 0, width: T, height: T }))
  loadGame({ settings: { ...DEFAULT_SETTINGS, tags: ['solid', 'hurt', 'blade'] }, sprites: [spriteData], tilesets: [{ name: 'ground', sheet, boxes }], maps: maps(mapCount) })
  // The CPU side of the WebGL2 painter: every quad's vertices written, nothing kept.
  attachScreen(recordingPainter(320 * 6, 176 * 6, { keep: false }), 6)
}

class Thing extends Actor {
  draw() {
    screen.sprite(sprite('body'))
  }
}

class Walker extends Actor.with({ box: { x: -4, y: -3, width: 8, height: 4 } }) {
  #a = 0
  create() {
    this.start(this.walk())
  }
  *walk(): Script {
    for (;;) {
      yield wait()
      if (!this.move(Math.cos(this.#a) * 0.5, Math.sin(this.#a) * 0.5)) this.#a += 1.3
    }
  }
  draw() {
    screen.sprite(sprite('body'))
  }
}

/**
 * A walker that also occupies where it can be hurt, every update, larger than its body; one in
 * ten holds a blade out and checks what it cuts (see "Areas" in world.ts).
 */
class Fighter extends Actor.with({ box: { x: -4, y: -3, width: 8, height: 4 } }) {
  #a = 0
  fights = false
  cut = 0
  create() {
    this.start(this.walk())
  }
  *walk(): Script {
    for (;;) {
      yield wait()
      if (!this.move(Math.cos(this.#a) * 0.5, Math.sin(this.#a) * 0.5)) this.#a += 1.3
      this.occupy('hurt', { x: -6, y: -14, width: 12, height: 14 })
      if (!this.fights) continue
      this.occupy('blade', { x: 4, y: -10, width: 10, height: 4 })
      this.cut += this.touching(Fighter, 'blade', 'hurt').length
    }
  }
}

/** Changes 1,000 tiles every update, all over the world, 20,000 when it is created. */
class Digger extends Actor {
  #n = 0
  create() {
    this.dig(20000)
    this.start(this.work())
  }
  *work(): Script {
    for (;;) {
      yield wait()
      this.dig(1000)
    }
  }
  dig(count: number) {
    for (let i = 0; i < count; i++, this.#n++) {
      setTile(((this.#n * 131) % (15 * 80)) * T + 8, ((this.#n * 71) % (10 * 64)) * T + 8, { tileset: 'ground', col: this.#n % 8, row: 1 })
    }
  }
}

class Hero extends Actor {}
class Seeker extends Actor {
  create() {
    this.start(this.seek())
  }
  *seek(): Script {
    for (;;) {
      yield wait()
      find(Hero)
    }
  }
}

describe('#4 drawing 15,000 actors over 150 maps, the camera on one', () => {
  measure('one frame', () => drawWorld(0.5), {
    prepare() {
      world(150)
      for (let i = 0; i < 15000; i++) spawn(Thing, { x: (i * 37) % (15 * 80 * T), y: ((i * 91) % (10 * 64 * T)) + 8 })
      camera.x = 200
      camera.y = 200
    },
    budget: FRAME_BUDGET,
  })
})

describe('#5 find() in every update, 20,000 actors', () => {
  measure(
    'one update',
    updateGame,
    {
      prepare() {
        world(1)
        for (let i = 0; i < 20000; i++) spawn(Seeker, { x: i % 1000, y: 100 })
        spawn(Hero, { x: 0, y: 0 })
      },
      runs: 3,
    },
  )
})

describe('#10 collisions, 5,000 walkers on one map', () => {
  measure(
    'one update',
    updateGame,
    {
      prepare() {
        world(1)
        for (let i = 0; i < 5000; i++) spawn(Walker, { x: 32 + (i % 70) * 17, y: 40 + Math.floor(i / 70) * 13 })
      },
    },
  )
})

describe('#20 areas: 5,000 walkers occupying a hurt area each update, 500 checking a blade', () => {
  measure(
    'one update',
    updateGame,
    {
      prepare() {
        world(1)
        for (let i = 0; i < 5000; i++) {
          const f = spawn(Fighter, { x: 32 + (i % 70) * 17, y: 40 + Math.floor(i / 70) * 13 })
          f.fights = i % 10 === 0
        }
      },
    },
  )
})

describe('#16 5,000 scripts waiting on the next update', () => {
  measure(
    'one update',
    updateGame,
    {
      prepare() {
        world(1)
        const host = spawn(Hero)
        for (let i = 0; i < 5000; i++) {
          host.start(
            (function* (): Script {
              for (;;) yield wait()
            })(),
          )
        }
      },
    },
  )
})

describe('#9 10,000 wall checks among 1,000 maps', () => {
  const out = new Rects()
  measure('10,000 checks', () => {
    for (let i = 0; i < 10000; i++) {
      const x = (i * 131) % (15 * 80 * T)
      const y = (i * 71) % (67 * 64 * T)
      out.clear()
      solidsIn(x, y, x + 8, y + 4, out)
      mapAt(x, y)
    }
  }, { prepare: () => world(1000) })
})

describe('#21 tiles changed: 1,000 each update over 150 maps, 20,000 already, the camera among them', () => {
  measure('one update', updateGame, {
    prepare() {
      world(150)
      spawn(Digger, { x: 8, y: 8 })
      camera.x = 200
      camera.y = 200
    },
    budget: 16.7,
  })
})
