import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { can, type Access } from '@/access/access'
import { useHrAttendanceReportContext } from '@/api/hr'
import { MonthAttendanceSection } from '@/components/hr/MonthAttendanceSection'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatLocalDateInZone } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { buildActiveStaff } from '@/pages/hr/clock-staff'

/** May read the month report but not the team's clock (ACCOUNTING): the page is the report and nothing to change. */
export function isAttendanceReportOnly(access: Access): boolean {
  return can(access, 'hr.attendance.report.read') && !can(access, 'hr.attendance.read')
}

export function AttendanceReportView() {
  const { t } = useTranslation('hr')
  useEffect(() => { void ensureNamespaceLoaded('hr') }, [])
  const { data, error } = useHrAttendanceReportContext()

  const names = useMemo(() => {
    const employees = data?.employees ?? []
    const known = new Map(employees.map((employee) => [employee.id, employee.name]))
    const inactive = new Set(employees.filter((employee) => !employee.isActive).map((employee) => employee.id))
    return { known, active: buildActiveStaff(known, inactive) }
  }, [data])

  return (
    <div className='space-y-6'>
      <h2 className='text-2xl font-semibold tracking-tight'>{t('clock.pageTitle')}</h2>
      {error ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('clock.attendanceUnavailable')}</AlertTitle>
          <AlertDescription>{getErrorMessage(error, t('clock.toast.loadAttendanceFailed'))}</AlertDescription>
        </Alert>
      ) : null}
      {data ? (
        <MonthAttendanceSection
          today={formatLocalDateInZone(new Date(), data.timezone)}
          timezone={data.timezone}
          employeeNames={names.active}
          knownNames={names.known}
        />
      ) : null}
      {!data && !error ? <Skeleton className='h-48 w-full' data-testid='hr-report-skeleton' /> : null}
    </div>
  )
}
