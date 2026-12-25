import { Service, input, screen, wait, type Script, type TextName } from 'lucarne'

export default class Menus extends Service {
  options: TextName[] = []
  pick = 0;                                       // the ; keeps `0 * choose()` from being read

  *choose(options: TextName[]): Script<number> {
    this.options = options
    this.pick = 0
    try {
      for (;;) {
        if (input.pressed('up')) this.pick = (this.pick + options.length - 1) % options.length
        if (input.pressed('down')) this.pick = (this.pick + 1) % options.length
        if (input.pressed('south')) return this.pick
        yield wait()
      }
    } finally {
      this.options = []
    }
  }

  render() {
    this.options.forEach((o, i) => screen.text(`${i === this.pick ? '>' : ' '} ${screen.viewer.text(o)}`, 120, 80 + i * 12, '#f4f4f4'))
  }
}
