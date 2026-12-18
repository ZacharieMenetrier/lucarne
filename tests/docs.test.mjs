// The docs stay true to the repo: every link of the guide (docs/), the decisions, the README,
// the AGENTS.md files and the skills leads somewhere, and every engine path they or the code's
// comments name exists. A doc that points to nothing is worse than none: an AI follows it.

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '..')

/** Every file under `dir` whose name passes `keep`, relative to the repo. */
function files(dir, keep) {
  const out = []
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'example-game' || e.name === 'instruments') continue
      const p = path.posix.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (keep(e.name)) out.push(p)
    }
  }
  walk(dir)
  return out
}

const docs = [
  'README.md', 'AGENTS.md',
  ...files('docs', (n) => n.endsWith('.md')),
  ...files('decisions', (n) => n.endsWith('.md')),
  ...['runtime', 'editor', 'server', 'tests'].map((d) => `${d}/AGENTS.md`),
  ...files('.agents/skills', (n) => n === 'SKILL.md'),
  ...files('.claude/skills', (n) => n === 'SKILL.md'),
]
const sources = ['runtime', 'editor/src', 'server', 'bin', 'scripts', 'tests'].flatMap((d) => files(d, (n) => /\.(ts|mts|mjs)$/.test(n) && !n.endsWith('lucarne.d.ts')))

/** GitHub's anchor for a heading. */
const slug = (heading) => heading.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-')
const anchors = (file) => fs.readFileSync(file, 'utf8').split('\n').filter((l) => /^#{1,6} /.test(l)).map((l) => slug(l.replace(/^#+ /, '')))

/** Text outside fenced code blocks. */
const prose = (text) => text.split(/```[\s\S]*?```/).join('\n')

/** The engine's own paths a text names: `runtime/…`, `server/…` and the like, in backticks or plain. */
const ENGINE_PATH = /(?<![\w./-])(?:runtime|editor|server|bin|scripts|tests|docs|decisions)\/[\w./*-]*[\w*/]/g

describe('the docs', () => {
  it('cover the files they should', () => {
    for (const f of docs) expect(fs.existsSync(path.join(root, f)), f).toBe(true)
  })

  it('link only to files and headings that exist', () => {
    const broken = []
    for (const f of docs) {
      const text = prose(fs.readFileSync(path.join(root, f), 'utf8'))
      for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(https?|mailto):/.test(target)) continue
        const [file, anchor] = target.split('#')
        const dest = file ? path.join(root, path.dirname(f), file) : path.join(root, f)
        if (!fs.existsSync(dest)) broken.push(`${f}: ${target}`)
        else if (anchor && dest.endsWith('.md') && !anchors(dest).includes(anchor)) broken.push(`${f}: ${target} (no such heading)`)
      }
    }
    expect(broken).toEqual([])
  })

  it('name only engine paths that exist, and so do the comments of the code', () => {
    const missing = []
    for (const f of [...docs, ...sources]) {
      const text = f.endsWith('.md') ? prose(fs.readFileSync(path.join(root, f), 'utf8')) : fs.readFileSync(path.join(root, f), 'utf8')
      for (const [p] of text.matchAll(ENGINE_PATH)) {
        if (p.includes('<')) continue
        const clean = p.replace(/[.,:]+$/, '')
        // A glob names its folder.
        const real = clean.includes('*') ? clean.slice(0, clean.indexOf('*')) : clean
        if (!fs.existsSync(path.join(root, real))) missing.push(`${f}: ${clean}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('send the code to the guide, not to the README', () => {
    const stale = sources.filter((f) => new RegExp('in the ' + 'READ' + 'ME').test(fs.readFileSync(path.join(root, f), 'utf8')))
    expect(stale).toEqual([])
  })
})
