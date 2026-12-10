import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { Badge } from '@/components/ui/badge'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatDateTime } from '@/lib/format'

type OpenEntry = WorkshopKpiReport['open_labor_entries'][number]
type ReportRow = WorkshopKpiReport['data'][number]

const STALE_AFTER_MS = 24 * 60 * 60 * 1000

/** Entries behind one report row: totals show all, other rows their mechanic and period. */
export function openEntriesForRow(entries: OpenEntry[], row: ReportRow): OpenEntry[] {
  if (row.key === 'total') return entries
  return entries.filter(
    (entry) => entry.period === row.period && (row.mechanic_id === null || entry.mechanic_id === row.mechanic_id),
  )
}

export function isStaleOpenEntry(entry: OpenEntry, now: number): boolean {
  return now - new Date(entry.started_at).getTime() > STALE_AFTER_MS
}

export function OpenEntriesCell({
  row,
  entries,
  timezone,
}: {
  row: ReportRow
  entries: OpenEntry[]
  timezone: string
}) {
  const { t } = useTranslation('reports')
  const [now] = useState(() => Date.now())
  if (row.open_labor_entry_count === 0) return <>{row.open_labor_entry_count}</>

  const rowEntries = openEntriesForRow(entries, row)

  return (
    <Popover>
      <PopoverTrigger
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 font-semibold underline underline-offset-2"
        aria-label={t('workshopKpi.openEntries.trigger', { count: row.open_labor_entry_count })}
      >
        {row.open_labor_entry_count}
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] whitespace-normal">
        <p className="mb-2 text-sm font-semibold">{t('workshopKpi.openEntries.title')}</p>
        <ul className="grid gap-2 text-sm" data-testid="kpi-open-entries">
          {rowEntries.map((entry) => (
            <li key={entry.id} className="grid gap-0.5">
              <Link
                className="inline-flex min-h-11 items-center font-medium underline underline-offset-2"
                to={`/workshop/orders/${entry.workshop_order_id}`}
              >
                {entry.order_number} · {entry.task_title}
              </Link>
              <span className="text-muted-foreground">
                {entry.mechanic_name} · {t('workshopKpi.openEntries.since', { when: formatDateTime(entry.started_at, { timeZone: timezone }) })}
              </span>
              {isStaleOpenEntry(entry, now) && <Badge variant="destructive" className="w-fit">{t('workshopKpi.openEntries.stale')}</Badge>}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
