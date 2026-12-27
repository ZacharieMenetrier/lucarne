// The archives the engine writes (server/zip.mjs, server/tar.mjs), read by the programs every
// Mac and Linux has: the engine's own reader would not see a mistake it shares with the writer.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { TAR_END, tarOf } from '../server/tar.mjs'
import { zipOf } from '../server/zip.mjs'
import { newFolder } from './folders.mjs'

const text = Buffer.from('hello, hello, hello, hello, hello\n'.repeat(40))
// Bytes no compression makes smaller: kept as they are.
let n = 1
const noise = Buffer.from(Array.from({ length: 999 }, () => (n = (n * 48271) % 2147483647) & 255))
const FILES = [['index.html', text], ['sprites/farm/cow.png', noise], ['empty.txt', Buffer.alloc(0)], ['maps/town.json', Buffer.from('{}')]]

/** The files under a folder and their bytes, as FILES lists them. */
const read = (dir) => FILES.map(([name]) => [name, fs.readFileSync(path.join(dir, name))])

describe.skipIf(process.platform === 'win32')('an archive the engine writes', () => {
  it('is a zip that unzip checks whole, and unpacks as it was, its programs ready to run', () => {
    const dir = newFolder({ 'game.zip': zipOf([...FILES, ['player', text, true]], { date: new Date(2026, 4, 6, 7, 8, 10) }) })
    const run = (...args) => execFileSync('unzip', args, { cwd: dir, encoding: 'utf8' })
    expect(run('-t', 'game.zip')).toContain('No errors detected')
    run('-q', 'game.zip', '-d', 'out')
    expect(read(path.join(dir, 'out'))).toEqual(FILES)
    const runs = (file) => (fs.statSync(path.join(dir, 'out', file)).mode & 0o111) !== 0
    expect([runs('player'), runs('index.html')]).toEqual([true, false])
    // Its time, as the person who unpacks it sees it.
    expect(fs.statSync(path.join(dir, 'out/index.html')).mtime).toEqual(new Date(2026, 4, 6, 7, 8, 10))
  })

  it('is a tar that tar unpacks as it was, its programs ready to run', () => {
    const packed = Buffer.concat([tarOf([['player', text, true]]), tarOf(FILES), TAR_END])
    const dir = newFolder({ 'game.tar': packed, 'out/.keep': '' })
    execFileSync('tar', ['-xf', '../game.tar'], { cwd: path.join(dir, 'out') })
    expect(read(path.join(dir, 'out'))).toEqual(FILES)
    const runs = (file) => (fs.statSync(path.join(dir, 'out', file)).mode & 0o111) !== 0
    expect([runs('player'), runs('index.html')]).toEqual([true, false])
  })
})

it('a path too long for a tar is refused, never cut', () => {
  expect(() => tarOf([['a'.repeat(100), text]])).not.toThrow()
  expect(() => tarOf([['a'.repeat(101), text]])).toThrow('too long a path for an archive')
})
