import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useDownPayments, type DownPaymentSource } from '@/api/down-payments'
import type { DocumentTotalLine, DocumentTotalsBarProps } from '@/components/document/DocumentTotalsBar'
import { formatCurrency } from '@/lib/utils'
import { salesOrderAmountDue, type Outstanding } from './sales-order-main-action'

/**
 * Down payments and what is left, for the footer of a sales or work order. While that is all or nothing of the gross
 * amount, no second sum: `state` says it beside the gross amount.
 */
export function useAmountDue({
  source,
  gross,
  outstanding,
}: {
  source: DownPaymentSource
  /** Null while it is not known. */
  gross: number | null
  outstanding: Outstanding
}): { due?: DocumentTotalsBarProps['due']; state?: 'OPEN' | 'PAID' } {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const { data: payments = [] } = useDownPayments(source, can(access, 'invoice.read'))
  if (gross === null) return {}
  const { paid, requested, due } = salesOrderAmountDue(gross, payments, outstanding)
  if (due === null || (paid === 0 && requested === 0 && outstanding === 'none')) return {}
  if (paid === 0 && requested === 0 && (due === 0 || due === gross)) return { state: due === 0 ? 'PAID' : 'OPEN' }
  const lines: DocumentTotalLine[] = []
  if (paid > 0) lines.push({ id: 'paid', label: t('orders.totals.downPayment'), text: `−${formatCurrency(paid)}`, testId: 'order-total-down-payment' })
  if (requested > 0) {
    lines.push({ id: 'requested', label: t('orders.totals.downPaymentOpen'), text: formatCurrency(requested), testId: 'order-total-down-payment-open' })
  }
  const total: DocumentTotalLine = {
    id: 'due',
    label: t(due < 0 ? 'orders.totals.credit' : 'orders.totals.due'),
    text: formatCurrency(Math.abs(due)),
    testId: 'order-total-due',
  }
  return { due: { lines, total } }
}
