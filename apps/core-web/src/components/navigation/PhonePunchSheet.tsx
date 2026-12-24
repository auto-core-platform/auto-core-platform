import { Suspense } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { type HrClockResponse, useHrMe, useHrMeClock, usePunchClock } from '@/api/hr'
import { formatDayMinutes } from '@/components/hr/AttendanceDaySummary'
import { AttendancePunchBar } from '@/components/hr/AttendancePunchBar'
import { usePunchConfirmation } from '@/components/hr/usePunchConfirmation'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { getPunchErrorMessage } from '@/components/hr/punch-error'
import { shiftStart } from '@/components/hr/punch-today'
import { MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatTimeInZone } from '@/lib/format'
import { lazyWithRetry } from '@/lib/lazyWithRetry'

// The sheet is part of the app shell: the request list and its dialog load when it opens, not at startup.
const PunchSheetAttendanceRequests = lazyWithRetry(() =>
  import('@/components/hr/MyAttendanceRequests').then((m) => ({ default: m.PunchSheetAttendanceRequests })),
)

type PhonePunchSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSignOut: () => void
}

/** Today's work and break time, with the start of the running shift. */
function TodayTotals({ clock }: { clock: HrClockResponse }) {
  const { t } = useTranslation('nav')
  if (!clock.summary) return null
  const since = shiftStart(clock)
  const totals = {
    work: formatDayMinutes(clock.summary.workMinutes),
    pause: formatDayMinutes(clock.summary.pauseMinutes),
  }
  return (
    <p className="text-sm font-medium" data-testid="punch-today">
      {since
        ? t('phoneNav.punchTodaySince', { ...totals, time: formatTimeInZone(since, clock.timezone) ?? '—' })
        : t('phoneNav.punchToday', totals)}
    </p>
  )
}

/**
 * The time clock of the mechanic queue in a bottom sheet: the existing punch bar, no new clock logic. A tablet is shared,
 * so the sheet and the receipt name the person the punch is booked for (AUT-3023).
 */
export function PhonePunchSheet({ open, onOpenChange, onSignOut }: PhonePunchSheetProps) {
  const { t } = useTranslation('nav')
  const { t: tWorkshop } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')
  const name = useHrMe().data?.employee.name
  const { data: clock, error: clockError } = useHrMeClock()
  const { mutate: punch, isPending } = usePunchClock()
  const confirmPunch = usePunchConfirmation(clock?.timezone)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
        {/* Centered on a phone: as much room on the left as the close button takes on the right. */}
        <SheetHeader className="max-sm:pl-10">
          <SheetTitle className="break-words">
            {name ? t('phoneNav.punchTitleFor', { name }) : t('phoneNav.punchTitle')}
          </SheetTitle>
        </SheetHeader>
        <div className="mt-2 flex items-center justify-center gap-2 text-sm text-muted-foreground sm:justify-start">
          <span>{t('phoneNav.punchNotYou')}</span>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => {
              onOpenChange(false)
              onSignOut()
            }}
          >
            {tCommon('profile.signOut')}
          </Button>
        </div>
        <div className="mt-4">
          {clock && !clockError ? (
            <div className="space-y-3">
              <TodayTotals clock={clock} />
              <AttendancePunchBar
                state={clock.state}
                clockInBlockedByLeave={clock.leaveBlocksClockIn === true}
                pending={isPending}
                touchFriendly
                onPunch={(type) =>
                  punch({ type }, { onSuccess: (response) => confirmPunch(response, name), onError: (error) => toast.error(getPunchErrorMessage(error, tWorkshop('mechanic.queue.punchError'))) })
                }
              />
              <Button asChild variant="link" className="min-h-11 px-0">
                <Link to={MECHANIC_ROUTE_PATHS.times} onClick={() => onOpenChange(false)}>
                  {t('phoneNav.myTimes')}
                </Link>
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {clockError ? t('phoneNav.punchUnavailable') : t('phoneNav.punchLoading')}
            </p>
          )}
        </div>
        <Suspense fallback={null}>
          <PunchSheetAttendanceRequests />
        </Suspense>
      </SheetContent>
    </Sheet>
  )
}
