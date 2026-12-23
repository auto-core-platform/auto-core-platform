import type * as React from 'react'
import { useTranslation } from 'react-i18next'

import { formatIsoDateOnlyLocalized, formatNumber } from '@/lib/format/display'
import { approxLeaveDays, proratedLeaveMinutes } from '@/lib/hr-leave-minutes'

type ProrationInput = {
  hiredOn?: string | null
  leaveBalanceYear: number
  leaveEntitlementMonths: number
  annualLeaveMinutes: number
  avgMinutes: number
}

export type LeaveProration =
  | { kind: 'future'; hiredOn: string }
  | { kind: 'full'; hiredOn: string; year: number }
  | { kind: 'partial'; hiredOn: string; year: number; months: number; minutes: number }
  | null

/** Explains the allowance around the hire: full or pro rata in the hire year, or a later start. Months come from the server. */
export function getLeaveProration({ hiredOn, leaveBalanceYear, leaveEntitlementMonths: months, annualLeaveMinutes }: ProrationInput): LeaveProration {
  if (!hiredOn) return null
  const hireYear = Number(hiredOn.slice(0, 4))
  if (hireYear > leaveBalanceYear) return { kind: 'future', hiredOn }
  if (!(months < 12)) return hireYear === leaveBalanceYear ? { kind: 'full', hiredOn, year: leaveBalanceYear } : null
  return { kind: 'partial', hiredOn, year: leaveBalanceYear, months, minutes: proratedLeaveMinutes(annualLeaveMinutes, months) }
}

/** One line under the leave figures that explains a pro rata or not yet started allowance. */
export function EmployeeLeaveProrationNote(props: ProrationInput): React.JSX.Element | null {
  const { t, i18n } = useTranslation('hr')
  const proration = getLeaveProration(props)
  if (!proration) return null
  const date = formatIsoDateOnlyLocalized(proration.hiredOn, i18n.language)
  if (proration.kind === 'future') {
    return (
      <p className='text-xs text-muted-foreground sm:col-span-2' data-testid='employee-leave-proration'>
        {t('employees.detailSheet.entitlementStarts', { date })}
      </p>
    )
  }
  if (proration.kind === 'full') {
    return (
      <p className='text-xs text-muted-foreground sm:col-span-2' data-testid='employee-leave-proration'>
        {t('employees.detailSheet.entitlementFull', { year: proration.year, date })}
      </p>
    )
  }
  const days = approxLeaveDays(proration.minutes, props.avgMinutes)
  const amount =
    days === null
      ? t('leaveMinutes.min', { count: proration.minutes })
      : t('leaveMinutes.days', { count: days, days: formatNumber(days, { maximumFractionDigits: 1 }) })
  return (
    <p className='text-xs text-muted-foreground sm:col-span-2' data-testid='employee-leave-proration'>
      {t('employees.detailSheet.entitlementProrated', {
        year: proration.year,
        months: proration.months,
        date,
        amount,
      })}
    </p>
  )
}
