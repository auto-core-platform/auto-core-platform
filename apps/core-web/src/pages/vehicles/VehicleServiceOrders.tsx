import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Input } from '@/components/ui/input'
import { TableCell } from '@/components/ui/table'
import type { HistoryPages } from '@/hooks/useHistoryPages'
import { formatDate, formatNumber } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { getWorkshopOrderTotal, type VehicleWorkshopOrderSummary } from './vehicle-detail-model'
import { getOrderWork, searchOrders, type OrderMatch } from './vehicle-order-work'
import type { CustomerMark } from './vehicle-customer-mark'
import { MobileOrderCard, NavigableRow, RecordTable } from './vehicle-record-table'
import { CustomerAmount, CustomerMarkLine } from './VehicleCustomerMark'
import { HistoryCount, HistoryLoadMore } from './VehicleHistoryControls'

function OrderWork({ match: { order, positions } }: { match: OrderMatch }) {
  const { t } = useTranslation('vehicles')
  const issue = order.reported_issue?.trim()

  return (
    <>
      <p className='break-words'>{getOrderWork(order) || t('placeholders.missing', { ns: 'common' })}</p>
      {issue && (
        <p className='line-clamp-2 break-words text-muted-foreground'>{t('detail.work.issue', { text: issue })}</p>
      )}
      {positions.length > 0 && (
        <p className='break-words text-muted-foreground'>
          {t('detail.work.position', { text: positions.join(', ') })}
        </p>
      )}
    </>
  )
}

function useOdometerText() {
  const { t } = useTranslation('vehicles')
  return (km: number) => t('detail.work.odometer', { km: formatNumber(km) })
}

type ServiceOrderProps = { match: OrderMatch; mark: CustomerMark | null; revealed: boolean }

function ServiceOrderTableRow({ match, mark, revealed }: ServiceOrderProps) {
  const { t } = useTranslation('vehicles')
  const odometerText = useOdometerText()
  const { order } = match

  return (
    <NavigableRow
      to={`/workshop/orders/${order.id}`}
      ariaLabel={t('detail.aria.openServiceOrder', { number: order.order_number ?? order.id })}
      number={order.order_number ?? `#${order.id}`}
      // The status sits here, not in its own column, so the total stays visible beside the sidebar.
      note={
        <>
          <StatusBadge status={order.status} className='whitespace-nowrap' />
          <CustomerMarkLine mark={mark} />
          {order.odometer != null && <span className='block'>{odometerText(order.odometer)}</span>}
        </>
      }
    >
      <TableCell>{formatDate(order.createdAt)}</TableCell>
      <TableCell>{formatDate(order.scheduled_start_at)}</TableCell>
      <TableCell className='min-w-36 whitespace-normal'>
        <OrderWork match={match} />
      </TableCell>
      <TableCell className='text-right'>
        <CustomerAmount mark={mark} revealed={revealed}>{formatCurrency(getWorkshopOrderTotal(order))}</CustomerAmount>
      </TableCell>
    </NavigableRow>
  )
}

function ServiceOrderCard({ match, mark, revealed }: ServiceOrderProps) {
  const { t } = useTranslation('vehicles')
  const odometerText = useOdometerText()
  const { order } = match
  const dates = [
    order.scheduled_start_at && t('detail.dates.scheduled', { date: formatDate(order.scheduled_start_at) }),
    t('detail.dates.created', { date: formatDate(order.createdAt) }),
  ]

  return (
    <MobileOrderCard
      to={`/workshop/orders/${order.id}`}
      ariaLabel={t('detail.aria.openServiceOrder', { number: order.order_number ?? order.id })}
      title={order.order_number ?? `#${order.id}`}
      subtitle={dates.filter(Boolean).join(' · ')}
      status={order.status}
      total={<CustomerAmount mark={mark} revealed={revealed}>{formatCurrency(getWorkshopOrderTotal(order))}</CustomerAmount>}
      note={<CustomerMarkLine mark={mark} />}
      details={
        <>
          <OrderWork match={match} />
          {order.odometer != null && <p className='tabular-nums text-muted-foreground'>{odometerText(order.odometer)}</p>}
        </>
      }
    />
  )
}

/** Workshop orders of a vehicle with their work and mileage, searchable without opening them. */
export function VehicleServiceOrders({
  history,
  markOf,
  revealed,
}: {
  history: HistoryPages<VehicleWorkshopOrderSummary>
  markOf: (customerId: string | null | undefined) => CustomerMark | null
  revealed: boolean
}) {
  const { t } = useTranslation('vehicles')
  const [query, setQuery] = useState('')
  const matches = searchOrders(history.rows, query)
  let emptyText = t('detail.tables.noServiceOrders')
  if (query.trim()) emptyText = t(history.hasMore ? 'detail.work.noMatchesLoaded' : 'detail.work.noMatches')

  return (
    <RecordTable
      headers={[
        t('detail.tables.serviceOrderNumber'),
        t('detail.tables.createdAt'),
        t('detail.tables.scheduledAt'),
        t('detail.tables.work'),
        t('detail.tables.total'),
      ]}
      header={
        <>
          {history.rows.length > 0 && (
            <div className='p-3 pb-1'>
              <Input
                type='search'
                className='max-sm:min-h-11 sm:max-w-xs'
                aria-label={t('detail.work.search')}
                placeholder={t('detail.work.search')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          )}
          <HistoryCount kind='orders' history={history} />
        </>
      }
      footer={<HistoryLoadMore kind='orders' history={history} />}
      emptyText={emptyText}
      isEmpty={matches.length === 0}
      mobileItems={matches.map((match) => (
        <ServiceOrderCard key={match.order.id} match={match} mark={markOf(match.order.customer_id)} revealed={revealed} />
      ))}
    >
      {matches.map((match) => (
        <ServiceOrderTableRow key={match.order.id} match={match} mark={markOf(match.order.customer_id)} revealed={revealed} />
      ))}
    </RecordTable>
  )
}
