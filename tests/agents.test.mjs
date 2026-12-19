// Portable instructions and skills are the source for the agent-specific entry points.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const areas = ['runtime', 'editor', 'server', 'tests']

describe('agent discovery', () => {
  it('routes to the area instructions and keeps each Claude import to one line', () => {
    const instructions = read('AGENTS.md')
    expect(Buffer.byteLength(instructions)).toBeLessThan(10_000)
    for (const dir of ['.', ...areas]) {
      const agents = read(path.posix.join(dir, 'AGENTS.md'))
      expect(read(path.posix.join(dir, 'CLAUDE.md'))).toBe('@AGENTS.md\n')
      expect(agents.replace(/```[\s\S]*?```/g, '')).not.toMatch(/^\s*@[a-zA-Z0-9._/-]+/m)
      if (dir !== '.') expect(instructions).toContain(`](${dir}/AGENTS.md)`)
    }
  })

  it('gives each portable skill a Claude wrapper with matching discovery metadata', () => {
    const canonical = '.agents/skills'
    const wrappers = '.claude/skills'
    const names = fs.readdirSync(path.join(root, canonical)).sort()
    expect(names).toContain('online-test')
    expect(fs.readdirSync(path.join(root, wrappers)).sort()).toEqual(names)
    for (const name of names) {
      expect(name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      expect(name.length).toBeLessThanOrEqual(64)
      const source = `${canonical}/${name}/SKILL.md`
      const wrapper = `${wrappers}/${name}/SKILL.md`
      for (const file of [source, wrapper]) {
        expect(fs.lstatSync(path.join(root, path.dirname(file))).isDirectory()).toBe(true)
        expect(fs.lstatSync(path.join(root, file)).isFile()).toBe(true)
      }
      const header = read(source).match(/^---\nname: ([^\n]+)\ndescription: ([^\n]+)\n---\n/)
      expect(header?.[1]).toBe(name)
      expect(header?.[2].trim().length).toBeGreaterThan(0)
      expect(header?.[2].length).toBeLessThanOrEqual(1024)
      const link = path.posix.relative(path.posix.dirname(wrapper), source)
      expect(read(wrapper)).toBe(`${header[0]}\nRead and follow the [${name} skill](${link}).\n`)
    }
  })

  it('starts the same fixed-port previews through npm and the desktop launch entries', () => {
    const { scripts } = JSON.parse(read('package.json'))
    const { configurations } = JSON.parse(read('.claude/launch.json'))
    for (const [name, port] of [['test-editor', 5174], ['web-build', 5175], ['site', 5176]]) {
      expect(scripts[`preview:${name}`]).toBe(`node scripts/preview.mjs ${name}`)
      expect(configurations.find((entry) => entry.name === name)).toMatchObject({
        runtimeExecutable: 'npm', runtimeArgs: ['run', `preview:${name}`], port, autoPort: false,
      })
    }
    expect(configurations.find((entry) => entry.name === 'lutin')).toEqual({ name: 'lutin', url: 'http://localhost:5173', port: 5173 })
  })
})
