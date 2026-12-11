import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateLoanerBooking } from '@/api/loaner-booking-update'
import { getLoanerBookingCustomerLabel, useCreateLoanerBooking, type LoanerBooking } from '@/api/loaner-vehicles'
import { useWorkshopOrders } from '@/api/workshop'
import type { Customer } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { isValidBookingRange, normalizeBookingNotes } from './loaner-booking-form'
import { toLocalDateTimeInput } from './loaner-datetime'
import { readOverlapConflict, type OverlapConflict } from './loaner-overlap-conflict'

/** What the dialog works on: a new booking for a vehicle (with a prefilled range), or an existing reservation. */
export type LoanerBookingFormTarget =
  | { kind: 'create'; vehicleId: string | null; range?: { from: string; to: string } }
  | { kind: 'edit'; booking: LoanerBooking }

function defaultRange() {
  const end = new Date()
  end.setDate(end.getDate() + 1)
  return { from: toLocalDateTimeInput(), to: toLocalDateTimeInput(end.toISOString()) }
}

/** The booking dialog: the same fields to create a booking and to change a reserved one. */
export function LoanerBookingFormDialog({
  target,
  onClose,
}: {
  target: LoanerBookingFormTarget | null
  onClose: () => void
}) {
  return target ? <LoanerBookingFormContent target={target} onClose={onClose} /> : null
}

function LoanerBookingFormContent({ target, onClose }: { target: LoanerBookingFormTarget; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const createBooking = useCreateLoanerBooking()
  const updateBooking = useUpdateLoanerBooking()
  const editing = target.kind === 'edit' ? target.booking : null
  const initialRange =
    target.kind === 'edit'
      ? { from: toLocalDateTimeInput(target.booking.plannedFrom), to: toLocalDateTimeInput(target.booking.plannedTo) }
      : (target.range ?? defaultRange())

  const [customer, setCustomer] = useState<Customer | null>(null)
  const [workshopOrderId, setWorkshopOrderId] = useState(editing?.workshopOrderId ?? '')
  const [plannedFrom, setPlannedFrom] = useState(initialRange.from)
  const [plannedTo, setPlannedTo] = useState(initialRange.to)
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [conflict, setConflict] = useState<OverlapConflict | null>(null)

  const customerId = editing?.customerId ?? customer?.id
  const { data: ordersData, isLoading: ordersLoading } = useWorkshopOrders(
    customerId ? { page: 1, pageSize: 50, filters: [{ field: 'customer_id', value: customerId }] } : undefined,
  )
  const orders = ordersData?.data ?? []
  const linkedOrderMissing =
    editing?.workshopOrderId && !orders.some((order) => order.id === editing.workshopOrderId)
      ? { id: editing.workshopOrderId, label: editing.workshopOrder?.orderNumber ?? editing.workshopOrderId }
      : null
  const pending = createBooking.isPending || updateBooking.isPending

  function touch<T>(setter: (value: T) => void) {
    return (value: T) => {
      setConflict(null)
      setter(value)
    }
  }

  async function submit() {
    if (target.kind === 'create' && !target.vehicleId) {
      toast.error(t('loaner.toast.selectVehicleFirst'))
      return
    }
    if (!customerId) {
      toast.error(t('loaner.toast.customerRequired'))
      return
    }
    if (!isValidBookingRange(plannedFrom, plannedTo)) {
      toast.error(t('loaner.bookingForm.invalidRange'))
      return
    }
    const range = { plannedFrom: new Date(plannedFrom).toISOString(), plannedTo: new Date(plannedTo).toISOString() }
    try {
      if (target.kind === 'edit') {
        await updateBooking.mutateAsync({
          id: target.booking.id,
          data: { ...range, workshopOrderId: workshopOrderId || null, notes: normalizeBookingNotes(notes) },
        })
        toast.success(t('loaner.toast.bookingUpdated'))
      } else {
        await createBooking.mutateAsync({
          loanerVehicleId: target.vehicleId ?? '',
          customerId,
          workshopOrderId: workshopOrderId || undefined,
          ...range,
          notes: normalizeBookingNotes(notes) ?? undefined,
        })
        toast.success(t('loaner.toast.bookingCreated'))
      }
      onClose()
    } catch (error) {
      const overlap = readOverlapConflict(error)
      if (overlap) setConflict(overlap)
      else toast.error(getErrorMessage(error, editing ? t('loaner.toast.saveFailed') : t('loaner.toast.bookingFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto'>
        <DialogHeader>
          <DialogTitle>{editing ? t('loaner.editBookingTitle') : t('loaner.newBookingTitle')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <div className='space-y-2'>
            <Label>{t('loaner.customer')}</Label>
            {editing ? (
              <p className='text-base font-medium md:text-sm'>{getLoanerBookingCustomerLabel(editing)}</p>
            ) : (
              <CustomerSearch value={customer} onChange={touch(setCustomer)} />
            )}
          </div>
          <div className='space-y-2'>
            <Label htmlFor='booking-order-id'>{t('loaner.workshopOrderOptional')}</Label>
            <Select
              value={workshopOrderId || 'none'}
              onValueChange={(value) => touch(setWorkshopOrderId)(value === 'none' ? '' : value)}
              disabled={!customerId}
            >
              <SelectTrigger id='booking-order-id' className='h-11'>
                <SelectValue placeholder={t('loaner.selectOrder')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='none'>{t('loaner.noOrder')}</SelectItem>
                {linkedOrderMissing ? (
                  <SelectItem value={linkedOrderMissing.id}>{linkedOrderMissing.label}</SelectItem>
                ) : null}
                {orders.map((order) => (
                  <SelectItem key={order.id} value={order.id}>
                    {order.order_number ?? order.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {customerId && !ordersLoading && orders.length === 0 ? (
              <p className='text-xs text-muted-foreground'>{t('loaner.noOpenOrders')}</p>
            ) : null}
          </div>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-2'>
              <Label htmlFor='booking-from'>{t('loaner.plannedFrom')}</Label>
              <Input
                id='booking-from'
                type='datetime-local'
                className='h-11'
                value={plannedFrom}
                onChange={(event) => touch(setPlannedFrom)(event.target.value)}
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='booking-to'>{t('loaner.plannedTo')}</Label>
              <Input
                id='booking-to'
                type='datetime-local'
                className='h-11'
                value={plannedTo}
                onChange={(event) => touch(setPlannedTo)(event.target.value)}
              />
            </div>
          </div>
          <div className='space-y-2'>
            <Label htmlFor='booking-notes'>{t('loaner.note.field')}</Label>
            <textarea
              id='booking-notes'
              className='flex min-h-[88px] w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm'
              placeholder={t('loaner.note.placeholder')}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          {conflict ? (
            <p role='alert' className='text-base text-destructive md:text-sm'>
              {t('loaner.bookingForm.conflict', {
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
          <Button className='h-11 px-6' onClick={submit} disabled={pending}>
            {editing ? t('actions.save') : t('loaner.createBooking')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
