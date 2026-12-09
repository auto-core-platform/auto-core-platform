import { useTranslation } from 'react-i18next'

import type { Invoice } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { getInvoiceOverdueDays } from '@/lib/invoice-overdue'

/** "Überfällig · 14 Tage" for an unpaid invoice past its due date; renders nothing otherwise. */
export function InvoiceOverdueBadge({ invoice }: { invoice: Pick<Invoice, 'status' | 'due_date' | 'outstanding_amount'> }) {
  const { t } = useTranslation('sales')
  const days = getInvoiceOverdueDays(invoice)
  if (days === 0) return null
  return <StatusBadge status="OVERDUE" label={t('invoices.overdue.badge', { count: days })} className="whitespace-nowrap" />
}
