import type { AccountingProfileRecord } from '@/api/site-admin'

/** Profile gaps that stop an invoice from being issued; export-only gaps (advisor number, ...) do not. */
const ISSUE_FIELDS = ['default_debtor_account', 'mapping_rules']

export function lacksInvoiceAccounting(profile: AccountingProfileRecord): boolean {
  return profile.mapping_readiness.missing_fields.some((field) => ISSUE_FIELDS.includes(field))
}
