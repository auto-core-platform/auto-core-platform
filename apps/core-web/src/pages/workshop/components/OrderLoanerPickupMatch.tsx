import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { useExtendLoanerBooking } from '@/api/loaner-booking-extend'
import { getLoanerBookingCustomerLabel, useLoanerBookings } from '@/api/loaner-vehicles'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { LOANER_VEHICLE_SEARCH_PARAM } from '@/features/actions/loaner-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import type {
  WorkOrderLoanerActionContext,
  WorkOrderLoanerActionDefinition,
  WorkOrderLoanerRecord,
} from '@/features/actions/work-order-loaner-actions'
import { findFollowUpBooking, loanerShortUntil, pickupDueForOrder } from '@/features/workshop/loaner-pickup'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateShort, formatDateTime } from '@/lib/format'
import {
  LoanerOverlapAlert,
  reportExtendFailure,
  type BookedPeriod,
  type OverlapConflict,
} from '../loaner-overlap-conflict'
import { toLocalDateTimeInput } from '../loaner-datetime'
import { LoanerLongPeriodConfirm } from '../LoanerLongPeriodConfirm'
import { useLoanerReturnChange } from '../use-loaner-return-change'

/** Asks once the promised pickup or the appointment of the open order changes past the end of the loaner. */
export function useOfferLoanerPickupMatch(order: WorkshopOrder, offer: () => void) {
  const due = pickupDueForOrder(order, new Date())?.toISOString() ?? null
  const short = loanerShortUntil(order) !== null
  const seen = useRef({ orderId: order.id, due })
  const offerRef = useRef(offer)
  useEffect(() => {
    offerRef.current = offer
  })
  useEffect(() => {
    const previous = seen.current
    seen.current = { orderId: order.id, due }
    if (previous.orderId === order.id && previous.due !== due && short) offerRef.current()
  }, [order.id, due, short])
}

/** Stays on the order for as long as the loaner ends before the pickup. */
export function OrderLoanerPickupNotice({
  order,
  action,
  record,
  context,
}: {
  order: WorkshopOrder
  action: WorkOrderLoanerActionDefinition
  record: WorkOrderLoanerRecord
  context: WorkOrderLoanerActionContext
}) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const until = loanerShortUntil(order)
  if (!until) return null
  return (
    <div className='flex min-w-0 flex-wrap items-center gap-2' data-testid='order-loaner-pickup-notice'>
      <p className='text-sm font-medium text-warning'>{t('orderLoaner.pickup.endsBefore')}</p>
      <RegistryActionButton
        action={action}
        record={record}
        runContext={context}
        access={access}
        label={t('orderLoaner.pickup.extendUntil', { date: formatDateShort(until) })}
        showIcon={false}
        variant='outline'
        className='min-h-11'
      />
    </div>
  )
}

const REASON_ID = 'order-loaner-pickup-reason'

/** "Extend the loaner to the pickup too?": names a follow-up booking before anything is saved. */
export function OrderLoanerPickupDialog({
  dialog,
  order,
  onClose,
}: {
  dialog: { kind: string } | null
  order: WorkshopOrder
  onClose: () => void
}) {
  const loaner = order.loanerBooking
  const until = loanerShortUntil(order)
  const open = dialog?.kind === 'matchPickup'
  return open && loaner && until ? <PickupDialogContent loaner={loaner} until={until} onClose={onClose} /> : null
}

type Loaner = NonNullable<WorkshopOrder['loanerBooking']>

function usePickupMatch(loaner: Loaner, until: string, onDone: () => void) {
  const { t } = useTranslation('workshop')
  const extend = useExtendLoanerBooking()
  const bookings = useLoanerBookings(loaner.loanerVehicleId)
  const [conflict, setConflict] = useState<OverlapConflict | BookedPeriod | null>(null)
  const followUp = findFollowUpBooking(bookings.data?.data ?? [], loaner, until)
  const change = useLoanerReturnChange(loaner, toLocalDateTimeInput(until))

  let reason: string | null
  if (bookings.isError) reason = t('orderLoaner.pickup.checkFailed')
  else if (!bookings.data) reason = t('loaner.availability.loading')
  else if (followUp) reason = t('orderLoaner.pickup.taken')
  else reason = change.blockedReason

  async function save() {
    try {
      await extend.mutateAsync({ id: loaner.id, data: { plannedTo: until, ...change.payload } })
      toast.success(t('loaner.toast.extendSuccess'))
      onDone()
    } catch (error) {
      reportExtendFailure(error, setConflict, t('loaner.toast.saveFailed'))
    }
  }

  return { followUp, reason, conflict, save, change, isPending: extend.isPending }
}

function PickupDialogContent({ loaner, until, onClose }: { loaner: Loaner; until: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const match = usePickupMatch(loaner, until, onClose)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-md' aria-describedby={undefined} data-testid='order-loaner-pickup-dialog'>
        <DialogHeader>
          <DialogTitle>{t('orderLoaner.pickup.title', { date: formatDateShort(until) })}</DialogTitle>
        </DialogHeader>
        <p className='text-base text-muted-foreground md:text-sm'>
          {t('orderLoaner.pickup.period', {
            car: loaner.displayName,
            from: formatDateTime(loaner.plannedTo),
            to: formatDateTime(until),
          })}
        </p>
        {match.followUp ? (
          <div className='space-y-1'>
            <p role='alert' className='text-base text-destructive md:text-sm'>
              {t('loaner.bookingForm.conflict', {
                customer: getLoanerBookingCustomerLabel(match.followUp),
                from: formatDateTime(match.followUp.plannedFrom),
                to: formatDateTime(match.followUp.plannedTo),
              })}
            </p>
            <Link
              to={`${APP_ROUTE_PATHS.workshopLoanerVehicles}?${LOANER_VEHICLE_SEARCH_PARAM}=${loaner.loanerVehicleId}`}
              className='inline-flex min-h-11 items-center text-base font-medium underline underline-offset-2 md:text-sm'
            >
              {t('orderLoaner.pickup.showBooking')}
            </Link>
          </div>
        ) : null}
        {match.conflict ? <LoanerOverlapAlert conflict={match.conflict} /> : null}
        {match.change.needsConfirm ? (
          <LoanerLongPeriodConfirm id='pickup-long-period' checked={match.change.confirmed} onChange={match.change.setConfirmed} />
        ) : null}
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='h-11' onClick={onClose}>
            {t('orderLoaner.pickup.keep')}
          </Button>
          <div className='flex flex-col gap-1 sm:items-end'>
            <Button
              className='h-11 px-6 text-base'
              data-action-id={ENTITY_ACTION_IDS.workOrderLoanerMatchPickup}
              onClick={match.save}
              disabled={match.reason !== null || match.isPending}
              aria-describedby={disabledReasonDescribedBy(REASON_ID, match.reason)}
            >
              {t('loaner.extend')}
            </Button>
            <DisabledReason id={REASON_ID} reason={match.reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
