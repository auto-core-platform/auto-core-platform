import type { SetTaxCase, TaxCase, TaxCaseView } from '@/api/tax-case'
import { EU_COUNTRIES } from '@/features/purchase-bills/bill-utils'

export const needsVies = (taxCase: TaxCase) => taxCase === 'IC_SUPPLY' || taxCase === 'REVERSE_CHARGE'
export const needsProof = (taxCase: TaxCase) =>
  taxCase === 'IC_SUPPLY' || taxCase === 'EXPORT' || taxCase === 'THIRD_COUNTRY_SERVICE'

export const isTaxFreeCase = (taxCase: TaxCase | undefined) => Boolean(taxCase) && taxCase !== 'DOMESTIC'

/** The whole selection is saved, so one changed field keeps the others. */
export function toSetTaxCase(view: TaxCaseView, patch: Partial<SetTaxCase>): SetTaxCase {
  return {
    taxCase: view.taxCase,
    viesResult: view.viesResult,
    viesCheckedOn: view.viesCheckedOn,
    viesMissingConfirmed: view.viesMissingConfirmed,
    proofPresent: view.proofPresent,
    ...patch,
  }
}

/**
 * Only a business or a party in a third country can get another case than domestic, so a private
 * customer at home is not asked. A stored case stays visible, so it can be set back.
 */
export function mayNeedTaxCase(
  party: { type?: string | null; address_country?: string | null } | null | undefined,
  stored?: string | null,
): boolean {
  if (stored && stored !== 'DOMESTIC') return true
  const country = party?.address_country?.trim().toUpperCase() ?? ''
  return party?.type === 'COMPANY' || (country.length === 2 && !EU_COUNTRIES.has(country))
}
