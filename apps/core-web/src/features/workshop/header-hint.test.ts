import { describe, expect, it } from 'vitest'
import type { CatalogSearchSession, CatalogSourceMetadata } from './catalog-source-copy'
import { HEADER_HINT_PRIORITY, deriveHeaderHint } from './header-hint'

const metadata = (concern: 'PARTS' | 'LABOR', fallbackReason: CatalogSourceMetadata['fallbackReason']): CatalogSourceMetadata => ({
  concern,
  sourceUsed: 'AFTERMARKET',
  oemStatus: fallbackReason === 'ERROR' ? 'ERROR' : 'EMPTY',
  fallbackReason,
})

const session = (parts: CatalogSourceMetadata | null, labor: CatalogSourceMetadata | null = null): CatalogSearchSession => ({ parts, labor })

describe('deriveHeaderHint (AUT-2721)', () => {
  it('documents the priority order: blocking catalog problem before online request', () => {
    expect(HEADER_HINT_PRIORITY).toEqual(['CATALOG_BLOCKING', 'ONLINE_REQUEST'])
  })

  it('picks the highest priority when several hints apply', () => {
    expect(deriveHeaderHint({ catalogSearchSession: session(metadata('PARTS', 'ERROR')), hasOnlineRequest: true })).toEqual({
      kind: 'CATALOG_BLOCKING',
    })
  })

  it('treats a failed labor search like a failed parts search', () => {
    expect(deriveHeaderHint({ catalogSearchSession: session(null, metadata('LABOR', 'ERROR')), hasOnlineRequest: false })).toEqual({
      kind: 'CATALOG_BLOCKING',
    })
  })

  it('falls back to the online request when the catalog is fine or only empty', () => {
    expect(deriveHeaderHint({ catalogSearchSession: session(metadata('PARTS', 'EMPTY')), hasOnlineRequest: true })).toEqual({
      kind: 'ONLINE_REQUEST',
    })
    expect(deriveHeaderHint({ catalogSearchSession: null, hasOnlineRequest: true })).toEqual({ kind: 'ONLINE_REQUEST' })
  })

  it('returns null when no hint applies', () => {
    expect(deriveHeaderHint({ catalogSearchSession: session(metadata('PARTS', 'EMPTY')), hasOnlineRequest: false })).toBeNull()
    expect(deriveHeaderHint({ hasOnlineRequest: false })).toBeNull()
  })
})
