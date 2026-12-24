// How the Objects panel of the World page sorts what is placed on the maps (editor/src/world/objects.ts).

import { describe, expect, it } from 'vitest'
import { foldersOfActors, sectionsOf } from '../editor/src/world/objects'

describe('the sections of the Objects panel', () => {
  const sorted = (at: Record<string, string>) => sectionsOf(Object.keys(at), (name) => at[name]).map((s) => [s.folder, ...s.names])

  it('puts what is in no folder first, then the folders by name', () => {
    expect(sorted({ well: 'farm', hero: '', bench: 'city', barn: 'farm', chest: '' })).toEqual([
      ['', 'chest', 'hero'],
      ['city', 'bench'],
      ['farm', 'barn', 'well'],
    ])
  })

  it('keeps the first section with nothing in it: its title is over all the folders', () => {
    expect(sorted({ barn: 'farm' })).toEqual([[''], ['farm', 'barn']])
    expect(sorted({})).toEqual([['']])
  })

  it('puts a folder right after the one it is in', () => {
    expect(sorted({ a: 'enemies-old', b: 'enemies/flying', c: 'enemies', d: 'people' }).map(([folder]) => folder)).toEqual(['', 'enemies', 'enemies/flying', 'enemies-old', 'people'])
  })
})

it('reads the folder of each actor from its file', () => {
  const folders = foldersOfActors(['actors/hero.ts', 'actors/enemies/slime.ts', 'actors/enemies/flying/bat.ts', 'services/ui/menu.ts', 'code/ai/walk.ts', 'actors/enemies/notes.txt'])
  expect([...folders]).toEqual([['slime', 'enemies'], ['bat', 'enemies/flying']])
})
