import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useExtendLoanerBooking } from '@/api/loaner-booking-extend'
import { getLoanerBookingCustomerLabel, useLoanerBooking, type LoanerBooking } from '@/api/loaner-vehicles'
import { useWorkshopOrder } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatDateTime } from '@/lib/format'
import { oneDayAfter, returnDateProblem, toLocalDateTimeInput } from './loaner-datetime'
import { LoanerLongPeriodConfirm } from './LoanerLongPeriodConfirm'
import { LoanerPickerlNotice } from './LoanerPickerlNotice'
import { useLoanerReturnChange } from './use-loaner-return-change'
import {
  LoanerOverlapAlert,
  reportExtendFailure,
  type BookedPeriod,
  type OverlapConflict,
} from './loaner-overlap-conflict'

/** New return date of a handed-over booking; start, customer and vehicle stay as they are. */
export function LoanerExtendDialog({ booking, onClose }: { booking: LoanerBooking | null; onClose: () => void }) {
  return booking ? <LoanerExtendDialogContent booking={booking} onClose={onClose} /> : null
}

function LoanerExtendDialogContent({ booking, onClose }: { booking: LoanerBooking; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const extend = useExtendLoanerBooking()
  const { data: detail } = useLoanerBooking(booking.id)
  const { data: order } = useWorkshopOrder(booking.workshopOrderId ?? '')
  const [plannedTo, setPlannedTo] = useState(() => toLocalDateTimeInput(booking.plannedTo))
  const [conflict, setConflict] = useState<OverlapConflict | BookedPeriod | null>(null)

  const change = useLoanerReturnChange(booking, plannedTo)
  const orderEnd = order?.scheduledEndAt ?? null

  function pick(date: Date) {
    setConflict(null)
    setPlannedTo(toLocalDateTimeInput(date.toISOString()))
  }

  async function save() {
    const next = new Date(plannedTo)
    const problem = returnDateProblem(plannedTo, booking.plannedFrom, Date.now())
    if (problem) {
      toast.error(t(problem))
      return
    }
    try {
      await extend.mutateAsync({ id: booking.id, data: { plannedTo: next.toISOString(), ...change.payload } })
      toast.success(t(change.texts.done))
      onClose()
    } catch (error) {
      reportExtendFailure(error, setConflict, t('loaner.toast.saveFailed'))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t(change.texts.title)}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <p className='text-base md:text-sm text-muted-foreground'>
            {t('loaner.overdueUntil', {
              customer: getLoanerBookingCustomerLabel(booking),
              date: formatDateTime(booking.plannedTo),
            })}
          </p>
          <div className='space-y-2'>
            <Label htmlFor='extend-planned-to'>{t('loaner.extendDialog.newReturn')}</Label>
            <Input
              id='extend-planned-to'
              type='datetime-local'
              className='h-12 text-lg'
              value={plannedTo}
              onChange={(event) => {
                setConflict(null)
                setPlannedTo(event.target.value)
              }}
            />
          </div>
          <DialogFooter className='flex-row flex-wrap justify-start gap-2 sm:justify-start sm:space-x-0'>
            <Button
              type='button'
              variant='outline'
              className='h-11'
              onClick={() => pick(oneDayAfter(booking.plannedTo, Date.now()))}
            >
              {t('loaner.extendDialog.plusOneDay')}
            </Button>
            {orderEnd ? (
              <Button type='button' variant='outline' className='h-11' onClick={() => pick(new Date(orderEnd))}>
                {t('loaner.extendDialog.untilOrderEnd')}
              </Button>
            ) : null}
          </DialogFooter>
          <LoanerPickerlNotice pickerl={detail?.loanerVehicle?.pickerl} from={booking.plannedFrom} to={plannedTo} handedOver />
          {conflict ? <LoanerOverlapAlert conflict={conflict} /> : null}
          {change.needsConfirm ? (
            <LoanerLongPeriodConfirm id='extend-long-period' checked={change.confirmed} onChange={change.setConfirmed} />
          ) : null}
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='h-11' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <div className='flex flex-col gap-1 sm:items-end'>
            <Button
              className='h-11 px-6 text-base'
              onClick={save}
              disabled={extend.isPending || change.blocked}
              aria-describedby={disabledReasonDescribedBy('extend-save-reason', change.blockedReason)}
            >
              {t(change.texts.button)}
            </Button>
            <DisabledReason id='extend-save-reason' reason={change.blockedReason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
