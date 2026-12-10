// Opening a game file on the Code page from anywhere: an error's place, an actor's Code button
// on the World page, ⌘P. The Code page sets it (with the server only: without it there are no source files).

/** Opens a file of the game on the Code page, at a line and column (from 1) when given. */
export let openCode: ((path: string, line?: number, col?: number) => void) | null = null

export function setOpenCode(fn: (path: string, line?: number, col?: number) => void) {
  openCode = fn
}
