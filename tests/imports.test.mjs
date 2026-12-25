// The files of runtime/ import each other one way: never in a circle. In a circle, a file may start
// before what it needs, and the engine crashes as it loads, or not, by which file is asked for
// first; vitest loads files its own way, and shows nothing of it.
import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

const runtime = path.join(import.meta.dirname, '../runtime')
/** What a file imports or exports from another: its names, then the file. A type alone is no import. */
const IMPORT = /^(?:import|export) (?!type )([^;'"]*?) from '(\.[^']+)'/gm
const onlyTypes = (names) => /^\{[^}]*\}$/.test(names) && names.slice(1, -1).split(',').every((n) => !n.trim() || n.trim().startsWith('type '))

function importsOf(file) {
  const text = fs.readFileSync(file, 'utf8')
  return [...text.matchAll(IMPORT)]
    .filter(([, names]) => !onlyTypes(names))
    .map(([, , from]) => `${path.join(path.dirname(file), from)}.ts`)
    .filter((f) => fs.existsSync(f))
}

it('the files of the runtime import each other in no circle', () => {
  const circles = []
  const done = new Set()
  const visit = (file, way) => {
    if (way.includes(file)) return void circles.push([...way.slice(way.indexOf(file)), file].map((f) => path.relative(runtime, f)).join(' → '))
    if (done.has(file)) return
    for (const next of importsOf(file)) visit(next, [...way, file])
    done.add(file)
  }
  for (const f of fs.readdirSync(runtime, { recursive: true })) if (f.endsWith('.ts') && !f.endsWith('.d.ts')) visit(path.join(runtime, f), [])
  expect(circles).toEqual([])
})
