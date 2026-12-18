import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { PurchaseOrderItem, PurchaseOrderJobReservation } from '@/api/types'
import { formatDate } from '@/lib/format'

type ReceiveTargetKind = { kind: 'tote'; code: string } | { kind: 'stock' } | { kind: 'no-tote' }

/**
 * Where received goods of an item go: the job tote of its reservation, else the warehouse.
 * A live reservation whose job has no tote cannot be received (the API answers 422).
 */
export function receiveTargetOf(item: PurchaseOrderItem): ReceiveTargetKind {
  const job = item.job_reservation
  if (!job || job.status === 'CANCELLED') return { kind: 'stock' }
  return job.toteCode ? { kind: 'tote', code: job.toteCode } : { kind: 'no-tote' }
}

/** "für WO-2026-0003 · W-7741UA · Termin 09.12." with a link to the workshop order. */
export function JobReservationLink({ job }: { job: PurchaseOrderJobReservation }) {
  const { t } = useTranslation('finance')
  return (
    <div className="text-xs text-muted-foreground" data-testid="job-reservation">
      {t('purchaseOrders.detail.forOrder')}{' '}
      <Link to={`/workshop/orders/${job.workshopOrderId}`} className="font-medium text-foreground hover:underline">
        {job.workshopOrderNumber}
      </Link>
      {' · '}
      {job.plate ?? t('shortages.noPlate')}
      {job.scheduledStartAt ? ` · ${t('shortages.appointment', { date: formatDate(job.scheduledStartAt) })}` : ''}
    </div>
  )
}

export function ReceiveTarget({
  item,
  warehouseName,
  needsWarehouse,
}: {
  item: PurchaseOrderItem
  /** Chosen target warehouse; null while none is chosen. */
  warehouseName: string | null
  needsWarehouse: boolean
}) {
  const { t } = useTranslation('finance')
  const target = receiveTargetOf(item)
  const tote = target.kind === 'tote' ? t('purchaseOrders.detail.receiveDialog.toTote', { code: target.code }) : null
  const stock =
    target.kind !== 'stock'
      ? null
      : warehouseName
        ? t('purchaseOrders.detail.receiveDialog.toWarehouse', { warehouse: warehouseName })
        : needsWarehouse
          ? t('purchaseOrders.detail.receiveDialog.chooseWarehouse')
          : null
  const text = tote ?? stock ?? (target.kind === 'no-tote' ? t('purchaseOrders.detail.receiveDialog.noTote') : null)
  if (!text) return null
  return (
    <div
      className={target.kind === 'no-tote' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
      data-testid="receive-target"
    >
      {text}
    </div>
  )
}
