import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { type HrClockResponse, useHrMeClock, usePunchClock } from '@/api/hr'
import { formatDayMinutes } from '@/components/hr/AttendanceDaySummary'
import { AttendancePunchBar } from '@/components/hr/AttendancePunchBar'
import { usePunchConfirmation } from '@/components/hr/usePunchConfirmation'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { getPunchErrorMessage } from '@/components/hr/punch-error'
import { shiftStart } from '@/components/hr/punch-today'
import { Button } from '@/components/ui/button'
import { MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatTimeInZone } from '@/lib/format'

type PhonePunchSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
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

/** The time clock of the mechanic queue in a bottom sheet: the existing punch bar, no new clock logic. */
export function PhonePunchSheet({ open, onOpenChange }: PhonePunchSheetProps) {
  const { t } = useTranslation('nav')
  const { t: tWorkshop } = useTranslation('workshop')
  const { data: clock, error: clockError } = useHrMeClock()
  const { mutate: punch, isPending } = usePunchClock()
  const confirmPunch = usePunchConfirmation(clock?.timezone)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" aria-describedby={undefined}>
        {/* Centered on a phone: as much room on the left as the close button takes on the right. */}
        <SheetHeader className="max-sm:pl-10">
          <SheetTitle>{t('phoneNav.punchTitle')}</SheetTitle>
        </SheetHeader>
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
                  punch({ type }, { onSuccess: (response) => confirmPunch(response), onError: (error) => toast.error(getPunchErrorMessage(error, tWorkshop('mechanic.queue.punchError'))) })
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
      </SheetContent>
    </Sheet>
  )
}
