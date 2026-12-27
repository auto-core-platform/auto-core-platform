import { useTranslation } from 'react-i18next'

import type { Customer, Invoice } from '@/api/types'
import { useTaxFreeTotals } from '@/components/tax-case/tax-free-totals'
import { customerFixPath } from '@/lib/invoice-customer-fix'
import { EditCustomerLink } from './EditCustomerLink'

interface RecipientUidHintProps {
  invoice: Invoice
  customer: Customer | null
  totals: { subtotal: number; taxTotal: number; total: number }
}

/** Says before issuing that this company needs a UID at this total; the server enforces it. */
export function RecipientUidHint({ invoice, customer, totals }: RecipientUidHintProps) {
  const { t } = useTranslation('sales')
  const { gross } = useTaxFreeTotals(invoice, { tax: totals.taxTotal, gross: totals.total }, totals.subtotal)
  const threshold = invoice.recipient_uid_threshold_gross
  if (!threshold || customer?.type !== 'COMPANY' || customer.vat_id?.trim()) return null
  if (Math.round(gross * 100) <= Math.round(Number(threshold) * 100)) return null
  const path = customerFixPath(customer.id, invoice.id)
  return (
    <div role="status" data-testid="invoice-draft-uid-hint" className="mb-8 rounded-md border border-destructive/50 p-3 text-sm">
      <p>{t('invoices.draft.recipientUidHint')}</p>
      {path && <EditCustomerLink to={path} />}
    </div>
  )
}
