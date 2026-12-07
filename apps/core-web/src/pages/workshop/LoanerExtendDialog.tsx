import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useExtendLoanerBooking } from '@/api/loaner-booking-extend'
import { getLoanerBookingCustomerLabel, type LoanerBooking } from '@/api/loaner-vehicles'
import { useWorkshopOrder } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorBody, getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { toLocalDateTimeInput } from './loaner-datetime'

const DAY_MS = 24 * 60 * 60 * 1000

type OverlapConflict = { customerLabel: string; plannedFrom: string; plannedTo: string }

function readConflict(error: unknown): OverlapConflict | null {
  const conflict = getErrorBody(error)?.conflict as Partial<OverlapConflict> | undefined
  if (!conflict?.plannedFrom || !conflict.plannedTo) return null
  return { customerLabel: conflict.customerLabel ?? '', plannedFrom: conflict.plannedFrom, plannedTo: conflict.plannedTo }
}

/** New return date of a handed-over booking; start, customer and vehicle stay as they are. */
export function LoanerExtendDialog({ booking, onClose }: { booking: LoanerBooking | null; onClose: () => void }) {
  return booking ? <LoanerExtendDialogContent booking={booking} onClose={onClose} /> : null
}

function LoanerExtendDialogContent({ booking, onClose }: { booking: LoanerBooking; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const extend = useExtendLoanerBooking()
  const { data: order } = useWorkshopOrder(booking.workshopOrderId ?? '')
  const [plannedTo, setPlannedTo] = useState(() => toLocalDateTimeInput(booking.plannedTo))
  const [conflict, setConflict] = useState<OverlapConflict | null>(null)

  const orderEnd = order?.scheduledEndAt ?? null

  function pick(date: Date) {
    setConflict(null)
    setPlannedTo(toLocalDateTimeInput(date.toISOString()))
  }

  async function save() {
    const next = new Date(plannedTo)
    if (Number.isNaN(next.getTime()) || next <= new Date(booking.plannedFrom)) {
      toast.error(t('loaner.extendDialog.invalidDate'))
      return
    }
    try {
      await extend.mutateAsync({ id: booking.id, data: { plannedTo: next.toISOString() } })
      toast.success(t('loaner.toast.extendSuccess'))
      onClose()
    } catch (error) {
      const overlap = readConflict(error)
      if (overlap) setConflict(overlap)
      else toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('loaner.extendDialog.title')}</DialogTitle>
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
              onClick={() => pick(new Date(new Date(booking.plannedTo).getTime() + DAY_MS))}
            >
              {t('loaner.extendDialog.plusOneDay')}
            </Button>
            {orderEnd ? (
              <Button type='button' variant='outline' className='h-11' onClick={() => pick(new Date(orderEnd))}>
                {t('loaner.extendDialog.untilOrderEnd')}
              </Button>
            ) : null}
          </DialogFooter>
          {conflict ? (
            <p role='alert' className='text-base md:text-sm text-destructive'>
              {t('loaner.extendDialog.conflict', {
                customer: conflict.customerLabel,
                from: formatDateTime(conflict.plannedFrom),
                to: formatDateTime(conflict.plannedTo),
              })}
            </p>
          ) : null}
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='h-11' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button className='h-11 px-6 text-base' onClick={save} disabled={extend.isPending}>
            {t('loaner.extend')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
