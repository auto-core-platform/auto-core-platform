import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { PartLineStock } from '@/api/part-supply'
import { formatIsoDatePartsLocalized } from '@/lib/format/display'
import { cn } from '@/lib/utils'
import { usePartSupplyState, type SupplyLine, type SupplyOrder } from './part-supply-context'

function useShortDay() {
  const { i18n } = useTranslation()
  return (isoDate: string) =>
    formatIsoDatePartsLocalized(isoDate, i18n.language, { weekday: 'short', day: '2-digit', month: '2-digit' })
}

/** A link for members who may open the target, else the number as text. */
function SupplyNumber({ to, allowed, children }: { to: string; allowed: boolean; children: ReactNode }) {
  if (!allowed) return <span>{children}</span>
  return (
    <Link to={to} className="inline-flex items-center font-medium underline max-md:min-h-11 max-md:min-w-11">
      {children}
    </Link>
  )
}

function Row({ late, parts }: { late: boolean; parts: ReactNode[] }) {
  return (
    <div
      data-testid="line-supply"
      className={cn('flex flex-wrap items-center gap-x-1 text-xs', late ? 'text-destructive' : 'text-muted-foreground')}
    >
      {parts.filter(Boolean).map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <span aria-hidden>·</span>}
          {part}
        </Fragment>
      ))}
    </div>
  )
}

function OrderRow({ order }: { order: SupplyOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const shortDay = useShortDay()
  return (
    <Row
      late={order.overdue || order.afterPromised}
      parts={[
        <span key="vendor">{t('partSupply.orderedFrom', { vendor: order.vendorName })}</span>,
        <SupplyNumber key="number" to={`/purchase-orders/${order.purchaseOrderId}`} allowed={can(access, 'purchase.order.read')}>
          {order.orderNumber}
        </SupplyNumber>,
        <span key="date">
          {order.expectedDate ? t('partSupply.arrives', { date: shortDay(order.expectedDate) }) : t('partSupply.noDate')}
        </span>,
        order.overdue && <span key="overdue" className="font-medium">{t('partSupply.overdue')}</span>,
        order.afterPromised && <span key="late" className="font-medium">{t('partSupply.afterPromised')}</span>,
      ]}
    />
  )
}

function TransferRow({ transfer }: { transfer: SupplyLine['transfers'][number] }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const shortDay = useShortDay()
  return (
    <Row
      late={false}
      parts={[
        <span key="site">{t('partSupply.inTransit', { site: transfer.fromSiteName })}</span>,
        <SupplyNumber key="number" to={`/stock-transfers/${transfer.transferId}`} allowed={can(access, 'stock.transfer.read')}>
          {transfer.transferNumber}
        </SupplyNumber>,
        transfer.neededBy && <span key="needed">{t('partSupply.neededBy', { date: shortDay(transfer.neededBy) })}</span>,
      ]}
    />
  )
}

function SupplyRows({ line }: { line: SupplyLine }) {
  return (
    <>
      {line.orders.map((order) => (
        <OrderRow key={order.purchaseOrderId} order={order} />
      ))}
      {line.transfers.map((transfer) => (
        <TransferRow key={transfer.transferId} transfer={transfer} />
      ))}
    </>
  )
}

type OpenTransfer = PartLineStock['openTransfers'][number]
type PendingTransfer = OpenTransfer & { status: Exclude<OpenTransfer['status'], 'SHIPPED'> }

const isPending = (transfer: OpenTransfer): transfer is PendingTransfer => transfer.status !== 'SHIPPED'

/** A transfer that is asked for but not shipped yet; a shipped one is "Unterwegs" above (AUT-4057). */
function PendingTransferRow({ transfer }: { transfer: PendingTransfer }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  return (
    <Row
      late={false}
      parts={[
        <span key="state">{t(`partSupply.pendingTransfer.${transfer.status}`, { site: transfer.fromSiteName })}</span>,
        <SupplyNumber key="number" to={`/stock-transfers/${transfer.transferId}`} allowed={can(access, 'stock.transfer.read')}>
          {transfer.transferNumber}
        </SupplyNumber>,
      ]}
    />
  )
}

/** Where the part of this line is coming from and when (AUT-3297). */
export function LineSupplyInfo({ lineId }: { lineId: string | null | undefined }) {
  const supply = usePartSupplyState()
  const line = supply?.lines.get(lineId ?? '')
  const pending = supply?.stock.get(lineId ?? '')?.openTransfers?.filter(isPending)
  return (
    <>
      {line ? <SupplyRows line={line} /> : null}
      {pending?.map((transfer) => (
        <PendingTransferRow key={transfer.transferId} transfer={transfer} />
      ))}
    </>
  )
}
