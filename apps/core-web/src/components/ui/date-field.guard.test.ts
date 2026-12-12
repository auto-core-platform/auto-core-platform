import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')
const ALLOWED = join('components', 'ui', 'date-field.tsx')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx$/.test(name) && !/\.(test|spec)\.tsx$/.test(name) ? [path] : []
  })
}

describe('DateField guard', () => {
  it('uses no native type="date" input outside date-field.tsx', () => {
    const offenders = sourceFiles(SRC)
      .filter((path) => relative(SRC, path) !== ALLOWED)
      .filter((path) => /\btype=(?:["']date["']|\{["']date["']\})/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path))
    expect(offenders).toEqual([])
  })
})
