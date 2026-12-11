import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useWorkshopOrders } from '@/api/workshop'
import { useUpdateLoanerBooking } from '@/api/loaner-booking-update'
import { useCreateLoanerBooking, type LoanerBooking } from '@/api/loaner-vehicles'
import type { Customer } from '@/api/types'
import { getErrorMessage } from '@/lib/error-utils'
import { bookingFormError, changedBookingFields, normalizeBookingNotes } from './loaner-booking-form'
import { toLocalDateTimeInput, type LoanerPeriod } from './loaner-datetime'
import { useLoanerBookingPeriod } from './use-loaner-booking-period'
import { readBookedPeriod, readOverlapConflict, type BookedPeriod, type OverlapConflict } from './loaner-overlap-conflict'

/** What the dialog works on: a new booking for a vehicle (with a prefilled range), or an existing reservation. */
export type LoanerBookingFormTarget =
  | { kind: 'create'; vehicleId: string | null; range?: { from: string; to: string } }
  | { kind: 'edit'; booking: LoanerBooking }

function initialPeriodOf(target: LoanerBookingFormTarget): LoanerPeriod | undefined {
  if (target.kind === 'edit') {
    return { from: toLocalDateTimeInput(target.booking.plannedFrom), to: toLocalDateTimeInput(target.booking.plannedTo) }
  }
  return target.range
}

/** Field state and save of the booking dialog, for creating and for changing a reserved booking. */
export function useLoanerBookingForm(target: LoanerBookingFormTarget, onDone: () => void) {
  const { t } = useTranslation('workshop')
  const createBooking = useCreateLoanerBooking()
  const updateBooking = useUpdateLoanerBooking()
  const editing = target.kind === 'edit' ? target.booking : null
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [workshopOrderId, setOrderId] = useState(editing?.workshopOrderId ?? '')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [conflict, setConflict] = useState<OverlapConflict | BookedPeriod | null>(null)
  const customerId = editing?.customerId ?? customer?.id
  const { data: ordersData, isLoading: ordersLoading } = useWorkshopOrders(
    customerId ? { page: 1, pageSize: 50, filters: [{ field: 'customer_id', value: customerId }] } : undefined,
  )
  const orders = ordersData?.data ?? []
  const periodState = useLoanerBookingPeriod(orders, workshopOrderId, initialPeriodOf(target))
  const range = periodState.period

  const edit = <T,>(setter: (value: T) => void) => (value: T) => {
    setConflict(null)
    setter(value)
  }

  function problemMessage(): string | null {
    const problem = bookingFormError({
      creatingWithoutVehicle: target.kind === 'create' && !target.vehicleId,
      customerId,
      plannedFrom: range.from,
      plannedTo: range.to,
    })
    const messages = {
      noVehicle: t('loaner.toast.selectVehicleFirst'),
      noCustomer: t('loaner.toast.customerRequired'),
      badRange: t('loaner.bookingForm.invalidRange'),
    }
    return problem ? messages[problem] : null
  }

  async function persist() {
    const period = { plannedFrom: new Date(range.from).toISOString(), plannedTo: new Date(range.to).toISOString() }
    const note = normalizeBookingNotes(notes)
    if (target.kind === 'edit') {
      await updateBooking.mutateAsync({
        id: target.booking.id,
        data: changedBookingFields(target.booking, { ...period, workshopOrderId: workshopOrderId || null, notes: note }),
      })
      return t('loaner.toast.bookingUpdated')
    }
    await createBooking.mutateAsync({
      loanerVehicleId: target.vehicleId ?? '',
      customerId: customerId ?? '',
      workshopOrderId: workshopOrderId || undefined,
      ...period,
      notes: note ?? undefined,
    })
    return t('loaner.toast.bookingCreated')
  }

  async function save() {
    const message = problemMessage()
    if (message) {
      toast.error(message)
      return
    }
    try {
      toast.success(await persist())
      onDone()
    } catch (error) {
      const overlap = readOverlapConflict(error) ?? readBookedPeriod(error)
      const fallback = editing ? t('loaner.toast.saveFailed') : t('loaner.toast.bookingFailed')
      if (overlap) setConflict(overlap)
      else toast.error(getErrorMessage(error, fallback))
    }
  }

  return {
    editing,
    customerId,
    customer,
    range,
    workshopOrderId,
    notes,
    conflict,
    pending: createBooking.isPending || updateBooking.isPending,
    setCustomer: edit(setCustomer),
    orders,
    ordersLoading,
    blocked: !editing && periodState.issue === 'endInPast',
    periodState,
    setFrom: (from: string) => edit(periodState.setPeriod)({ ...range, from }),
    setTo: (to: string) => edit(periodState.setPeriod)({ ...range, to }),
    setWorkshopOrderId: (orderId: string) => {
      edit(setOrderId)(orderId)
      // A new booking takes its period from the order; a booked period is left as it is.
      if (!editing) periodState.prefillFromOrder(orderId)
    },
    setNotes: edit(setNotes),
    save,
  }
}
