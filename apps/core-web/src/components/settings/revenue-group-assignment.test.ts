import { describe, expect, it } from 'vitest'

import type { AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'
import type { RevenueGroup } from '@/api/types'
import { accountingProfilePath, buildProfileAccountUpdates, buildRevenueGroupAssignments } from './revenue-group-assignment'

const group = (id: number) => ({ id, name: `G${id}` }) as unknown as RevenueGroup
const entity = (id: string) => ({ id, name: `E-${id}`, is_active: true }) as unknown as LegalEntityRecord
const profile = (unmapped: string[]) =>
  ({ mapping_rules: [], mapping_readiness: { is_ready: false, missing_fields: [], unmapped_categories: unmapped } }) as unknown as AccountingProfileRecord

describe('buildRevenueGroupAssignments', () => {
  it('lists the entities whose profile lacks the group', () => {
    const result = buildRevenueGroupAssignments(
      [group(11), group(12)],
      [entity('a'), entity('b')],
      [profile(['revenue_group:11']), profile([])],
    )
    expect(result?.get(11)?.missing.map((e) => e.id)).toEqual(['a'])
    expect(result?.get(12)?.missing).toEqual([])
  })

  it('returns null without entities or while a profile is still loading', () => {
    expect(buildRevenueGroupAssignments([group(1)], [], [])).toBeNull()
    expect(buildRevenueGroupAssignments([group(1)], [entity('a')], [undefined])).toBeNull()
  })

  it('builds the profile link of an entity', () => {
    expect(accountingProfilePath('x y')).toBe('/settings/finance?subtab=accounting-export&legalEntityId=x%20y')
  })
})

describe('revenue group account vs. accounting profile (AUT-3466)', () => {
  const tyres = { id: 11, name: 'Reifen 20 %', tax_rate: 20, account_number: '4006' } as unknown as RevenueGroup
  const rule = (revenueAccount: string, taxRate = '20.00', key = 'revenue_group:11') => ({
    sourceCategoryKey: key,
    sourceCategoryLabel: 'Reifen',
    taxMode: 'STANDARD' as const,
    taxRate,
    revenueAccount,
    taxTreatment: 'automatic' as const,
  })
  const booking = (...rules: ReturnType<typeof rule>[]) =>
    ({ version: 3, mapping_rules: rules, mapping_readiness: { unmapped_categories: [] } }) as unknown as AccountingProfileRecord

  it('lists per entity the profile account that differs from the group', () => {
    const result = buildRevenueGroupAssignments([tyres], [entity('a'), entity('b')], [booking(rule('4005')), booking(rule('4006'))])
    expect(result?.get(11)?.deviating.map((d) => [d.entity.id, d.account])).toEqual([['a', '4005']])
  })

  it('moves only the rule of the group at its own rate and keeps the profile version', () => {
    const others = [rule('4008', '10.00'), rule('4000', '20.00', 'labor')]
    const updates = buildProfileAccountUpdates(tyres, ' 4007 ', [entity('a')], [booking(rule('4005'), ...others)])
    expect(updates).toHaveLength(1)
    expect(updates[0]).toMatchObject({ currentAccount: '4005', expectedVersion: 3 })
    expect(updates[0].mappingRules).toEqual([rule('4007'), ...others])
  })

  it('has nothing to save without a rule for the group or with the same account', () => {
    expect(buildProfileAccountUpdates(tyres, '4006', [entity('a'), entity('b'), entity('c')], [booking(rule('4006')), booking(), undefined])).toEqual([])
  })
})
