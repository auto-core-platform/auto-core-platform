import type { Invoice } from '@/api/types'
import { useTaxCase } from '@/api/tax-case'
import { isTaxFreeCase, mayNeedTaxCase } from './tax-case-state'

/** A tax-free draft keeps its domestic line rates until issued; the shown totals already drop the VAT. */
export function useTaxFreeTotals<T extends { tax: number; gross: number }>(
  invoice: Invoice | null | undefined,
  totals: T,
  net: number,
): T {
  const draft = invoice?.status === 'DRAFT' && mayNeedTaxCase(invoice.customer, invoice.tax_case)
  const { data } = useTaxCase({ kind: 'invoice', id: invoice?.id ?? '' }, invoice?.updatedAt, draft)
  return draft && isTaxFreeCase(data?.taxCase) ? { ...totals, tax: 0, gross: net } : totals
}
