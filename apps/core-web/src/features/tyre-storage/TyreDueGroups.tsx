import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { TyreSet } from '@/api/tyre-storage'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Checkbox } from '@/components/ui/checkbox'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDate, formatIsoDateOnly } from '@/lib/format'

import { TyreReminderBar } from './TyreReminderBar'
import { useTyreReminderSelection } from './use-tyre-reminder-selection'
import { dueUrgency, groupDueTyreSets } from './tyre-due-groups'
import { formatTyreSetRackAndBin } from './tyre-storage-list-model'

const LINK_CLASS = 'inline-flex min-h-11 items-center underline-offset-2 hover:underline'

type RowSelect = { checked: boolean; onToggle: () => void }

function RowSelectCell({ select, name }: { select: RowSelect; name: string }) {
  const { t } = useTranslation('inventory')
  return (
    <label className="flex min-h-11 min-w-11 items-center @lg:justify-center">
      <Checkbox checked={select.checked} onCheckedChange={select.onToggle} />
      <span className="sr-only">{t('tyreStorage.list.due.reminder.selectRow', { label: name })}</span>
    </label>
  )
}

function RemindedBadge({ remindedAt }: { remindedAt: string }) {
  const { t } = useTranslation('inventory')
  return (
    <StatusBadge
      status="info"
      label={t('tyreStorage.list.due.reminder.remindedAt', { date: formatDate(remindedAt) })}
    />
  )
}

function DueRowContact({ row }: { row: TyreSet }) {
  const { customerPhone: phone, customerEmail: email, customerFurtherPhones } = row
  return (
    <>
      {phone ? (
        <span className="inline-flex items-center gap-1">
          <a href={`tel:${phone}`} className={`${LINK_CLASS} whitespace-nowrap`}>
            {phone}
          </a>
          <CustomerOtherPhones phones={customerFurtherPhones} shown={[phone]} callable />
        </span>
      ) : null}
      {email ? <span className="hidden min-w-0 break-all text-sm text-muted-foreground @lg:inline">{email}</span> : null}
    </>
  )
}

function DueRow({ row, select }: { row: TyreSet; select: RowSelect | null }) {
  const { t } = useTranslation('inventory')
  const emDash = t('shared.emDash')
  const urgency = dueUrgency(row)
  const order = row.nextWorkshopOrder
  const when = order
    ? t('tyreStorage.list.due.appointment', { date: formatDate(order.scheduledStartAt) })
    : t('tyreStorage.list.due.swapOn', { date: formatIsoDateOnly(row.plannedSwapOn) })

  return (
    // Sized by the list, not the viewport (the sidebar takes width): stacked, then two lines, then one row.
    // One row starts above a touch tablet's list (about 930px); there the contact wraps before the name shrinks away.
    <li className="flex flex-col gap-1 rounded-md border p-3 @lg:flex-row @lg:items-center @lg:gap-4">
      {select ? <RowSelectCell select={select} name={row.vehiclePlate ?? row.label} /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1 @min-[70rem]:flex-row @min-[70rem]:items-center @min-[70rem]:gap-4">
        <div className="flex min-w-0 flex-col gap-1 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-4 @min-[70rem]:contents">
          <div className="min-w-0 @min-[70rem]:min-w-56 @min-[70rem]:flex-1">
            <Link
              to={APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', row.id)}
              className={`${LINK_CLASS} font-medium`}
            >
              {row.vehiclePlate ?? row.label}
            </Link>
            <p className="break-words text-sm text-muted-foreground">
              {row.customerName ?? emDash} · {row.label}
            </p>
          </div>
          <p className="text-sm @min-[70rem]:shrink-0">{formatTyreSetRackAndBin(row, emDash)}</p>
        </div>
        <div className="flex min-w-0 flex-col gap-1 @lg:flex-row @lg:flex-wrap @lg:items-center @lg:gap-x-4 @min-[70rem]:contents">
          <div className="flex flex-wrap items-center gap-2 text-sm @min-[70rem]:justify-end">
            <span>{when}</span>
            {row.swapRemindedAt ? <RemindedBadge remindedAt={row.swapRemindedAt} /> : null}
            {urgency ? (
              <StatusBadge status={urgency} label={t(`tyreStorage.list.due.urgency.${urgency}`)} />
            ) : null}
            {order ? (
              <Link to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', order.id)} className={LINK_CLASS}>
                {order.orderNumber}
              </Link>
            ) : null}
          </div>
          <DueRowContact row={row} />
        </div>
      </div>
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
  const canRemind = can(useAccess(), 'tyre.set.update')
  const selection = useTyreReminderSelection(rows)
  if (isLoading) return <p className="text-sm text-muted-foreground">{t('shared.loading')}</p>
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('tyreStorage.list.due.empty')}</p>
  }
  return (
    <div className="space-y-6">
      {canRemind ? <TyreReminderBar rows={rows} selection={selection} /> : null}
      {groupDueTyreSets(rows, now).map((group) => (
        <section key={group.key} aria-labelledby={`tyre-due-${group.key}`} className="space-y-2">
          <h2 id={`tyre-due-${group.key}`} className="text-lg font-semibold">
            {t(`tyreStorage.list.due.groups.${group.key}`)} ({group.rows.length})
          </h2>
          <ul className="@container space-y-2">
            {group.rows.map((row) => (
              <DueRow
                key={row.id}
                row={row}
                select={
                  canRemind
                    ? { checked: selection.selectedIds.includes(row.id), onToggle: () => selection.toggle(row.id) }
                    : null
                }
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
