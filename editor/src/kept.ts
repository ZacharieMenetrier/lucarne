// What this browser remembers from one visit to the next (localStorage): a mode, the folders
// closed, the last song open. Never anything of the game's, which is files. Remembering may be
// refused (a private window, storage blocked): then nothing is remembered, and nothing fails.

/** What is remembered as `key`, null for nothing. */
export function readKept(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Remembers `value` as `key`; null forgets it. */
export function keep(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {}
}

/** What `keepJson` remembered as `key`; null for nothing, or what cannot be read. */
export function readKeptJson(key: string): unknown {
  try {
    return JSON.parse(readKept(key) ?? 'null')
  } catch {
    return null
  }
}

export function keepJson(key: string, value: unknown) {
  keep(key, JSON.stringify(value))
}

/** The texts of a list remembered as `key`; none when there is no such list. */
export function readKeptList(key: string): string[] {
  const kept = readKeptJson(key)
  return Array.isArray(kept) ? kept.filter((v) => typeof v === 'string') : []
}
