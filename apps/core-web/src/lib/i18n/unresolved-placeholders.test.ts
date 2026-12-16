import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { i18n } from '@/lib/i18n'

const LOCALES_DIR = join(__dirname, '../../../../../locales')
const SRC_DIR = join(__dirname, '../..')

function flatten(value: unknown, prefix: string, out: Map<string, string>) {
  if (typeof value === 'string') out.set(prefix, value)
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out)
  }
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'generated' ? [] : sourceFiles(path)
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [path] : []
  })
}

describe('unresolved i18n placeholders (AUT-2520)', () => {
  it('renders a parametrised text with its value and no leftover "{{"', () => {
    for (const lng of ['de', 'en']) {
      const text = i18n.t('workshop:bookingRequests.openOrder', { number: 'WO-2026-0081', lng })
      expect(text).toContain('WO-2026-0081')
      expect(text).not.toContain('{{')
    }
  })

  it('never calls t() without parameters for a key whose text needs one (DE and EN)', () => {
    for (const lng of ['de', 'en']) {
      const placeholderKeys = new Set<string>()
      const dir = join(LOCALES_DIR, lng)
      for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
        const flat = new Map<string, string>()
        flatten(JSON.parse(readFileSync(join(dir, file), 'utf8')), '', flat)
        for (const [key, text] of flat) if (text.includes('{{')) placeholderKeys.add(key)
      }
      const offenders: string[] = []
      for (const file of sourceFiles(SRC_DIR)) {
        const source = readFileSync(file, 'utf8')
        for (const match of source.matchAll(/\bt\(\s*'(?:[a-zA-Z]+:)?([A-Za-z0-9_.]+)'\s*\)/g)) {
          const key = match[1] as string
          if (placeholderKeys.has(key)) offenders.push(`${file.replace(SRC_DIR, 'src')}: t('${key}')`)
        }
      }
      expect(offenders).toEqual([])
    }
  })
})
