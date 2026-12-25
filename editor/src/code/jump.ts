// ⌘-click in the code: jumps to where a name is declared, underlined while ⌘ is held over it.

import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { LSPPlugin, jumpToDefinition } from '@codemirror/lsp-client'

/** ⌘-click on a name jumps to where it is declared, as F12 does (in place of CodeMirror's extra cursor). */
export const clickToDefinition = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY })
    if (pos === null) return false
    e.preventDefault()
    view.dispatch({ selection: { anchor: pos } })
    jumpToDefinition(view)
    return true
  },
})

/**
 * With ⌘ held, the name under the pointer is underlined, with a pointer cursor, when the
 * language server knows where it is declared: what a ⌘-click would jump to.
 */
const setJumpable = StateEffect.define<{ from: number; to: number } | null>()
const JUMPABLE = Decoration.mark({ class: 'cm-jumpable' })

const jumpableMark = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    for (const e of tr.effects) if (e.is(setJumpable)) return e.value ? Decoration.set([JUMPABLE.range(e.value.from, e.value.to)]) : Decoration.none
    return tr.docChanged ? Decoration.none : marks
  },
  provide: (f) => EditorView.decorations.from(f),
})

export const jumpable: Extension = [
  jumpableMark,
  ViewPlugin.fromClass(class {
    /** The name asked about last (its start), so moving over it asks once. */
    private asked = -1
    private readonly onKey = (e: KeyboardEvent) => {
      if (e.key === 'Meta' || e.key === 'Control') this.check(this.last, e.type === 'keydown')
    }
    /** The last pointer move over the code: ⌘ pressed without moving still asks about it. */
    last: MouseEvent | null = null

    constructor(private readonly view: EditorView) {
      window.addEventListener('keydown', this.onKey)
      window.addEventListener('keyup', this.onKey)
    }

    update(u: ViewUpdate) {
      if (u.docChanged) this.asked = -1
    }

    /** Called on every pointer move over the code, and when ⌘ goes down or up. */
    check(e: MouseEvent | null, held: boolean) {
      const word = e && held ? this.wordAt(e) : null
      if (!word) {
        this.asked = -1
        if (this.view.state.field(jumpableMark).size) this.view.dispatch({ effects: setJumpable.of(null) })
        return
      }
      if (word.from === this.asked) return
      this.asked = word.from
      this.view.dispatch({ effects: setJumpable.of(null) })
      const plugin = LSPPlugin.get(this.view)
      if (!plugin) return
      plugin.client.sync()
      plugin.client
        .request<unknown, unknown>('textDocument/definition', { textDocument: { uri: plugin.uri }, position: plugin.toPosition(word.from) })
        .then((found) => {
          const known = Array.isArray(found) ? found.length > 0 : !!found
          // Still the name under the pointer, ⌘ still held.
          if (known && this.asked === word.from) this.view.dispatch({ effects: setJumpable.of(word) })
        })
        .catch(() => {})
    }

    /** The name under the pointer (a variable, a property, a type: never a keyword), or null. */
    private wordAt(e: MouseEvent) {
      const pos = this.view.posAtCoords({ x: e.clientX, y: e.clientY })
      if (pos === null) return null
      const node = syntaxTree(this.view.state).resolveInner(pos, 1)
      if (!/(Name|Definition)$/.test(node.name)) return null
      return { from: node.from, to: node.to }
    }

    move(e: MouseEvent) {
      this.last = e
      this.check(e, e.metaKey || e.ctrlKey)
    }

    destroy() {
      window.removeEventListener('keydown', this.onKey)
      window.removeEventListener('keyup', this.onKey)
    }
  }, {
    eventHandlers: {
      mousemove(e) {
        this.move(e)
      },
      mouseleave() {
        this.last = null
        this.check(null, false)
      },
    },
  }),
]
