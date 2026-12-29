import { Link } from 'react-router-dom'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { PurchaseOrderItem, PurchaseOrderJobReservation } from '@/api/types'
import { formatDate, formatQuantity } from '@/lib/format'
import { useCounterTexts } from '@/features/counter-parts/use-counter-texts'
import { openRemainder } from './ReceiveQuantityInput'

type ReceiveTargetKind = { kind: 'tote'; code: string } | { kind: 'stock' } | { kind: 'no-tote' }

/**
 * Where received goods of an item go: the job tote of its reservation, else the warehouse.
 * A live reservation whose job has no tote gets the next free tote at receipt, else the stock stays reserved (AUT-2759).
 */
export function receiveTargetOf(item: PurchaseOrderItem): ReceiveTargetKind {
  const job = item.job_reservation
  if (!job || job.status === 'CANCELLED' || job.outstandingQuantity <= 0) return { kind: 'stock' }
  return job.toteCode ? { kind: 'tote', code: job.toteCode } : { kind: 'no-tote' }
}

const ORDER_LINK = 'font-medium text-foreground hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'

/** "für WO-2026-0003 · W-7741UA · Termin 09.12." with a link to the workshop order. */
function JobReservationLink({ job }: { job: PurchaseOrderJobReservation }) {
  const { t } = useTranslation('finance')
  return (
    <div className="text-xs text-muted-foreground" data-testid="job-reservation">
      {t('purchaseOrders.detail.forOrder')}{' '}
      <Link to={`/workshop/orders/${job.workshopOrderId}`} className={ORDER_LINK}>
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
      <Link to={`/sales-orders/${link.salesOrderId}`} className={ORDER_LINK}>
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

/** How much of the open delivery the job does not wait for: it goes to stock, not into the job tote (AUT-3293). */
function surplusOf(item: PurchaseOrderItem, entered: number) {
  // An over-delivery is settled by its own choice, so the split covers at most the open remainder.
  const open = openRemainder(item)
  const total = entered > 0 ? Math.min(entered, open) : open
  const forJob = Math.min(total, item.job_reservation?.outstandingQuantity ?? 0)
  // Rounded to the 3 decimals of a quantity, so 0.3 - 0.1 stays 0.2.
  return { forJob, surplus: Math.round((total - forJob) * 1000) / 1000 }
}

/** The job's target alone, or with the part of a raised line that goes to stock next to it. */
function useJobTargetText(item: PurchaseOrderItem, entered: number, warehouseName: string | null) {
  const { t } = useTranslation('finance')
  const { forJob, surplus } = surplusOf(item, entered)
  return (jobTarget: string) =>
    surplus > 0
      ? t('purchaseOrders.detail.receiveDialog.split', {
          job: formatQuantity(forJob),
          jobTarget,
          surplus: formatQuantity(surplus),
          warehouse: warehouseName ?? t('purchaseOrders.detail.receiveDialog.stock'),
        })
      : jobTarget
}

export function ReceiveTarget({
  item,
  quantity = 0,
  surplusOnly = false,
  warehouseName,
  needsWarehouse,
  binCode,
}: {
  item: PurchaseOrderItem
  /** Entered receive quantity; without one the open remainder is split. */
  quantity?: number
  /** Only a surplus can arrive on the line: it is free stock, whatever job the line was bought for. */
  surplusOnly?: boolean
  /** Chosen target warehouse; null while none is chosen. */
  warehouseName: string | null
  needsWarehouse: boolean
  /** Target bin of plain stock; absent while the warehouse or the bins are unknown. */
  binCode?: string
}) {
  const { t } = useTranslation('finance')
  const withStockShare = useJobTargetText(item, quantity, warehouseName)
  const target: ReceiveTargetKind = surplusOnly ? { kind: 'stock' } : receiveTargetOf(item)
  const tote = target.kind === 'tote' ? t('purchaseOrders.detail.receiveDialog.toTote', { code: target.code }) : null
  const stock = target.kind === 'stock' ? stockTargetText(t, { warehouseName, needsWarehouse, binCode }) : null
  const jobText = tote ?? (target.kind === 'no-tote' ? t('purchaseOrders.detail.receiveDialog.noTote') : null)
  const text = jobText ? withStockShare(jobText) : stock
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
