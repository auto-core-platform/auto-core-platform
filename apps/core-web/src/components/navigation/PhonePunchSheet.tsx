import { Suspense } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'

import { useHrMeClock, usePunchClock } from '@/api/hr'
import { AttendancePunchBar } from '@/components/hr/AttendancePunchBar'
import { usePunchConfirmation } from '@/components/hr/usePunchConfirmation'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { getPunchErrorMessage } from '@/components/hr/punch-error'
import { lazyWithRetry } from '@/lib/lazyWithRetry'

// The sheet is part of the app shell: the request list and its dialog load when it opens, not at startup.
const PunchSheetAttendanceRequests = lazyWithRetry(() =>
  import('@/components/hr/MyAttendanceRequests').then((m) => ({ default: m.PunchSheetAttendanceRequests })),
)

type PhonePunchSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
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
      <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
        {/* Centered on a phone: as much room on the left as the close button takes on the right. */}
        <SheetHeader className="max-sm:pl-10">
          <SheetTitle>{t('phoneNav.punchTitle')}</SheetTitle>
        </SheetHeader>
        <div className="mt-4">
          {clock && !clockError ? (
            <AttendancePunchBar
              state={clock.state}
              clockInBlockedByLeave={clock.leaveBlocksClockIn === true}
              pending={isPending}
              touchFriendly
              onPunch={(type) =>
                punch({ type }, { onSuccess: (response) => confirmPunch(response), onError: (error) => toast.error(getPunchErrorMessage(error, tWorkshop('mechanic.queue.punchError'))) })
              }
            />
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
