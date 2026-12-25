// @vitest-environment node
import { globSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import config from '../vitest.config.ts'
import { FORKS_FILES } from './vitest-forks-files.ts'

const webRoot = path.resolve(import.meta.dirname, '..')

type Project = { test: { name: string; pool?: string; include: string[]; exclude: string[] } }
const projects = config.test?.projects as Project[]
const filesOf = (name: string) => {
  const { include, exclude } = projects.find((project) => project.test.name === name)!.test
  return globSync(include, { cwd: webRoot, exclude })
}

// Read without the patterns of the config, so that a wrong pattern shows up as a missing file.
const srcTestFiles = readdirSync(path.join(webRoot, 'src'), { recursive: true, encoding: 'utf8' })
  .map((file) => path.posix.join('src', file))
  .filter((file) => /\.(?:test|spec)\.tsx?$/.test(file))

describe('vitest projects', () => {
  it('lists only test files that exist, each once', () => {
    expect(FORKS_FILES.filter((file) => !srcTestFiles.includes(file))).toEqual([])
    expect(new Set(FORKS_FILES).size).toBe(FORKS_FILES.length)
    expect(filesOf('web-forks').sort()).toEqual([...FORKS_FILES].sort())
  })

  it('runs every test file of src in exactly one of the projects web and web-forks', () => {
    expect(srcTestFiles.length).toBeGreaterThan(1500)
    expect([...filesOf('web'), ...filesOf('web-forks')].sort()).toEqual(srcTestFiles.sort())
  })

  it('sets the memory limit of the vm workers at the top level, the only place where Vitest reads it', () => {
    expect(projects.find((project) => project.test.name === 'web')?.test.pool).toBe('vmForks')
    expect(config.test?.vmMemoryLimit).toBe('1800MB')
  })
})
