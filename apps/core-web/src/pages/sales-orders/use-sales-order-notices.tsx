import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { SalesOrder } from '@/api/types'
import { useLegacyOpenItemOverdueFlag } from '@/api/useLegacyOpenItems'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { OverdueInvoicesHint } from '@/components/customers/OverdueInvoicesHint'
import type { DocumentNotice } from '@/components/document/DocumentNotices'
import { Button } from '@/components/ui/button'
import { PartSupplyLoadError } from '@/features/part-supply/PartSupplyLoadError'
import { usePartSupplyState } from '@/features/part-supply/part-supply-context'
import { payerMissingFields } from '@/features/workshop/order-payer'
import { formatDate } from '@/lib/format'
import { formatQuantityLocalized } from '@/lib/format/display'
import { canSeeLegacyOverdueFlag } from '@/lib/legacy-open-items-access'
import { isOrderNumberMissing } from './customer-order-number'
import { SalesOrderBillToWarnings } from './SalesOrderBillTo'
import { SalesOrderBlockNotice } from './SalesOrderBlockNotice'
import { salesHoldText } from './sales-order-hold-text'
import type { SalesOrderSupply } from './useSalesOrderSupply'

/** Why and when a cancelled order ended. */
function CancelledNotice({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  // A delivered order cannot be cancelled by hand, so everything came back.
  const reason = order.delivery ? t('orders.detail.cancel.fullyReturned') : order.cancel_reason
  return (
    <p className="whitespace-pre-wrap break-words" data-testid="sales-order-cancelled-card">
      <span className="font-medium">{t('orders.detail.cancel.cardTitle')}</span>
      {': '}
      {[reason, order.cancelled_at ? formatDate(order.cancelled_at) : null].filter(Boolean).join(' · ')}
    </p>
  )
}

function MissingPart({ item, stock }: SalesOrderSupply['missing'][number]) {
  const { t, i18n } = useTranslation('sales')
  const format = (value: number) => formatQuantityLocalized(value, i18n.language)
  const line = t('orders.detail.shortage.line', {
    part: [item.catalog_item?.sku, item.description].filter(Boolean).join(' · '),
    required: format(stock.required),
    available: format(stock.available),
  })
  return (
    <p className="break-words" data-testid="sales-order-shortage">
      <span className="font-medium text-destructive">{t('orders.detail.shortage.title')}</span>
      {' · '}
      {[line, salesHoldText(stock.heldBy, t, i18n.language)].filter(Boolean).join(', ')}
    </p>
  )
}

/** Stock or supplier orders could not be loaded: says so instead of calling parts missing. */
function SupplyUnknown({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation(['sales', 'common'])
  return (
    <div role="status" className="flex flex-wrap items-center gap-2" data-testid="sales-order-supply-unknown">
      <span>{t('sales:orders.detail.next.reason.supplyUnknown')}</span>
      <Button type="button" variant="outline" size="sm" className="max-md:min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
        {t('common:actions.retry')}
      </Button>
    </div>
  )
}

/** What stands against the order, the most serious first; one line, the rest behind "+n" (AUT-4741). */
export function useSalesOrderNotices(order: SalesOrder, { missing, retry }: Pick<SalesOrderSupply, 'missing' | 'retry'>): DocumentNotice[] {
  const { t } = useTranslation('sales')
  const { customer, bill_to_customer: billTo } = order
  const access = useAccess()
  const overdue = useLegacyOpenItemOverdueFlag(customer.id, canSeeLegacyOverdueFlag(access))
  const supplyFailed = usePartSupplyState()?.isError
  const payerWarned = isCustomerBlocked(billTo?.block_level) || payerMissingFields(billTo).length > 0

  const candidates: Array<DocumentNotice & { applies: boolean }> = [
    { id: 'cancelled', applies: order.status === 'CANCELLED', content: <CancelledNotice order={order} /> },
    {
      id: 'customer-block',
      applies: isCustomerBlocked(customer.block_level),
      content: <SalesOrderBlockNotice blockLevel={customer.block_level} blockReason={customer.block_reason} />,
    },
    { id: 'payer', applies: payerWarned, content: <SalesOrderBillToWarnings billTo={billTo} /> },
    { id: 'order-number', applies: isOrderNumberMissing(order), content: <p>{t('orders.customerNumber.missing')}</p> },
    ...missing.map((part) => ({ id: `missing-${part.item.id}`, applies: true, content: <MissingPart {...part} /> })),
    { id: 'supply-unknown', applies: retry !== null, tone: 'info' as const, content: retry ? <SupplyUnknown onRetry={retry} /> : null },
    { id: 'supply-error', applies: Boolean(supplyFailed), content: <PartSupplyLoadError /> },
    { id: 'overdue', applies: Boolean(overdue.data?.has_overdue), content: <OverdueInvoicesHint customerId={customer.id} /> },
  ]
  return candidates.filter(({ applies }) => applies)
}
