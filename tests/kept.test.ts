// What the browser remembers of the editor from one visit to the next (editor/src/kept.ts).
import { afterEach, expect, it, vi } from 'vitest'
import { keep, keepJson, readKept, readKeptJson, readKeptList } from '../editor/src/kept'

afterEach(() => vi.unstubAllGlobals())

it('is given back on the next visit, and forgotten when asked', () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  })
  expect([readKept('mode'), readKeptJson('sizes'), readKeptList('closed')]).toEqual([null, null, []])
  keep('mode', 'dark')
  keepJson('sizes', { left: 200 })
  keepJson('closed', ['farm', 3, 'cave'])
  expect([readKept('mode'), readKeptJson('sizes'), readKeptList('closed')]).toEqual(['dark', { left: 200 }, ['farm', 'cave']])
  // Written by an older editor, or by hand.
  keep('sizes', '{')
  expect([readKeptJson('sizes'), readKeptList('sizes'), readKeptList('mode')]).toEqual([null, [], []])
  keep('mode', null)
  expect([readKept('mode'), kept.has('mode')]).toEqual([null, false])
})

it('is nothing where the browser refuses, and nothing fails', () => {
  const refuse = () => {
    throw new DOMException('blocked', 'SecurityError')
  }
  vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse })
  expect(() => [keep('mode', 'dark'), keep('mode', null), keepJson('sizes', {})]).not.toThrow()
  expect([readKept('mode'), readKeptJson('sizes'), readKeptList('closed')]).toEqual([null, null, []])
})
