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
import { MobileOrderCard, NavigableRow, RecordTable } from './vehicle-record-table'
import { HistoryCount, HistoryLoadMore } from './VehicleHistoryControls'

function OrderWork({ match: { order, positions } }: { match: OrderMatch }) {
  const { t } = useTranslation('vehicles')
  const issue = order.reported_issue?.trim()

  return (
    <>
      <p className='break-words'>{getOrderWork(order) || t('common:placeholders.missing')}</p>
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
  return (km: number | null | undefined) =>
    km == null ? t('common:placeholders.missing') : t('detail.work.odometer', { km: formatNumber(km) })
}

function ServiceOrderTableRow({ match }: { match: OrderMatch }) {
  const { t } = useTranslation('vehicles')
  const odometerText = useOdometerText()
  const { order } = match

  return (
    <NavigableRow
      to={`/workshop/orders/${order.id}`}
      ariaLabel={t('detail.aria.openServiceOrder', { number: order.order_number ?? order.id })}
      number={order.order_number ?? `#${order.id}`}
    >
      <TableCell>{formatDate(order.createdAt)}</TableCell>
      <TableCell>{formatDate(order.scheduled_start_at)}</TableCell>
      <TableCell className='min-w-48 whitespace-normal'>
        <OrderWork match={match} />
      </TableCell>
      <TableCell className='tabular-nums'>{odometerText(order.odometer)}</TableCell>
      <TableCell><StatusBadge status={order.status} /></TableCell>
      <TableCell className='text-right'>{formatCurrency(getWorkshopOrderTotal(order))}</TableCell>
    </NavigableRow>
  )
}

function ServiceOrderCard({ match }: { match: OrderMatch }) {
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
      total={formatCurrency(getWorkshopOrderTotal(order))}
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
export function VehicleServiceOrders({ history }: { history: HistoryPages<VehicleWorkshopOrderSummary> }) {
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
        t('detail.tables.odometer'),
        t('detail.tables.status'),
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
        <ServiceOrderCard key={match.order.id} match={match} />
      ))}
    >
      {matches.map((match) => (
        <ServiceOrderTableRow key={match.order.id} match={match} />
      ))}
    </RecordTable>
  )
}
