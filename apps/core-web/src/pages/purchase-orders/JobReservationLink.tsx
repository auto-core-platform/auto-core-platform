import { Link } from 'react-router-dom'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { PurchaseOrderItem, PurchaseOrderJobReservation } from '@/api/types'
import { formatDate } from '@/lib/format'
import { useCounterTexts } from '@/features/counter-parts/use-counter-texts'
import { openRemainder } from './ReceiveQuantityInput'

type ReceiveTargetKind = { kind: 'tote'; code: string } | { kind: 'stock' } | { kind: 'no-tote' }

/**
 * Where received goods of an item go: the job tote of its reservation, else the warehouse.
 * A live reservation whose job has no tote gets the next free tote at receipt, else the stock stays reserved (AUT-2759).
 */
export function receiveTargetOf(item: PurchaseOrderItem): ReceiveTargetKind {
  const job = item.job_reservation
  if (!job || job.status === 'CANCELLED') return { kind: 'stock' }
  return job.toteCode ? { kind: 'tote', code: job.toteCode } : { kind: 'no-tote' }
}

/** "für WO-2026-0003 · W-7741UA · Termin 09.12." with a link to the workshop order. */
function JobReservationLink({ job }: { job: PurchaseOrderJobReservation }) {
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

/** "für SO-2026-0003 · Muster": the customer the line was ordered for (AUT-4512). */
function SalesLink({ link }: { link: NonNullable<PurchaseOrderItem['sales_link']> }) {
  const { t } = useCounterTexts()
  return (
    <div className='text-xs text-muted-foreground' data-testid='sales-link'>
      <Link to={`/sales-orders/${link.salesOrderId}`} className='font-medium text-foreground hover:underline'>
        {t('counterParts.forCustomer', { number: link.salesOrderNumber, customer: link.customerName })}
      </Link>
      {link.decision ? ` · ${t(`counterParts.decision.${link.decision}`)}` : link.lineCancelled ? ` · ${t('counterParts.lineCancelled')}` : ''}
    </div>
  )
}

/**
 * The job of a line. A released reservation (cancelled) no longer names the job: its open quantity goes to stock.
 */
export function LineJobTarget({ item }: { item: PurchaseOrderItem }) {
  const { t } = useTranslation('finance')
  const job = item.job_reservation
  if (item.sales_link) return <SalesLink link={item.sales_link} />
  if (!job) return null
  if (job.status !== 'CANCELLED') return <JobReservationLink job={job} />
  if (openRemainder(item) <= 0) return null
  return (
    <div className='text-xs text-muted-foreground' data-testid='job-released'>
      {t('purchaseOrders.detail.releasedFromOrder')}
    </div>
  )
}

/** Where plain stock goes: the bin, else only the warehouse, else the call to choose one. */
function stockTargetText(
  t: TFunction<'finance'>,
  { warehouseName, needsWarehouse, binCode }: { warehouseName: string | null; needsWarehouse: boolean; binCode?: string },
) {
  if (!warehouseName) return needsWarehouse ? t('purchaseOrders.detail.receiveDialog.chooseWarehouse') : null
  if (!binCode) return t('purchaseOrders.detail.receiveDialog.toWarehouse', { warehouse: warehouseName })
  return t('purchaseOrders.detail.receiveDialog.toBin', { code: binCode, warehouse: warehouseName })
}

export function ReceiveTarget({
  item,
  surplusOnly = false,
  warehouseName,
  needsWarehouse,
  binCode,
}: {
  item: PurchaseOrderItem
  /** Only a surplus can arrive on the line: it is free stock, whatever job the line was bought for. */
  surplusOnly?: boolean
  /** Chosen target warehouse; null while none is chosen. */
  warehouseName: string | null
  needsWarehouse: boolean
  /** Target bin of plain stock; absent while the warehouse or the bins are unknown. */
  binCode?: string
}) {
  const { t } = useTranslation('finance')
  const target: ReceiveTargetKind = surplusOnly ? { kind: 'stock' } : receiveTargetOf(item)
  const tote = target.kind === 'tote' ? t('purchaseOrders.detail.receiveDialog.toTote', { code: target.code }) : null
  const stock = target.kind === 'stock' ? stockTargetText(t, { warehouseName, needsWarehouse, binCode }) : null
  const text = tote ?? stock ?? (target.kind === 'no-tote' ? t('purchaseOrders.detail.receiveDialog.noTote') : null)
  if (!text) return null
  return (
    <div
      className='text-xs text-muted-foreground'
      data-testid="receive-target"
    >
      {text}
    </div>
  )
}
