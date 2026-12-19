/** A release of Lucarne, as the Community page's News shows it. */
export interface NewsPost {
  /** Its tag (v0.1.7). */
  name: string
  title: string
  /** When it was published, in seconds. */
  date: number
  /** Its page on GitHub. */
  url: string
  /** The titles of the commits it brought, oldest first. */
  changes: string[]
}

export const NEWS_PATH: '/news'
export const ENGINE_REPO: string
export const NEWS_RELEASES: number
export const NEWS_SECONDS: number
export function readReleases(fetchFn: typeof fetch, token?: string): Promise<{ news: NewsPost[] }>
