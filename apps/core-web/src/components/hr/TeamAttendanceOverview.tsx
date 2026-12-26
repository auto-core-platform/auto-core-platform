import { useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import type { AttendanceEvent } from '@/api/hr'
import { useHrAttendanceDayTotals, useTeamLeave } from '@/api/hr'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { formatTimeInZone } from '@/lib/format'
import { cn } from '@/lib/utils'

import { matchesSearchWords } from './employee-search'
import { leaveTypeLabelKey } from './leave-type'
import {
  buildTeamAttendanceRows,
  matchesFilter,
  type TeamAbsence,
  type TeamAttendanceFilter,
  type TeamAttendanceRow,
} from './team-attendance'
import { formatMinutes } from './format-minutes'
import { HomeSiteFilter } from './HomeSiteFilter'
import { NameSearchField } from './NameSearchField'
import { shiftReviewLabel } from './shift-review'
import { useHomeSiteRows } from './useHomeSiteFilter'

const FILTERS: readonly TeamAttendanceFilter[] = ['all', 'present', 'absent']

type TeamAttendanceOverviewProps = {
  day: string
  today: string
  timezone: string
  employeeNames: ReadonlyMap<string, string>
  events: readonly AttendanceEvent[]
  isLoading: boolean
  hasError: boolean
  selectedEmployeeId: string
  onSelectEmployee: (employeeId: string) => void
}

function timeOrDash(timestamp: string | null, timezone: string): string {
  return (timestamp && formatTimeInZone(timestamp, timezone)) || '—'
}

function RowFacts({ row, timezone, t, id }: { row: TeamAttendanceRow; timezone: string; t: TFunction<'hr'>; id: string }) {
  const facts: [string, string][] = [
    [t('clock.team.in'), timeOrDash(row.firstIn, timezone)],
    [t('clock.team.out'), timeOrDash(row.lastOut, timezone)],
    [t('clock.team.pause'), formatMinutes(row.pauseMinutes)],
    [t('clock.team.total'), formatMinutes(row.workedMinutes)],
  ]

  return (
    <dl id={id} className='flex flex-wrap gap-x-4 gap-y-1 text-sm'>
      {facts.map(([label, value]) => (
        <div key={label} className='flex gap-1'>
          <dt className='text-muted-foreground'>{label}</dt>
          <dd className='font-mono'>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** One badge per booking: the absence type, plus the part of the day when it is only a half day. */
function AbsenceBadges({ absences, t }: { absences: readonly TeamAbsence[]; t: TFunction<'hr'> }) {
  return absences.map((absence) => {
    const type = t(leaveTypeLabelKey(absence.leaveType))
    const halfDay = absence.dayPart === 'MORNING' || absence.dayPart === 'AFTERNOON' ? absence.dayPart : null
    const label = halfDay ? `${type} · ${t(`leave.dayPart.${halfDay}`)}` : type
    return <StatusBadge key={absence.id} status='ON_LEAVE' label={label} />
  })
}

function TeamRow({ row, showSite, timezone, selected, onSelect, t }: {
  row: TeamAttendanceRow & { siteName: string }
  /** Companies with one site do not name it. */
  showSite: boolean
  timezone: string
  selected: boolean
  onSelect: (employeeId: string) => void
  t: TFunction<'hr'>
}) {
  const statusId = `team-row-status-${row.employeeId}`
  const factsId = `team-row-facts-${row.employeeId}`

  return (
    <li>
      <button
        type='button'
        aria-pressed={selected}
        aria-label={row.name}
        aria-describedby={`${statusId} ${factsId}`}
        data-testid={`team-attendance-row-${row.employeeId}`}
        onClick={() => onSelect(row.employeeId)}
        className={cn(
          'flex min-h-11 w-full flex-col gap-2 rounded-md border bg-card px-3 py-2 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
          selected && 'border-primary bg-muted/40',
        )}
      >
        <span className='flex flex-wrap items-center gap-2'>
          <span className='font-medium'>{row.name}</span>
          {showSite ? <span className='text-sm text-muted-foreground'>{row.siteName || t('clock.site.none')}</span> : null}
          <span id={statusId} className='flex flex-wrap items-center gap-2'>
            {row.status === 'ON_LEAVE' ? null : (
              <StatusBadge status={row.status} label={t(`clock.team.status.${row.status}`)} />
            )}
            <AbsenceBadges absences={row.absences} t={t} />
            {row.review ? (
              <span className='text-sm font-medium text-foreground'>{shiftReviewLabel(t, row.review)}</span>
            ) : null}
          </span>
        </span>
        <RowFacts row={row} timezone={timezone} t={t} id={factsId} />
      </button>
    </li>
  )
}

function FilterBar({ value, onChange, t }: {
  value: TeamAttendanceFilter
  onChange: (filter: TeamAttendanceFilter) => void
  t: TFunction<'hr'>
}) {
  return (
    <div role='group' aria-label={t('clock.team.filterLabel')} className='flex flex-wrap gap-2'>
      {FILTERS.map((filter) => (
        <Button
          key={filter}
          type='button'
          size='sm'
          variant={value === filter ? 'default' : 'outline'}
          aria-pressed={value === filter}
          className='min-h-11 pointer-coarse:min-h-11'
          onClick={() => onChange(filter)}
        >
          {t(`clock.team.filter.${filter}`)}
        </Button>
      ))}
    </div>
  )
}

/** Server day totals of the shown day; open segments of today keep counting through the live refetch. */
function useTeamDayTotals(day: string, today: string) {
  const { data, isLoading, error } = useHrAttendanceDayTotals(day, day, { live: day === today })
  return { totals: data ?? [], isLoading, error }
}

function TeamUnavailable({ t }: { t: TFunction<'hr'> }) {
  return (
    <section className='space-y-3' aria-label={t('clock.team.overview')} data-testid='team-attendance-overview'>
      <Empty className='p-4 md:p-4' role='alert'>
        <EmptyDescription>{t('clock.attendanceUnavailable')}</EmptyDescription>
      </Empty>
    </section>
  )
}

type TeamRowListProps = {
  rows: readonly (TeamAttendanceRow & { siteName: string })[]
  loading: boolean
  /** A name search explains an empty list itself. */
  searching: boolean
  timezone: string
  selectedEmployeeId: string
  onSelect: TeamAttendanceOverviewProps['onSelectEmployee']
  showSite: boolean
  t: TFunction<'hr'>
}

function TeamRowList({ rows, loading, searching, timezone, selectedEmployeeId, onSelect, showSite, t }: TeamRowListProps) {
  if (loading) return <Skeleton className='h-24 w-full' />
  if (rows.length === 0 && !searching) {
    return (
      <Empty className='p-4 md:p-4'>
        <EmptyDescription>{t('clock.team.empty')}</EmptyDescription>
      </Empty>
    )
  }
  return (
    <ul className='space-y-2'>
      {rows.map((row) => (
        <TeamRow key={row.employeeId} row={row} showSite={showSite} timezone={timezone} selected={row.employeeId === selectedEmployeeId} onSelect={onSelect} t={t} />
      ))}
    </ul>
  )
}

/** The day's rows from punches, booked leave and server totals. */
function useTeamRows(day: string, today: string, employeeNames: ReadonlyMap<string, string>, events: readonly AttendanceEvent[]) {
  const { data: leave = [] } = useTeamLeave(day, day)
  const { totals, isLoading, error } = useTeamDayTotals(day, today)
  const employees = useMemo(
    () => Array.from(employeeNames, ([id, name]) => ({ id, name })),
    [employeeNames],
  )
  const rows = useMemo(
    () => buildTeamAttendanceRows(employees, events, leave, day, totals),
    [day, employees, events, leave, totals],
  )
  return { rows, isLoading, error }
}

/** One row per active employee for the chosen day; a click selects the employee for punching and details. */
export function TeamAttendanceOverview({
  day,
  today,
  timezone,
  employeeNames,
  events,
  isLoading,
  hasError,
  selectedEmployeeId,
  onSelectEmployee,
}: TeamAttendanceOverviewProps) {
  const { t } = useTranslation('hr')
  const [filter, setFilter] = useState<TeamAttendanceFilter>('all')
  const { rows, isLoading: totalsLoading, error: totalsError } = useTeamRows(day, today, employeeNames, events)
  const [term, setTerm] = useState('')
  const { filter: site, siteRows, loading } = useHomeSiteRows(rows, day, isLoading || totalsLoading)
  const visibleRows = siteRows.filter((row) => matchesFilter(row, filter) && matchesSearchWords(row.name, term))

  // The alert above explains the failure; rows built from no data would invent "not clocked in".
  if (hasError) return null
  if (totalsError) return <TeamUnavailable t={t} />

  return (
    <section className='space-y-3' aria-label={t('clock.team.overview')} data-testid='team-attendance-overview'>
      <HomeSiteFilter filter={site} />
      <FilterBar value={filter} onChange={setFilter} t={t} />
      <NameSearchField label={t('nameSearch.team')} value={term} onChange={setTerm} matchCount={visibleRows.length} />
      <TeamRowList
        rows={visibleRows}
        loading={loading}
        showSite={site.multiSite}
        searching={Boolean(term.trim())}
        timezone={timezone}
        selectedEmployeeId={selectedEmployeeId}
        onSelect={onSelectEmployee}
        t={t}
      />
    </section>
  )
}
