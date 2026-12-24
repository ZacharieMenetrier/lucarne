// Opening a game file on the Code page from anywhere: an error's place, an actor's Script
// on the World page, ⌘P. The Code page sets it (with the server only: without it there are no source files).

/** Opens a file of the game on the Code page, at a line and column (from 1) when given. */
export let openCode: ((path: string, line?: number, col?: number) => void) | null = null

/** Opens an actor's file, whatever folder of actors/ it is in. */
export let openActor: ((name: string) => void) | null = null

/** The folder inside actors/ of each actor in one, by its name: the Code page knows the game's
 * files (without it, no actor is known to be in one). */
export let actorFolders: ReadonlyMap<string, string> = new Map()

const followers = new Set<() => void>()

/** Calls `fn` whenever an actor is in another folder. */
export function onActorFolders(fn: () => void) {
  followers.add(fn)
}

export function setActorFolders(folders: ReadonlyMap<string, string>) {
  if (folders.size === actorFolders.size && [...folders].every(([name, folder]) => actorFolders.get(name) === folder)) return
  actorFolders = folders
  for (const fn of followers) fn()
}

/** `actor` is left out by the game alone (?play), which has no page that opens one. */
export function setOpenCode(file: NonNullable<typeof openCode>, actor: typeof openActor = null) {
  openCode = file
  openActor = actor
}
