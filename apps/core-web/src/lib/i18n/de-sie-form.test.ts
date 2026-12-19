import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DE_DIR = join(__dirname, '../../../../../locales/de')
const DU_FORM = /\b(du|dich|dir|dein|deine|deinem|deinen|deiner|deines|euch|eure|euer)\b/i

function collectStrings(value: unknown, path: string, out: Array<[string, string]>) {
  if (typeof value === 'string') out.push([path, value])
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) collectStrings(child, `${path}.${key}`, out)
  }
}

describe('German UI copy addresses users with "Sie"', () => {
  it('finds no Du form in locales/de', () => {
    const offenders: string[] = []
    for (const file of readdirSync(DE_DIR).filter((name) => name.endsWith('.json'))) {
      const strings: Array<[string, string]> = []
      collectStrings(JSON.parse(readFileSync(join(DE_DIR, file), 'utf8')), file, strings)
      for (const [path, text] of strings) if (DU_FORM.test(text)) offenders.push(`${path}: ${text}`)
    }
    expect(offenders).toEqual([])
  })

  it('detects Du forms', () => {
    for (const sample of ['pflegst du das', 'für dich', 'Dein Konto', 'Du arbeitest']) {
      expect(DU_FORM.test(sample)).toBe(true)
    }
    expect(DU_FORM.test('Sie arbeiten, Ihr Konto, durch')).toBe(false)
  })
})
