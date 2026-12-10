import { describe, expect, it } from 'vitest'

import type { AccountingProfileRecord, AdminSiteRecord, LegalEntityRecord } from '@/api/site-admin'
import { buildSetupStatus } from './settings-setup-status'

const entity = (id: string, ready: boolean, active = true) =>
  ({ id, is_active: active, seller_readiness: { is_ready: ready, missing_fields: ready ? [] : ['vat_id'] } }) as LegalEntityRecord
const site = (id: string, members: number, active = true) =>
  ({ id, is_active: active, _count: { memberships: members, bays: 0, storageLocations: 0 } }) as AdminSiteRecord
const profile = (enabled: boolean, missing: string[] = []) =>
  ({ is_enabled: enabled, export_missing_fields: missing }) as AccountingProfileRecord

describe('buildSetupStatus (AUT-1660)', () => {
  it('flags incomplete entities, inactive profiles and sites without members with direct links', () => {
    const status = buildSetupStatus({
      entities: [entity('a', true), entity('b', false)],
      sites: [site('s1', 2), site('s2', 0)],
      profiles: [profile(true), profile(false)],
    })
    expect(status.steps).toEqual([
      { id: 'legalEntity', done: false },
      { id: 'site', done: true },
      { id: 'team', done: false },
      { id: 'accounting', done: false },
    ])
    expect(status.hints['legal-entities']).toMatchObject({ count: 1, href: '/settings/legal-entities?entity=b' })
    expect(status.hints.sites).toMatchObject({ count: 1 })
    expect(status.hints.finance).toMatchObject({ count: 1, href: '/settings/finance?subtab=accounting-export' })
  })

  it('shows no hints and all steps done when everything is complete', () => {
    const status = buildSetupStatus({
      entities: [entity('a', true), entity('x', false, false)],
      sites: [site('s1', 1)],
      profiles: [profile(true)],
    })
    expect(status.steps.every((step) => step.done)).toBe(true)
    expect(status.hints).toEqual({})
  })

  it('empty state: no entities or sites leaves steps open without hints', () => {
    const status = buildSetupStatus({ entities: [], sites: [], profiles: [] })
    expect(status.steps).toEqual([
      { id: 'legalEntity', done: false },
      { id: 'site', done: false },
      { id: 'team', done: false },
    ])
    expect(status.hints).toEqual({})
  })

  it('skips sources that are not loaded or not permitted', () => {
    expect(buildSetupStatus({ entities: undefined, sites: undefined, profiles: [] })).toEqual({ steps: [], hints: {} })
    const pending = buildSetupStatus({ entities: [entity('a', true)], sites: undefined, profiles: [undefined] })
    expect(pending.steps).toEqual([{ id: 'legalEntity', done: true }])
  })
})
