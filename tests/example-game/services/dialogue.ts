import { Service, game, press, screen, sprite, wait, type Script, type ScriptHandle } from 'lucarne'

export default class Dialogue extends Service {
  text = ''
  shown = 0

  say(...lines: string[]): ScriptHandle { return this.start(this.show(lines)) }

  *show(lines: string[]): Script {
    game.frozen = true                             // the world waits for the whole conversation
    try {
      for (const line of lines) {
        this.text = line
        for (this.shown = 0; this.shown < line.length; this.shown += 0.5) yield wait()
        yield press('action')
      }
    } finally {
      this.text = ''
      game.frozen = false
    }
  }

  render() {
    if (!this.text) return
    screen.panel(sprite('panel'), 4, 120, 312, 52)
    screen.text(this.text.slice(0, this.shown), 12, 128, '#f4f4f4', { width: 296 })
  }
}
