import { describe, expect, it } from 'vitest'

import type { ScannerIntegration } from '@/api/scanner-integrations'

import { groupKey, scannerSetup } from './scanner-setup'

const base = {
  status: 'ACTIVE',
  enabledModules: [],
  installations: [],
  userLinks: [],
  lastUsedAt: null,
} as unknown as ScannerIntegration

describe('scannerSetup', () => {
  it('starts with only the credentials done and warns about missing modules', () => {
    const setup = scannerSetup(base)
    expect(setup.steps.filter((step) => step.done).map((step) => step.id)).toEqual(['credentials'])
    expect(setup.noModules).toBe(true)
    expect(setup.ready).toBe(false)
    expect(setup.totalModules).toBe(6)
  })

  it('is ready once modules, installation, user and a first request exist', () => {
    const setup = scannerSetup({
      ...base,
      enabledModules: ['INVENTORY', 'ARTICLE_STORING'],
      installations: [{}],
      userLinks: [{}],
      lastUsedAt: '2026-12-01T08:00:00.000Z',
    } as unknown as ScannerIntegration)
    expect(setup.enabledModules).toBe(2)
    expect(setup.noModules).toBe(false)
    expect(setup.ready).toBe(true)
  })

  it('does not warn for a revoked integration', () => {
    expect(scannerSetup({ ...base, status: 'REVOKED' } as ScannerIntegration).noModules).toBe(false)
  })
})

describe('groupKey', () => {
  it('splits a 64 character key into eight blocks of eight', () => {
    expect(groupKey('a'.repeat(64)).split(' ')).toEqual(Array(8).fill('aaaaaaaa'))
  })
  it('keeps a short remainder as the last block', () => {
    expect(groupKey('abcdefghij')).toBe('abcdefgh ij')
  })
})
