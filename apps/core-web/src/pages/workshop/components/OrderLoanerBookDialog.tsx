import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCreateLoanerBooking, useLoanerAvailability } from '@/api/loaner-vehicles'
import { LoanerPickerlNotice } from '../LoanerPickerlNotice'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { cn } from '@/lib/utils'
import { availabilityPhase } from '../loaner-availability'
import { isLongLoanerPeriod } from '../loaner-datetime'
import { LoanerLongPeriodConfirm } from '../LoanerLongPeriodConfirm'
import { useLongPeriodConfirmation } from '../use-long-period-confirmation'
import { loanerRangeForOrder } from '../loaner-order-range'

export type OrderLoanerBookTarget = {
  orderId: string
  orderNumber: string
  customerId: string
  customerName: string
  schedule: Parameters<typeof loanerRangeForOrder>[0]
}

function toIso(value: string): string | null {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Loaner booking from the work order: customer and order are fixed, the period comes from the schedule, only free cars are offered. */
export function OrderLoanerBookDialog({ target, onClose }: { target: OrderLoanerBookTarget | null; onClose: () => void }) {
  return target ? <OrderLoanerBookDialogContent target={target} onClose={onClose} /> : null
}

/** Period, free cars of that period and the booking itself; changing the period clears the choice. */
function useOrderLoanerBooking(target: OrderLoanerBookTarget, onDone: () => void) {
  const { t } = useTranslation('workshop')
  const createBooking = useCreateLoanerBooking()
  const [range, setRange] = useState(() => loanerRangeForOrder(target.schedule))
  const [vehicleId, setVehicleId] = useState<string | null>(null)

  const fromIso = toIso(range.from)
  const toIsoValue = toIso(range.to)
  const rangeValid = fromIso !== null && toIsoValue !== null && new Date(toIsoValue) > new Date(fromIso)
  const availability = useLoanerAvailability(fromIso ?? '', toIsoValue ?? '', { enabled: rangeValid })
  const freeVehicles = useMemo(
    () => (availability.data?.data ?? []).filter((item) => item.available).map((item) => item.vehicle),
    [availability.data],
  )
  const phase = availabilityPhase({
    rangeValid,
    isError: availability.isError,
    isLoading: availability.isLoading,
    itemCount: freeVehicles.length,
  })
  const selected = freeVehicles.some((vehicle) => vehicle.id === vehicleId) ? vehicleId : null
  const long = rangeValid && isLongLoanerPeriod(range.from, range.to)
  const [longConfirmed, setLongConfirmed] = useLongPeriodConfirmation(`${range.from} ${range.to}`)
  const confirmMissing = long && !longConfirmed

  async function book() {
    if (!selected || !fromIso || !toIsoValue || confirmMissing) return
    try {
      await createBooking.mutateAsync({
        loanerVehicleId: selected,
        customerId: target.customerId,
        workshopOrderId: target.orderId,
        plannedFrom: fromIso,
        plannedTo: toIsoValue,
        confirmLongPeriod: long || undefined,
      })
      toast.success(t('loaner.toast.bookingCreated'))
      onDone()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.bookingFailed')))
      void availability.refetch()
    }
  }

  return {
    range,
    changeRange: (next: Partial<typeof range>) => {
      setVehicleId(null)
      setRange((current) => ({ ...current, ...next }))
    },
    phase,
    freeVehicles,
    selected,
    select: setVehicleId,
    book,
    canBook: Boolean(selected) && !confirmMissing && !createBooking.isPending,
    needsVehicle: !selected,
    long,
    longConfirmed,
    setLongConfirmed,
    confirmMissing,
  }
}

function FreeVehicles({
  phase,
  vehicles,
  selected,
  onSelect,
}: {
  phase: ReturnType<typeof availabilityPhase>
  vehicles: Array<{ id: string; displayName: string }>
  selected: string | null
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation('workshop')
  if (phase !== 'list') {
    const text = {
      invalid: t('loaner.availability.invalidRange'),
      error: t('loaner.availability.loadFailed'),
      loading: t('loaner.availability.loading'),
      empty: t('orderLoaner.noneFree'),
    }[phase]
    return (
      <p
        role={phase === 'error' || phase === 'invalid' ? 'alert' : 'status'}
        className='text-base text-muted-foreground md:text-sm'
      >
        {text}
      </p>
    )
  }
  return (
    <ul className='space-y-2' aria-label={t('orderLoaner.freeVehicles')}>
      {vehicles.map((vehicle) => (
        <li key={vehicle.id}>
          <button
            type='button'
            aria-pressed={vehicle.id === selected}
            onClick={() => onSelect(vehicle.id)}
            className={cn(
              'flex min-h-11 w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-base font-medium md:text-sm',
              vehicle.id === selected ? 'border-primary bg-primary/10' : 'hover:bg-muted',
            )}
          >
            {vehicle.displayName}
          </button>
        </li>
      ))}
    </ul>
  )
}

function PeriodField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className='space-y-2'>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type='datetime-local'
        className='h-12 text-base md:text-sm'
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

const BOOK_REASON_ID = 'order-loaner-book-reason'

function OrderLoanerBookDialogContent({ target, onClose }: { target: OrderLoanerBookTarget; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const booking = useOrderLoanerBooking(target, onClose)
  const confirmReason = booking.confirmMissing ? t('loaner.longPeriod.required') : null
  const reasonText = booking.needsVehicle ? t('orderLoaner.reason.select') : confirmReason

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-lg' data-testid='order-loaner-book-dialog'>
        <DialogHeader>
          <DialogTitle>{t('orderLoaner.title')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <p className='text-base md:text-sm text-muted-foreground' data-testid='order-loaner-book-summary'>
            {t('orderLoaner.summary', { customer: target.customerName, order: target.orderNumber })}
          </p>
          <div className='grid gap-4 sm:grid-cols-2'>
            <PeriodField
              id='order-loaner-from'
              label={t('loaner.plannedFrom')}
              value={booking.range.from}
              onChange={(from) => booking.changeRange({ from })}
            />
            <PeriodField
              id='order-loaner-to'
              label={t('loaner.plannedTo')}
              value={booking.range.to}
              onChange={(to) => booking.changeRange({ to })}
            />
          </div>
          {booking.long ? (
            <LoanerLongPeriodConfirm id='order-loaner-long' checked={booking.longConfirmed} onChange={booking.setLongConfirmed} />
          ) : null}
          <div className='space-y-2'>
            <p className='text-base font-medium md:text-sm'>{t('orderLoaner.freeVehicles')}</p>
            <FreeVehicles
              phase={booking.phase}
              vehicles={booking.freeVehicles}
              selected={booking.selected}
              onSelect={booking.select}
            />
          </div>
          <LoanerPickerlNotice
            pickerl={booking.freeVehicles.find((vehicle) => vehicle.id === booking.selected)?.pickerl}
            from={booking.range.from}
            to={booking.range.to}
          />
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='h-11' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <div className='flex flex-col gap-1 sm:items-end'>
            <Button className='h-11 px-6 text-base' onClick={booking.book} disabled={!booking.canBook} aria-describedby={disabledReasonDescribedBy(BOOK_REASON_ID, reasonText)}>
              {t('orderLoaner.book')}
            </Button>
            <DisabledReason id={BOOK_REASON_ID} reason={reasonText} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
