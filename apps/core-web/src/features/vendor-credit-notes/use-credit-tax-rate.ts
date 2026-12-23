import type { VendorCreditTaxCode } from '@/api/vendor-credit-notes'
import { usePurchaseTaxPolicy } from '@/features/purchase-bills/hooks/usePurchaseTaxPolicy'

/** What the user picked; `rate` stays null until a rate is chosen. */
export type CreditTax = { taxCode: VendorCreditTaxCode; rate: number | null }

/** The rate that is shown and sent: the country default until one is picked, 0 for non-domestic codes. */
export function useCreditTaxRate({ taxCode, rate }: CreditTax) {
    const policy = usePurchaseTaxPolicy()
    const domestic = taxCode === 'DOMESTIC'
    const taxRate = domestic ? (rate ?? policy.defaultRate) : 0
    return { taxCode, taxRate, domestic, allowedRates: policy.allowedRates }
}
