import { describe, expect, it } from 'vitest'
import { LAZY_NAMESPACES } from '@/lib/i18n/constants'
import { GLOBAL_SEARCH_LAZY_NAMESPACES } from './global-search-namespaces'

const NAMESPACE_SOURCES = import.meta.glob<string>(
  ['./use-palette-context-translations.ts', './use-global-search-palette-context.ts'],
  { query: '?raw', import: 'default', eager: true },
)

describe('GLOBAL_SEARCH_LAZY_NAMESPACES', () => {
  it('waits for every lazy namespace the palette translates with (AUT-2610)', () => {
    const used = new Set<string>()
    for (const source of Object.values(NAMESPACE_SOURCES)) {
      for (const match of source.matchAll(/useTranslation\('(\w+)'\)/g)) used.add(match[1])
    }
    const lazyUsed = [...used].filter((ns) => (LAZY_NAMESPACES as readonly string[]).includes(ns))

    expect(lazyUsed).toEqual(expect.arrayContaining(['inventory', 'finance', 'hr', 'reports', 'vehicleStock']))
    expect([...GLOBAL_SEARCH_LAZY_NAMESPACES].sort()).toEqual(expect.arrayContaining(lazyUsed.sort()))
  })
})
