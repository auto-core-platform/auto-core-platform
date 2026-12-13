import * as React from 'react'
import type { TFunction } from 'i18next'

import type { WorkshopHoliday } from '@/api/workshop'
import { formatHolidayHours } from '@/components/settings/workshop-hours-holiday-columns'
import type { useDataTableQuery } from '@/hooks/useDataTableQuery'

type HolidayQuery = ReturnType<typeof useDataTableQuery>['queryParams']

function holidaySearchValues(holiday: WorkshopHoliday, t: TFunction<'settings'>, countryIso: string): string[] {
  const sourceKey = holiday.source === 'IMPORTED' ? 'sourceImported' : 'sourceManual'
  return [
    holiday.name,
    holiday.observedOn,
    t(`workshopHours.holidays.${sourceKey}`, { country: countryIso }),
    holiday.repeatsAnnually ? t('workshopHours.holidays.yes') : t('workshopHours.holidays.no'),
    formatHolidayHours(holiday, t('workshopHours.holidays.closedLabel')),
  ]
}

function sortValue(holiday: WorkshopHoliday, field: string, closedLabel: string): string {
  if (field === 'hours') return formatHolidayHours(holiday, closedLabel)
  return String(holiday[field as keyof WorkshopHoliday] ?? '')
}

function compareHolidays(field: string, direction: number, closedLabel: string) {
  return (left: WorkshopHoliday, right: WorkshopHoliday): number => {
    if (field === 'repeatsAnnually') {
      return direction * (Number(left.repeatsAnnually) - Number(right.repeatsAnnually))
    }
    return direction * sortValue(left, field, closedLabel).localeCompare(sortValue(right, field, closedLabel))
  }
}

/** Search, sort and paginate the (small, fully loaded) holiday list client side. */
export function useHolidayRows(
  holidays: WorkshopHoliday[],
  query: HolidayQuery,
  t: TFunction<'settings'>,
  countryIso: string,
  onPageOverflow: (lastPageIndex: number) => void,
) {
  const closedLabel = t('workshopHours.holidays.closedLabel')
  const term = (query.search ?? '').trim().toLowerCase()
  const { sortField, sortDirection, page, pageSize } = query

  const sorted = React.useMemo(() => {
    const matching = term
      ? holidays.filter((holiday) => holidaySearchValues(holiday, t, countryIso).some((value) => value.toLowerCase().includes(term)))
      : holidays
    if (!sortField) return matching
    return [...matching].sort(compareHolidays(sortField, sortDirection === 'desc' ? -1 : 1, closedLabel))
  }, [closedLabel, holidays, sortDirection, sortField, t, term, countryIso])

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize))
  const start = (Math.min(page, pageCount) - 1) * pageSize

  React.useEffect(() => {
    if (page > pageCount) onPageOverflow(pageCount - 1)
  }, [onPageOverflow, page, pageCount])

  return { rows: sorted.slice(start, start + pageSize), pageCount, closedLabel }
}
