import { useQuery } from '@tanstack/react-query'
import { fetchWithAuth } from '@/api/client'
import { purchaseInvoiceKeys } from '@/api/usePurchaseInvoices'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { AT_TAX_POLICY, type PurchaseTaxPolicy } from '../bill-utils'

/** VAT rates of the active site's legal entity country (AUT-2883); the Austrian rates apply until it has loaded. */
export function usePurchaseTaxPolicy(): PurchaseTaxPolicy {
  const { data } = useQuery<PurchaseTaxPolicy>({
    queryKey: purchaseInvoiceKeys.taxPolicy(),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const response = await fetchWithAuth('/api/purchase-invoices/tax-policy')
      if (!response.ok) return throwHttpError(response, i18n.t('common:apiErrors.purchaseInvoices.taxPolicyFailed'))
      return (await response.json()) as PurchaseTaxPolicy
    },
  })
  return data ?? AT_TAX_POLICY
}
