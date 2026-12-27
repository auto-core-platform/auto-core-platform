import type { AccountingProfileRecord } from '@/api/site-admin'
import type { ProfileFormState } from './accounting-profile-state'
import { lacksInvoiceAccounting } from './invoice-accounting-readiness'

const COPYABLE_FIELDS = ['account_length', 'default_debtor_account', 'mapping_rules']

/** Whether copying from another entity can close a gap of this profile. */
export function canCopyInto(profile: AccountingProfileRecord): boolean {
  return (
    lacksInvoiceAccounting(profile) ||
    profile.mapping_readiness.missing_fields.some((field) => COPYABLE_FIELDS.includes(field))
  )
}

export function hasCopyableMappings(profile: AccountingProfileRecord): boolean {
  return profile.mapping_rules.some((rule) => rule.revenueAccount.trim() !== '')
}

/**
 * Takes mappings, account length and collective account from the source. Advisor and client number
 * belong to the company and stay as they are; rows the source does not map are kept.
 */
export function copyAccountingSettings(
  form: ProfileFormState,
  source: AccountingProfileRecord,
): ProfileFormState {
  const copied = source.mapping_rules.filter((rule) => rule.revenueAccount.trim() !== '')
  const keyOf = (rule: (typeof copied)[number]) => `${rule.sourceCategoryKey}|${rule.taxMode}|${rule.taxRate}`
  const replaced = new Set(copied.map(keyOf))
  return {
    ...form,
    accountLength: source.account_length === null ? form.accountLength : String(source.account_length),
    defaultDebtorAccount: source.default_debtor_account ?? form.defaultDebtorAccount,
    mappingRules: [...form.mappingRules.filter((rule) => !replaced.has(keyOf(rule))), ...copied],
  }
}
