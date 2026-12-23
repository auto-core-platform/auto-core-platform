import type { AccountingMappingRule, AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'
import type { RevenueGroup } from '@/api/types'

export type RevenueGroupAssignment = {
  /** Active legal entities whose accounting profile has no account for the group. */
  missing: readonly LegalEntityRecord[]
  /** Active legal entities whose profile books the group on another account than the group shows. */
  deviating: readonly { entity: LegalEntityRecord; account: string }[]
}

export function revenueGroupCategoryKey(groupId: RevenueGroup['id']): string {
  return `revenue_group:${groupId}`
}

/** The profile rule that books lines of the group at the group's own tax rate. */
function isGroupRule(group: RevenueGroup, rule: AccountingMappingRule): boolean {
  return (
    rule.sourceCategoryKey === revenueGroupCategoryKey(group.id) &&
    rule.taxMode === 'STANDARD' &&
    Number(rule.taxRate) === Number(group.tax_rate)
  )
}

/** Account the profile books for the group, when it is not `account`; otherwise null. */
function deviatingAccount(group: RevenueGroup, profile: AccountingProfileRecord, account: string): string | null {
  const rule = profile.mapping_rules.find((candidate) => isGroupRule(group, candidate))
  return rule && rule.revenueAccount.trim() !== account.trim() ? rule.revenueAccount : null
}

export type ProfileAccountUpdate = {
  entity: LegalEntityRecord
  currentAccount: string
  expectedVersion: number
  mappingRules: AccountingMappingRule[]
}

/** Profile saves that move the group to `account`; profiles without a rule for the group are left alone. */
export function buildProfileAccountUpdates(
  group: RevenueGroup,
  account: string,
  entities: readonly LegalEntityRecord[],
  profiles: readonly (AccountingProfileRecord | undefined)[],
): ProfileAccountUpdate[] {
  return entities.flatMap((entity, index) => {
    const profile = profiles[index]
    const currentAccount = profile ? deviatingAccount(group, profile, account) : null
    if (!profile || currentAccount === null) return []
    const mappingRules = profile.mapping_rules.map((rule) =>
      isGroupRule(group, rule) ? { ...rule, revenueAccount: account.trim() } : rule,
    )
    return [{ entity, currentAccount, expectedVersion: profile.version, mappingRules }]
  })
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
    const deviating = entities.flatMap((entity, index) => {
      const profile = profiles[index]
      const account = profile ? deviatingAccount(group, profile, group.account_number) : null
      return account === null ? [] : [{ entity, account }]
    })
    result.set(group.id, { missing, deviating })
  }
  return result
}
