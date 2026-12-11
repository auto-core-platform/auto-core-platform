import type { AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'
import type { RevenueGroup } from '@/api/types'

export type RevenueGroupAssignment = {
  /** Active legal entities whose accounting profile has no account for the group. */
  missing: readonly LegalEntityRecord[]
}

export function revenueGroupCategoryKey(groupId: RevenueGroup['id']): string {
  return `revenue_group:${groupId}`
}

/** Path of the accounting profile of one legal entity (settings > finance > accounting export). */
export function accountingProfilePath(legalEntityId: string): string {
  return `/settings/finance?subtab=accounting-export&legalEntityId=${encodeURIComponent(legalEntityId)}`
}

/**
 * Per group: which active legal entities still lack an account mapping.
 * Returns null until every profile is loaded, so the UI never claims "assigned" on partial data.
 */
export function buildRevenueGroupAssignments(
  groups: readonly RevenueGroup[],
  entities: readonly LegalEntityRecord[],
  profiles: readonly (AccountingProfileRecord | undefined)[],
): Map<RevenueGroup['id'], RevenueGroupAssignment> | null {
  if (entities.length === 0 || profiles.length !== entities.length || profiles.some((p) => !p)) return null
  const result = new Map<RevenueGroup['id'], RevenueGroupAssignment>()
  for (const group of groups) {
    const key = revenueGroupCategoryKey(group.id)
    const missing = entities.filter((_, index) =>
      profiles[index]?.mapping_readiness.unmapped_categories.includes(key),
    )
    result.set(group.id, { missing })
  }
  return result
}
