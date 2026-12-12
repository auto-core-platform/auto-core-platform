import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')
// `type="date"`, `type={'date'}` and a dynamic `inputType = cond ? 'date' : 'number'` that is passed to an input.
const NATIVE_DATE_TYPE = /\b\w*[Tt]ype\w*\s*(?:===?|=|:)[^\n]*["']date["']/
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
      .filter((path) => NATIVE_DATE_TYPE.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path))
    expect(offenders).toEqual([])
  })

  it('detects the literal and the dynamic forms of a native date type', () => {
    expect(NATIVE_DATE_TYPE.test('<Input type="date" />')).toBe(true)
    expect(NATIVE_DATE_TYPE.test("<Input type={'date'} />")).toBe(true)
    expect(NATIVE_DATE_TYPE.test("const inputType = definition.type === 'DATE' ? 'date' : 'number'")).toBe(true)
    expect(NATIVE_DATE_TYPE.test("aria-current={isToday ? 'date' : undefined}")).toBe(false)
  })
})
