import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { TyreSet } from '@/api/tyre-storage'
import { StatusBadge } from '@/components/status/StatusBadge'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDate, formatIsoDateOnly } from '@/lib/format'

import { dueUrgency, groupDueTyreSets } from './tyre-due-groups'
import { formatTyreSetRackAndBin } from './tyre-storage-list-model'

const LINK_CLASS = 'inline-flex min-h-11 items-center underline-offset-2 hover:underline'

function DueRow({ row }: { row: TyreSet }) {
  const { t } = useTranslation('inventory')
  const emDash = t('shared.emDash')
  const urgency = dueUrgency(row)
  const order = row.nextWorkshopOrder
  const when = order
    ? t('tyreStorage.list.due.appointment', { date: formatDate(order.scheduledStartAt) })
    : t('tyreStorage.list.due.swapOn', { date: formatIsoDateOnly(row.plannedSwapOn) })

  return (
    <li className="flex flex-col gap-1 rounded-md border p-3 md:flex-row md:items-center md:gap-4">
      <div className="min-w-0 md:flex-1">
        <Link
          to={APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', row.id)}
          className={`${LINK_CLASS} font-medium`}
        >
          {row.vehiclePlate ?? row.label}
        </Link>
        <p className="truncate text-sm text-muted-foreground">
          {row.customerName ?? emDash} · {row.label}
        </p>
      </div>
      <p className="text-sm">{formatTyreSetRackAndBin(row, emDash)}</p>
      <div className="flex flex-wrap items-center gap-2 text-sm md:justify-end">
        <span>{when}</span>
        {urgency ? (
          <StatusBadge status={urgency} label={t(`tyreStorage.list.due.urgency.${urgency}`)} />
        ) : null}
        {order ? (
          <Link to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', order.id)} className={LINK_CLASS}>
            {order.orderNumber}
          </Link>
        ) : null}
      </div>
      {row.customerPhone ? (
        <a href={`tel:${row.customerPhone}`} className={LINK_CLASS}>
          {row.customerPhone}
        </a>
      ) : null}
      {row.customerEmail ? (
        <span className="hidden truncate text-sm text-muted-foreground md:inline">{row.customerEmail}</span>
      ) : null}
    </li>
  )
}

/** Due-for-swap sets grouped by appointment day; unbooked sets form the calling list. */
export function TyreDueGroups({
  rows,
  now,
  isLoading,
}: {
  rows: TyreSet[]
  now: Date
  isLoading: boolean
}) {
  const { t } = useTranslation('inventory')
  if (isLoading) return <p className="text-sm text-muted-foreground">{t('shared.loading')}</p>
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('tyreStorage.list.due.empty')}</p>
  }
  return (
    <div className="space-y-6">
      {groupDueTyreSets(rows, now).map((group) => (
        <section key={group.key} aria-labelledby={`tyre-due-${group.key}`} className="space-y-2">
          <h2 id={`tyre-due-${group.key}`} className="text-lg font-semibold">
            {t(`tyreStorage.list.due.groups.${group.key}`)} ({group.rows.length})
          </h2>
          <ul className="space-y-2">
            {group.rows.map((row) => (
              <DueRow key={row.id} row={row} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
