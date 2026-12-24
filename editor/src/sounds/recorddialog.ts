// The popup a sample is recorded in, with the microphone: it records as soon as it hears, until
// Done. What is silent before and after is cut (music/instruments.ts).

import { h, toast } from '../dialog'
import { Microphone } from '../music/microphone'
import type { Recorded } from '../music/instruments'

/** Seconds Safari's microphone takes to reach its level once open (see singdialog.ts): what is
 *  made then would be faint. Other browsers' is there at once. */
const WARM_UP = navigator.vendor.startsWith('Apple') ? 3.5 : 0.2

/** A sound recorded, or null. */
export async function recordSample(ctx: AudioContext): Promise<Recorded | null> {
  const label = h('p', { className: 'sing-label' }, 'Opening the microphone…')
  const meter = h('span')
  const done = h('button', { type: 'button', className: 'primary', disabled: true }, 'Done')
  const cancel = h('button', { type: 'button' }, 'Cancel')
  const dialog = h('dialog', { className: 'sing-dialog' },
    h('h2', {}, 'Record a sample'),
    label,
    h('div', { className: 'sing-level' }, meter),
    h('div', { className: 'dialog-actions' }, done, cancel))
  document.body.append(dialog)
  dialog.showModal()

  const chunks: Float32Array[] = []
  let begins = Infinity, frame = 0, level = 0
  let finish: (kept: boolean) => void = () => {}
  const finished = new Promise<boolean>((resolve) => (finish = resolve))
  cancel.onclick = () => finish(false)
  done.onclick = () => finish(true)
  dialog.addEventListener('cancel', (e) => (e.preventDefault(), finish(false)))
  let mic: Microphone | null = null
  try {
    const opening = Microphone.open(ctx, (data, time) => {
      level = Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length)
      if (time >= begins) chunks.push(data)
    })
    const first = await Promise.race([opening, finished])
    if (typeof first === 'boolean') {
      // Cancelled while the browser asked: the microphone, if it comes, is closed at once.
      opening.then((m) => m.close(), () => {})
      return null
    }
    mic = first
    begins = ctx.currentTime + WARM_UP
    const show = () => {
      const on = ctx.currentTime >= begins
      label.textContent = on ? 'Recording' : 'Get ready'
      if (on && done.disabled) {
        done.disabled = false
        done.focus()
      }
      meter.style.width = `${Math.max(0, Math.min(1, (20 * Math.log10(level + 1e-9) + 60) / 50)) * 100}%`
      frame = requestAnimationFrame(show)
    }
    show()
    if (!(await finished) || !chunks.length) return null
    const data = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
    let at = 0
    for (const c of chunks) {
      data.set(c, at)
      at += c.length
    }
    return { data, rate: ctx.sampleRate, name: 'recording' }
  } catch (err) {
    toast(`Could not record: ${(err as Error).message}.`)
    return null
  } finally {
    cancelAnimationFrame(frame)
    mic?.close()
    dialog.close()
    dialog.remove()
  }
}
