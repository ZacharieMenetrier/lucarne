// A desktop window whose title bar is merged into the page: the app (Electron, app/main.mjs)
// and the editor installed from Chrome (display_override in manifest.webmanifest). Its window
// buttons are drawn over the top bar, so `titlebar` on <html> makes room for them and lets the
// bar drag the window (style.css). Chrome's `display-mode: window-controls-overlay` would say
// it, but Electron never matches it; the overlay's own `visible` says it in both, and Chrome
// lets the person turn the overlay off and on (geometrychange).

/** The part of the Window Controls Overlay API used here (not in TypeScript's DOM types yet). */
interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean
}

export function followTitlebar() {
  const overlay = (navigator as { windowControlsOverlay?: WindowControlsOverlay }).windowControlsOverlay
  if (!overlay) return
  const update = () => document.documentElement.classList.toggle('titlebar', overlay.visible)
  update()
  overlay.addEventListener('geometrychange', update)
}
