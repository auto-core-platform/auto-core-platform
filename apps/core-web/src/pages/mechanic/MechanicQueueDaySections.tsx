import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import type { MechanicQueueResponse } from '@/api/mechanic'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { formatDateShort, formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatHoursMinutes } from '@/pages/hr/month-attendance'

type PlannedOrder = MechanicQueueResponse['planned'][number]
type DoneTask = MechanicQueueResponse['doneToday'][number]

function DaySection({ title, empty, count, children }: { title: string; empty: string; count: number; children: ReactNode }) {
  return (
    <details className="group rounded-xl border">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span>
          {title} ({count})
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 group-open:rotate-180" aria-hidden="true" />
      </summary>
      {count === 0 ? (
        <p className="border-t px-4 py-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y border-t">{children}</ul>
      )}
    </details>
  )
}

function PlannedRow({ order, timeZone }: { order: PlannedOrder; timeZone: string }) {
  const { t } = useTranslation('workshop')
  // `day` is a calendar date; noon keeps it on that day in every zone.
  const day = order.isToday
    ? t('mechanic.queue.schedule.today')
    : formatDateShort(`${order.day}T12:00:00Z`, { timeZone })
  const time = formatTimeInZone(order.startAt ?? null, timeZone)
  return (
    <li className="space-y-1 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{time ? t('mechanic.queue.schedule.dateAt', { date: day, time }) : day}</span>
        {order.carArrived ? null : (
          <span className="rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {t('mechanic.queue.planned.carMissing')}
          </span>
        )}
      </div>
      <p className="break-words">
        {order.vehicle.plate ?? t('mechanic.queue.noPlate')} · {formatVehicleLabel(order.vehicle)}
      </p>
      {order.taskTitles.length > 0 ? <p className="break-words">{order.taskTitles.join(', ')}</p> : null}
      <p className="break-words text-muted-foreground">
        {order.orderNumber}
        {order.bay ? ` · ${t('mechanic.queue.bay', { name: order.bay.name })}` : ''}
      </p>
    </li>
  )
}

function DoneRow({ task }: { task: DoneTask }) {
  const { t } = useTranslation('workshop')
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
      <div className="min-w-0">
        <p className="break-words font-medium">{task.taskTitle}</p>
        <p className="break-words text-muted-foreground">
          {task.vehicle.plate ?? t('mechanic.queue.noPlate')} · {task.orderNumber}
        </p>
      </div>
      <span className="shrink-0 tabular-nums">
        {t('mechanic.queue.done.booked', { time: formatHoursMinutes(task.bookedMinutes) })}
      </span>
    </li>
  )
}

/** AUT-3205: read-only "planned" and "done today" below the current work, both collapsed. */
export function MechanicQueueDaySections({ response, timeZone }: { response?: MechanicQueueResponse; timeZone?: string }) {
  const { t } = useTranslation('workshop')
  if (!response) return null
  const planned = response.planned ?? []
  const done = response.doneToday ?? []
  return (
    <div className="space-y-3">
      <DaySection title={t('mechanic.queue.planned.title')} empty={t('mechanic.queue.planned.empty')} count={planned.length}>
        {planned.map((order) => (
          <PlannedRow key={order.orderId} order={order} timeZone={timeZone ?? DEFAULT_TIME_ZONE} />
        ))}
      </DaySection>
      <DaySection title={t('mechanic.queue.done.title')} empty={t('mechanic.queue.done.empty')} count={done.length}>
        {done.map((task) => (
          <DoneRow key={task.taskId} task={task} />
        ))}
      </DaySection>
    </div>
  )
}
