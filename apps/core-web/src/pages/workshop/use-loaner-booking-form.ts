import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useWorkshopOrders } from '@/api/workshop'
import { useUpdateLoanerBooking } from '@/api/loaner-booking-update'
import { useCreateLoanerBooking, type LoanerBooking, type LoanerVehicle } from '@/api/loaner-vehicles'
import type { Customer } from '@/api/types'
import { getErrorMessage } from '@/lib/error-utils'
import { bookingFormError, changedBookingFields, normalizeBookingNotes } from './loaner-booking-form'
import { isEarlierReturn, isLongLoanerPeriod, toLocalDateTimeInput, type LoanerPeriod } from './loaner-datetime'
import { useLoanerBookingPeriod } from './use-loaner-booking-period'
import { useLoanerBookingRate } from './use-loaner-booking-rate'
import type { LoanerRatePayload } from './loaner-booking-rate'
import { useLoanerBookingVehicle } from './use-loaner-booking-vehicle'
import { isBookingVehicleBlocked } from './loaner-booking-vehicle'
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

function initialVehicleIdOf(target: LoanerBookingFormTarget) {
  return target.kind === 'create' ? target.vehicleId : target.booking.loanerVehicleId
}

type BookingMutations = {
  create: ReturnType<typeof useCreateLoanerBooking>['mutateAsync']
  update: ReturnType<typeof useUpdateLoanerBooking>['mutateAsync']
}

/** Sends the form: only the changed fields for a reserved booking, the full booking for a new one. Returns the success text. */
async function submitBooking({
  target,
  mutations,
  fields,
  texts,
}: {
  target: LoanerBookingFormTarget
  mutations: BookingMutations
  fields: { range: LoanerPeriod; workshopOrderId: string; notes: string; customerId: string | undefined; vehicleId: string | null; rate: LoanerRatePayload }
  texts: { updated: string; movedEarlier: string; created: string }
}) {
  const period = {
    plannedFrom: new Date(fields.range.from).toISOString(),
    plannedTo: new Date(fields.range.to).toISOString(),
  }
  const notes = normalizeBookingNotes(fields.notes)
  // Pressing "… anyway" under the shown warning is the confirmation.
  const confirmLongPeriod = isLongLoanerPeriod(fields.range.from, fields.range.to) || undefined
  if (target.kind === 'edit') {
    const next = { ...period, workshopOrderId: fields.workshopOrderId || null, notes }
    await mutations.update({ id: target.booking.id, data: { ...changedBookingFields(target.booking, next), ...fields.rate, confirmLongPeriod } })
    return isEarlierReturn(period.plannedTo, target.booking.plannedTo) ? texts.movedEarlier : texts.updated
  }
  await mutations.create({
    loanerVehicleId: fields.vehicleId ?? '',
    customerId: fields.customerId ?? '',
    workshopOrderId: fields.workshopOrderId || undefined,
    ...period,
    confirmLongPeriod,
    notes: notes ?? undefined,
    ...fields.rate,
  })
  return texts.created
}

/** The fields of the booking dialog; changing any of them clears a shown conflict. */
function useBookingFormFields(target: LoanerBookingFormTarget) {
  const editing = target.kind === 'edit' ? target.booking : null
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [workshopOrderId, setOrderId] = useState(editing?.workshopOrderId ?? '')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [conflict, setConflict] = useState<OverlapConflict | BookedPeriod | null>(null)
  const [vehicleId, setVehicleId] = useState(initialVehicleIdOf(target))
  const customerId = editing?.customerId ?? customer?.id
  const { data: ordersData, isLoading: ordersLoading } = useWorkshopOrders(
    customerId ? { page: 1, pageSize: 50, filters: [{ field: 'customer_id', value: customerId }] } : undefined,
    { enabled: Boolean(customerId) },
  )
  const orders = ordersData?.data ?? []
  const periodState = useLoanerBookingPeriod(orders, workshopOrderId, initialPeriodOf(target))
  const range = periodState.period

  const edit = <T,>(setter: (value: T) => void) => (value: T) => {
    setConflict(null)
    setter(value)
  }

  return {
    editing,
    vehicleId,
    customer,
    customerId,
    workshopOrderId,
    notes,
    conflict,
    setConflict,
    orders,
    ordersLoading,
    periodState,
    range,
    setCustomer: edit(setCustomer),
    setNotes: edit(setNotes),
    setVehicleId: edit(setVehicleId),
    setFrom: (from: string) => edit(periodState.setPeriod)({ ...range, from }),
    setTo: (to: string) => edit(periodState.setPeriod)({ ...range, to }),
    setWorkshopOrderId: (orderId: string) => {
      edit(setOrderId)(orderId)
      // A new booking takes its period from the order; a booked period is left as it is.
      if (!editing) periodState.prefillFromOrder(orderId)
    },
  }
}

/** Field state and save of the booking dialog, for creating and for changing a reserved booking. */
export function useLoanerBookingForm(target: LoanerBookingFormTarget, onDone: () => void, fleet: LoanerVehicle[]) {
  const { t } = useTranslation('workshop')
  const createBooking = useCreateLoanerBooking()
  const updateBooking = useUpdateLoanerBooking()
  const form = useBookingFormFields(target)
  const { range, customerId, setConflict } = form
  const vehicle = useLoanerBookingVehicle(form.vehicleId, range, fleet, !form.editing)

  const rate = useLoanerBookingRate(
    form.editing,
    fleet.find((entry) => entry.id === form.vehicleId),
  )

  const problemTexts = {
    badRate: t('loaner.toast.rateInvalid'),
    noRateReason: t('loaner.toast.rateReasonRequired'),
    noVehicle: t('loaner.toast.selectVehicleFirst'),
    noCustomer: t('loaner.toast.customerRequired'),
    badRange: t('loaner.bookingForm.invalidRange'),
  }
  const failureText = form.editing ? t('loaner.toast.saveFailed') : t('loaner.toast.bookingFailed')

  async function save() {
    const problem = rate.problem ?? bookingFormError({
      creatingWithoutVehicle: target.kind === 'create' && !form.vehicleId,
      customerId,
      plannedFrom: range.from,
      plannedTo: range.to,
    })
    if (problem) {
      toast.error(problemTexts[problem])
      return
    }
    try {
      toast.success(
        await submitBooking({
          target,
          mutations: { create: createBooking.mutateAsync, update: updateBooking.mutateAsync },
          fields: { range, workshopOrderId: form.workshopOrderId, notes: form.notes, customerId, vehicleId: form.vehicleId, rate: rate.payload },
          texts: { updated: t('loaner.toast.bookingUpdated'), movedEarlier: t('loaner.toast.returnMovedEarlier'), created: t('loaner.toast.bookingCreated') },
        }),
      )
      onDone()
    } catch (error) {
      const overlap = readOverlapConflict(error) ?? readBookedPeriod(error)
      setConflict(overlap)
      if (!overlap) toast.error(getErrorMessage(error, failureText))
    }
  }

  return {
    ...form,
    vehicle,
    rate,
    pending: createBooking.isPending || updateBooking.isPending,
    blocked: !form.editing && (form.periodState.issue === 'endInPast' || isBookingVehicleBlocked(vehicle.kind)),
    save,
  }
}
