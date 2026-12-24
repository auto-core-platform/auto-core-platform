import type { VendorCreditTaxCode } from '@/api/vendor-credit-notes'
import { usePurchaseTaxPolicy } from '@/features/purchase-bills/hooks/usePurchaseTaxPolicy'

/** What the user picked; `rate` stays null until a rate is chosen. */
export type CreditTax = { taxCode: VendorCreditTaxCode; rate: number | null; exportRate?: 19 | 7 }

/** The rate that is shown and sent: the country default until one is picked, 0 for non-domestic codes. */
export function useCreditTaxRate({ taxCode, rate, exportRate }: CreditTax) {
    const policy = usePurchaseTaxPolicy()
    const domestic = taxCode === 'DOMESTIC'
    const taxRate = domestic ? (rate ?? policy.defaultRate) : 0
    // As on bills: only where 19 % is a rate (DE), IG and reverse-charge notes name the rate for the export.
    const needsExportRate = policy.allowedRates.includes(19) && (taxCode === 'INTRA_COMMUNITY' || taxCode === 'REVERSE_CHARGE')
    const exportTaxRate = needsExportRate ? (exportRate ?? 19) : undefined
    return { taxCode, taxRate, exportTaxRate, domestic, allowedRates: policy.allowedRates }
}
