import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { resolveNoSiteEntry } from './no-site-entry-model'

const setup = (hasSite: boolean, hasLegalEntity: boolean) => ({ hasSite, hasLegalEntity, contacts: [] })

describe('resolveNoSiteEntry (AUT-3224)', () => {
  it.each(['OWNER', 'ADMIN'] as const)('gives %s a target for every state', (role) => {
    const access = accessForRole(role)
    expect(resolveNoSiteEntry(setup(false, false), access)).toEqual({ step: 'company', to: '/settings/legal-entities' })
    expect(resolveNoSiteEntry(setup(false, true), access)).toEqual({ step: 'site', to: '/settings/sites' })
    expect(resolveNoSiteEntry(setup(true, true), access)).toEqual({ step: 'assign', to: '/settings/sites' })
  })

  it.each(['SALES', 'TECH', 'ACCOUNTING', 'DEMO'] as const)('gives %s no target', (role) => {
    const access = accessForRole(role)
    for (const state of [setup(false, false), setup(false, true), setup(true, true)]) {
      expect(resolveNoSiteEntry(state, access).to).toBeNull()
    }
  })
})
