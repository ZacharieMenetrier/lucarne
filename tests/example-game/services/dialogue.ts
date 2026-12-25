import { Service, game, players, press, screen, sprite, wait, type Script, type ScriptHandle, type TextName } from 'lucarne'

export default class Dialogue extends Service {
  says: TextName | null = null
  box = 0                                          // a box for each line of the text
  shown = 0

  say(text: TextName): ScriptHandle { return this.start(this.show(text)) }

  *show(text: TextName): Script {
    const boxes = players[0].text(text).split('\n')
    game.frozen = true                             // the world waits for the whole conversation
    try {
      this.says = text
      for (this.box = 0; this.box < boxes.length; this.box++) {
        for (this.shown = 0; this.shown < boxes[this.box].length; this.shown += 0.5) yield wait()
        yield press('south')
      }
    } finally {
      this.says = null
      game.frozen = false
    }
  }

  render() {
    if (!this.says) return
    const words = screen.viewer.text(this.says).split('\n')[this.box] ?? ''
    screen.panel(sprite('panel'), 4, 120, 312, 52)
    screen.text(words.slice(0, this.shown), 12, 128, '#f4f4f4', { width: 296 })
  }
}
