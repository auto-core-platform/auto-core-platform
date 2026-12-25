import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { BOOKABLE_LEAVE_TYPES, leaveTypeLabelKey } from '@/components/hr/leave-type'
import type { MonthExportLabels } from '@/pages/hr/month-attendance-export'

/** Translated texts of the day hints (month table and expanded days) and of both payroll CSVs (AUT-3015). */
export function useMonthExportLabels() {
  const { t, i18n } = useTranslation('hr')
  // Stable between renders: the table columns depend on it, and new columns remount every cell (focus is lost).
  return useMemo(() => {
    const labels: MonthExportLabels = {
      locale: i18n.language.startsWith('en') ? 'en-GB' : 'de-AT',
      absenceType: (type) => t(leaveTypeLabelKey(type)),
      absenceAndWork: (type) => t('clock.month.hint.absenceAndWork', { type }),
      holidayWork: t('clock.month.hint.holidayWork'),
      noBooking: t('clock.month.hint.noBooking'),
      incomplete: t('clock.month.hint.incomplete'),
      running: t('clock.month.csv.running'),
      shortBreak: (pause, limit) => t('clock.summary.breakMissing', { pause, limit }),
      yes: t('clock.month.csv.yes'),
      no: t('clock.month.csv.no'),
    }
    const person = [t('clock.month.csv.personnelNumber'), t('clock.month.csv.name')]
    const dayHeader = [
      ...person,
      t('clock.month.csv.date'),
      t('clock.month.csv.weekday'),
      t('clock.month.csv.in'),
      t('clock.month.csv.out'),
      t('clock.month.csv.pause'),
      t('clock.month.csv.work'),
      t('clock.month.csv.absenceType'),
      t('clock.month.csv.absenceHours'),
      t('clock.month.csv.holiday'),
      t('clock.month.csv.sunday'),
      t('clock.month.csv.night'),
      t('clock.month.csv.hint'),
      t('clock.site.label'),
    ]
    const totalsHeader = [
      ...person,
      t('clock.month.csv.work'),
      t('clock.month.csv.pause'),
      t('clock.month.csv.night'),
      t('clock.month.csv.sundayHours'),
      t('clock.month.csv.holidayHours'),
      ...BOOKABLE_LEAVE_TYPES.map((type) => t('clock.month.csv.absenceTypeHours', { type: labels.absenceType(type) })),
      t('clock.month.csv.incompleteDays'),
      t('clock.month.csv.shortBreakDays'),
      t('clock.site.label'),
    ]
    return { labels, dayHeader, totalsHeader }
  }, [t, i18n.language])
}
