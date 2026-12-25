// Files written whole. replaceFile: a rename over a file that Windows refuses for a moment is tried again.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { replaceFile } from '../server/files.mjs'

const platform = process.platform
const onPlatform = (name) => Object.defineProperty(process, 'platform', { value: name })
const refused = (code) => Object.assign(new Error(code), { code })

async function files() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lucarne-replace-'))
  const tmp = path.join(dir, '.a.tmp')
  const file = path.join(dir, 'a.txt')
  await fs.writeFile(file, 'old')
  await fs.writeFile(tmp, 'new')
  return { tmp, file }
}

afterEach(() => {
  vi.restoreAllMocks()
  onPlatform(platform)
})

describe('replaceFile', () => {
  it('replaces the file', async () => {
    const { tmp, file } = await files()
    await replaceFile(tmp, file)
    expect(await fs.readFile(file, 'utf8')).toBe('new')
    await expect(fs.access(tmp)).rejects.toThrow()
  })

  it('on Windows, tries again while another program holds the file', async () => {
    onPlatform('win32')
    const { tmp, file } = await files()
    const rename = fs.rename
    const spy = vi.spyOn(fs, 'rename')
    spy.mockRejectedValueOnce(refused('EPERM')).mockRejectedValueOnce(refused('EBUSY'))
    spy.mockImplementation(rename)
    await replaceFile(tmp, file)
    expect(spy).toHaveBeenCalledTimes(3)
    expect(await fs.readFile(file, 'utf8')).toBe('new')
  })

  it('gives up on any other error, and elsewhere than Windows', async () => {
    onPlatform('win32')
    const spy = vi.spyOn(fs, 'rename').mockRejectedValue(refused('ENOENT'))
    await expect(replaceFile('a', 'b')).rejects.toThrow('ENOENT')
    expect(spy).toHaveBeenCalledTimes(1)
    onPlatform('linux')
    spy.mockClear().mockRejectedValue(refused('EPERM'))
    await expect(replaceFile('a', 'b')).rejects.toThrow('EPERM')
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
