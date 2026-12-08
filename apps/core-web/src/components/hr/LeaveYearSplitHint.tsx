import { useTranslation } from 'react-i18next'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Tells that a booking over New Year is stored as one booking per calendar year. */
export function LeaveYearSplitHint({ startOn, endOn }: { startOn: string; endOn: string }) {
  const { t } = useTranslation('hr')
  if (!ISO_DATE.test(startOn) || !ISO_DATE.test(endOn)) return null
  const startYear = Number(startOn.slice(0, 4))
  const endYear = Number(endOn.slice(0, 4))
  if (endYear <= startYear) return null
  const years = Array.from({ length: endYear - startYear + 1 }, (_, index) => startYear + index)

  return (
    <p className='text-sm text-muted-foreground' data-testid='leave-year-split'>
      {t('leave.bookingSheet.yearSplit', { years: years.join(` ${t('leave.bookingSheet.yearSplitAnd')} `) })}
    </p>
  )
}
