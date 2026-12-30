import { useState, type ComponentProps } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { type LeaveRequest, useCancelLeave, useHrMe, useMyLeave } from '@/api/hr'
import { leaveCancelDescription, leaveCancelTitle } from '@/features/actions/hr-actions'
import { LeaveBookingSheet } from '@/components/hr/LeaveBookingSheet'
import { leaveTypeLabelKey } from '@/components/hr/leave-type'
import { LeaveReminderAlert } from '@/components/hr/LeaveReminderAlert'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/PageLoader'
import { MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { formatIsoDateOnly, formatLocalDateInZone } from '@/lib/format'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'
import { ownAverageWorkday } from '@/pages/hr/leave-employees'
import { RemainingLeaveBadge } from '@/pages/hr/RemainingLeaveBadge'
import { canCancelOwnLeave, mergeLeaveBookings, sortLeaveNewestFirst } from './mechanic-leave'

function BookingCard({
  booking,
  today,
  onCancel,
  t,
}: {
  booking: LeaveRequest
  today: string
  onCancel: (booking: LeaveRequest) => void
  t: TFunction<'hr'>
}) {
  return (
    <li className='flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4' data-testid='mechanic-leave-booking'>
      <div className='space-y-1'>
        <p className='font-medium'>
          {formatIsoDateOnly(booking.startOn)} – {formatIsoDateOnly(booking.endOn)}
        </p>
        <p className='text-sm' data-testid='mechanic-leave-type'>{t(leaveTypeLabelKey(booking.leaveType))}</p>
        {booking.note ? <p className='text-sm text-muted-foreground'>{booking.note}</p> : null}
        <StatusBadge status={booking.status} />
      </div>
      {canCancelOwnLeave(booking, today) ? (
        <Button variant='outline' className='min-h-11' onClick={() => onCancel(booking)}>
          {t('leave.cancel')}
        </Button>
      ) : null}
    </li>
  )
}

function CancelDialog({
  booking,
  employeeName,
  avgMinutesPerWorkday,
  isPending,
  onClose,
  onConfirm,
  t,
}: {
  booking: LeaveRequest | null
  employeeName: string
  avgMinutesPerWorkday: number
  isPending: boolean
  onClose: () => void
  onConfirm: (booking: LeaveRequest) => void
  t: TFunction<'hr'>
}) {
  return (
    <AlertDialog open={booking !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{leaveCancelTitle(t, booking ?? {})}</AlertDialogTitle>
          <AlertDialogDescription>
            {booking
              ? leaveCancelDescription(t, {
                  employeeName: booking.employee?.name ?? employeeName,
                  startOn: booking.startOn,
                  endOn: booking.endOn,
                  minutesCharged: booking.minutesCharged ?? 0,
                  avgMinutesPerWorkday,
                  leaveType: booking.leaveType,
                })
              : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('leave.mechanic.keep')}</AlertDialogCancel>
          <AlertDialogAction
            className='min-h-11'
            disabled={isPending}
            onClick={() => booking && onConfirm(booking)}
          >
            {t('leave.cancel')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function YearBalance({
  year,
  hrMe,
  myLeave,
  averageWorkdayMinutes,
}: {
  year: number
  averageWorkdayMinutes: number
  hrMe: ComponentProps<typeof RemainingLeaveBadge>['hrMe']
  myLeave: ComponentProps<typeof RemainingLeaveBadge>['myLeave']
}) {
  return (
    <span className='inline-flex items-center gap-1.5' data-testid={`mechanic-leave-balance-${year}`}>
      <RemainingLeaveBadge
        year={year}
        hrMe={hrMe}
        myLeave={myLeave}
        averageWorkdayMinutes={averageWorkdayMinutes}
      />
    </span>
  )
}

function LoadErrorAlert({ error, onRetry, t }: { error: unknown; onRetry: () => void; t: TFunction<'hr'> }) {
  const forbidden = getErrorStatus(error) === 403
  return (
    <Alert variant='destructive'>
      <AlertTitle>{forbidden ? t('leave.missingEmployee.title') : t('leave.mechanic.loadError')}</AlertTitle>
      <AlertDescription className='flex flex-col items-start gap-2'>
        {forbidden ? null : <span>{getErrorMessage(error, t('leave.toast.loadProfileFailed'))}</span>}
        <Button variant='outline' className='min-h-11' onClick={onRetry}>
          {t('leave.mechanic.retry')}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

function BookingList({
  bookings,
  today,
  onCancel,
  t,
}: {
  bookings: LeaveRequest[]
  today: string
  onCancel: (booking: LeaveRequest) => void
  t: TFunction<'hr'>
}) {
  if (bookings.length === 0) {
    return <p className='rounded-lg border border-dashed p-6 text-center text-muted-foreground'>{t('leave.mechanic.empty')}</p>
  }
  return (
    <ul className='space-y-3' aria-label={t('leave.mechanic.bookingsAria')}>
      {bookings.map((booking) => (
        <BookingCard key={booking.id} booking={booking} today={today} onCancel={onCancel} t={t} />
      ))}
    </ul>
  )
}

function useMechanicLeave(t: TFunction<'hr'>) {
  const hrMe = useHrMe()
  const timezone = hrMe.data?.timezone ?? 'UTC'
  const today = formatLocalDateInZone(new Date(), timezone)
  const year = Number(today.slice(0, 4))
  const myLeave = useMyLeave(year)
  const nextYearLeave = useMyLeave(year + 1)
  const cancelLeave = useCancelLeave()
  const [toCancel, setToCancel] = useState<LeaveRequest | null>(null)

  const confirmCancel = (booking: LeaveRequest) =>
    cancelLeave.mutate({ id: booking.id }, {
      onSuccess: () => {
        setToCancel(null)
        toast.success(t('leave.mechanic.cancelled'))
      },
      onError: (error) => {
        setToCancel(null)
        toast.error(getErrorMessage(error, t('leave.toast.cancelFailed')))
      },
    })
  const retry = () => {
    void hrMe.refetch()
    void myLeave.refetch()
    void nextYearLeave.refetch()
  }

  return {
    hrMe,
    myLeave,
    nextYearLeave,
    year,
    timezone,
    today,
    toCancel,
    setToCancel,
    confirmCancel,
    retry,
    isCancelling: cancelLeave.isPending,
    loadError: hrMe.error ?? myLeave.error ?? nextYearLeave.error,
    isLoading: hrMe.isLoading || myLeave.isLoading || nextYearLeave.isLoading,
    bookings: sortLeaveNewestFirst(mergeLeaveBookings(myLeave.data?.bookings, nextYearLeave.data?.bookings)),
  }
}

function MechanicLeaveContent() {
  const { t } = useTranslation('hr')
  const leave = useMechanicLeave(t)
  const { hrMe, myLeave } = leave
  const averageWorkdayMinutes = ownAverageWorkday(hrMe.data)
  const [sheetOpen, setSheetOpen] = useState(false)

  return (
    <div className='mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6'>
      <Button asChild variant='ghost' className='min-h-11 gap-2 px-2'>
        <Link to={MECHANIC_ROUTE_PATHS.queue}>
          <ArrowLeft className='h-4 w-4' aria-hidden='true' />
          {t('leave.mechanic.back')}
        </Link>
      </Button>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div>
          <h1 className='text-2xl font-semibold tracking-tight'>{t('leave.mechanic.title')}</h1>
        </div>
        <div className='flex flex-wrap items-center gap-3'>
          <YearBalance year={leave.year} hrMe={hrMe} myLeave={myLeave} averageWorkdayMinutes={averageWorkdayMinutes} />
          <YearBalance year={leave.year + 1} hrMe={hrMe} myLeave={leave.nextYearLeave} averageWorkdayMinutes={averageWorkdayMinutes} />
          <Button className='min-h-11 gap-2' disabled={!hrMe.data} onClick={() => setSheetOpen(true)}>
            <Plus className='h-4 w-4' aria-hidden='true' />
            {t('leave.mechanic.book')}
          </Button>
        </div>
      </div>

      <LeaveReminderAlert leave={myLeave.data} />

      {leave.isLoading ? (
        <PageLoader />
      ) : leave.loadError ? (
        <LoadErrorAlert error={leave.loadError} onRetry={leave.retry} t={t} />
      ) : (
        <BookingList bookings={leave.bookings} today={leave.today} onCancel={leave.setToCancel} t={t} />
      )}

      {hrMe.data ? (
        <LeaveBookingSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          employee={{ ...hrMe.data.employee, averageWorkdayMinutes }}
          employees={[]}
          timezone={leave.timezone}
        />
      ) : null}
      <CancelDialog
        booking={leave.toCancel}
        employeeName={hrMe.data?.employee.name ?? t('leave.bookingSheet.employeeFallback')}
        avgMinutesPerWorkday={hrMe.data?.averageWorkdayMinutes ?? 0}
        isPending={leave.isCancelling}
        onClose={() => leave.setToCancel(null)}
        onConfirm={leave.confirmCancel}
        t={t}
      />
    </div>
  )
}

export default function MechanicLeavePage() {
  const { status, retry } = useLazyNamespaceBundleReady(['hr'])
  if (status === 'loading') return <PageLoader />
  if (status === 'failed') return <LocaleBundleLoadFailed onRetry={retry} />
  return <MechanicLeaveContent />
}
