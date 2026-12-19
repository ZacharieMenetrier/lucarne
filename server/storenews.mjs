// What is new in Lucarne, the Community page's News: the engine's GitHub releases, each with the
// titles of the commits it brought (a release's own notes are only a link to them). Read from
// GitHub by the store's Worker (GET /news, kept an hour, storeworker.mjs) and by `lucarne dev
// --local-store` (store.mjs), never by the editor: one reader for every editor keeps under
// GitHub's limits, and a release is news without anyone writing it (decisions/store.md).
// No Node and no DOM here.

/** Where the editor reads the news, at the store's address. */
export const NEWS_PATH = '/news'
/** The engine's repo, whose releases are the news. */
export const ENGINE_REPO = 'ZacharieMenetrier/lucarne'
/** The newest releases shown. */
export const NEWS_RELEASES = 5
/** How long the news are kept before GitHub is asked again, in seconds. */
export const NEWS_SECONDS = 3600

/** Commits that say nothing of what changed: a merge, the release's own (`Release 0.1.7`). */
const NOT_NEWS = /^(Merge (pull request|branch|remote)|Release v?\d+\.\d+\.\d+)\b/

/**
 * The newest releases, newest first: `{ news: [{ name, title, date, url, changes }] }`, `date` in
 * seconds, `changes` the commits' titles since the release before, oldest first. `token` is
 * optional: GitHub answers 60 requests an hour without one, from one address.
 */
export async function readReleases(fetchFn, token) {
  const get = async (path) => {
    const res = await fetchFn(`https://api.github.com${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'lucarne-store',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
    })
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`)
    return res.json()
  }
  // One more than shown: the release before the last shown is where its changes start.
  const releases = (await get(`/repos/${ENGINE_REPO}/releases?per_page=${NEWS_RELEASES + 1}`)).filter((r) => !r.draft && !r.prerelease)
  const news = []
  for (const [i, release] of releases.slice(0, NEWS_RELEASES).entries()) {
    const before = releases[i + 1]?.tag_name
    const commits = before ? (await get(`/repos/${ENGINE_REPO}/compare/${before}...${release.tag_name}`)).commits : []
    news.push({
      name: release.tag_name,
      title: release.name || release.tag_name,
      date: Math.floor(Date.parse(release.published_at) / 1000),
      url: release.html_url,
      changes: commits.map((c) => c.commit.message.split('\n')[0].trim()).filter((line) => line && !NOT_NEWS.test(line)),
    })
  }
  return { news }
}
