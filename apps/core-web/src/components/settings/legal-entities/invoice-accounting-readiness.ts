import type { AccountingProfileRecord } from '@/api/site-admin'

/** Uses the API's issuance rule: every tax rate of the country needs an account (and a debtor account). */
export function lacksInvoiceAccounting(profile: AccountingProfileRecord): boolean {
  return profile.issuance_unmapped_tax_rates.length > 0
}
