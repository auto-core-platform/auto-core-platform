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

export function ReceiveTarget({ item }: { item: PurchaseOrderItem }) {
  const { t } = useTranslation('finance')
  const target = receiveTargetOf(item)
  // Stock is the default target: naming it on every row is noise; only the exceptions are shown.
  if (target.kind === 'stock') return null
  return (
    <div
      className={target.kind === 'no-tote' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
      data-testid="receive-target"
    >
      {target.kind === 'tote' && t('purchaseOrders.detail.receiveDialog.toTote', { code: target.code })}
      {target.kind === 'no-tote' && t('purchaseOrders.detail.receiveDialog.noTote')}
    </div>
  )
}
