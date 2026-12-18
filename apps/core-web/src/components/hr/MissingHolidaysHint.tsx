import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopHolidays } from '@/api/workshop'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { InfoHint } from '@/components/ui/info-hint'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function yearOf(isoDate: string): number | null {
  return ISO_DATE.test(isoDate) ? Number(isoDate.slice(0, 4)) : null
}

function useHolidaysOfYear(year: number | null, enabled: boolean) {
  return useWorkshopHolidays(year ? `${year}-01-01` : undefined, year ? `${year}-12-31` : undefined, {
    enabled: enabled && year !== null,
  })
}

/** First booking year without any workshop holiday (none dated in it, none repeating annually), or null. */
function useMissingHolidayYear(startOn: string, endOn: string, enabled: boolean): number | null {
  const startYear = yearOf(startOn)
  const endYear = yearOf(endOn) ?? startYear
  const first = useHolidaysOfYear(startYear, enabled)
  const last = useHolidaysOfYear(endYear, enabled)

  if (first.isSuccess && first.data.data.length === 0) return startYear
  if (last.isSuccess && last.data.data.length === 0) return endYear
  return null
}

/**
 * Warns that no holidays exist for the shown year(s): they count as leave (variant 'leave') or as open days
 * (variant 'openDays'). The setup link is for holiday managers only.
 */
export function MissingHolidaysHint({
  startOn,
  endOn,
  variant = 'leave',
}: {
  startOn: string
  endOn: string
  variant?: 'leave' | 'openDays'
}) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const missingYear = useMissingHolidayYear(startOn, endOn, can(access, 'workshop.holiday.read'))
  if (missingYear === null) return null

  return (
    <Alert data-testid={variant === 'leave' ? 'leave-holidays-missing' : 'holidays-missing'}>
      <AlertDescription className='flex flex-wrap items-center gap-x-3 gap-y-1'>
        <span>
          {variant === 'leave'
            ? t('leave.bookingSheet.holidaysMissing', { year: missingYear })
            : t('leave.holidaysMissingOpenDays', { year: missingYear })}
        </span>
        {variant === 'openDays' ? (
          <InfoHint label={t('leave.holidaysMissingOpenDays', { year: missingYear })}>
            {t('leave.holidaysMissingOpenDaysHint')}
          </InfoHint>
        ) : null}
        {can(access, 'workshop.holiday.manage') ? (
          <Link to='/settings/hours' className='inline-flex min-h-11 items-center font-medium underline'>
            {t('leave.bookingSheet.holidaysSetup')}
          </Link>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}
