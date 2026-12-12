import { describe, expect, it } from 'vitest'

import type { AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'
import type { RevenueGroup } from '@/api/types'
import { accountingProfilePath, buildRevenueGroupAssignments } from './revenue-group-assignment'

const group = (id: number) => ({ id, name: `G${id}` }) as unknown as RevenueGroup
const entity = (id: string) => ({ id, name: `E-${id}`, is_active: true }) as unknown as LegalEntityRecord
const profile = (unmapped: string[]) =>
  ({ mapping_readiness: { is_ready: false, missing_fields: [], unmapped_categories: unmapped } }) as unknown as AccountingProfileRecord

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
