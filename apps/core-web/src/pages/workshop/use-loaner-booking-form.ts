import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateLoanerBooking } from '@/api/loaner-booking-update'
import { useCreateLoanerBooking, type LoanerBooking } from '@/api/loaner-vehicles'
import type { Customer } from '@/api/types'
import { getErrorMessage } from '@/lib/error-utils'
import { bookingFormError, changedBookingFields, normalizeBookingNotes } from './loaner-booking-form'
import { toLocalDateTimeInput } from './loaner-datetime'
import { readBookedPeriod, readOverlapConflict, type BookedPeriod, type OverlapConflict } from './loaner-overlap-conflict'

/** What the dialog works on: a new booking for a vehicle (with a prefilled range), or an existing reservation. */
export type LoanerBookingFormTarget =
  | { kind: 'create'; vehicleId: string | null; range?: { from: string; to: string } }
  | { kind: 'edit'; booking: LoanerBooking }

function initialRangeOf(target: LoanerBookingFormTarget) {
  if (target.kind === 'edit') {
    return { from: toLocalDateTimeInput(target.booking.plannedFrom), to: toLocalDateTimeInput(target.booking.plannedTo) }
  }
  if (target.range) return target.range
  const end = new Date()
  end.setDate(end.getDate() + 1)
  return { from: toLocalDateTimeInput(), to: toLocalDateTimeInput(end.toISOString()) }
}

/** Field state and save of the booking dialog, for creating and for changing a reserved booking. */
export function useLoanerBookingForm(target: LoanerBookingFormTarget, onDone: () => void) {
  const { t } = useTranslation('workshop')
  const createBooking = useCreateLoanerBooking()
  const updateBooking = useUpdateLoanerBooking()
  const editing = target.kind === 'edit' ? target.booking : null
  const [range, setRange] = useState(() => initialRangeOf(target))
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [workshopOrderId, setWorkshopOrderId] = useState(editing?.workshopOrderId ?? '')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [conflict, setConflict] = useState<OverlapConflict | BookedPeriod | null>(null)
  const customerId = editing?.customerId ?? customer?.id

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
    setFrom: (from: string) => edit(setRange)({ ...range, from }),
    setTo: (to: string) => edit(setRange)({ ...range, to }),
    setWorkshopOrderId: edit(setWorkshopOrderId),
    setNotes: edit(setNotes),
    save,
  }
}
