import { useTranslation } from 'react-i18next'
import type { PurchaseOrder } from '@/api/types'
import type { LegacyColumn as Column } from '@tanstack/react-table/legacy'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatIsoDateOnly } from '@/lib/format'
import { deliveryDayOf, isPurchaseOrderOverdue } from './purchase-order-delivery'

/** Delivery day of a list row with the overdue marker. */
export function PurchaseOrderDeliveryCell({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation('finance')
  const day = deliveryDayOf(po)
  if (!day) return <span className="text-muted-foreground">{t('purchaseOrders.delivery.none')}</span>
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span>{formatIsoDateOnly(day)}</span>
      {isPurchaseOrderOverdue(po) ? <StatusBadge status="OVERDUE" /> : null}
    </span>
  )
}

export function PurchaseOrderDeliveryHeader({ column }: { column: Column<PurchaseOrder, unknown> }) {
  const { t } = useTranslation('finance')
  return <DataTableColumnHeader column={column} title={t('columns.deliveryDate')} />
}
