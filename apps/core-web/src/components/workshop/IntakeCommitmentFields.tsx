import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCustomer } from '@/api/customers'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { CallbackPhonePicks } from './CallbackPhonePicks'
import { PickupDateTimeField } from './PickupDateTimeField'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { customerPhoneNumbers, type CustomerPhoneNumber } from '@/lib/phone-digits'
import {
  eurosToCents,
  buildCommitmentPayload,
  fromLocalDateTimeValue,
  pickupQuickValues,
} from '@/features/workshop/intake-commitments'

export interface IntakeCommitmentPayload {
  pickupPromisedAt?: string
  callbackPhone?: string
  approvalLimitCents?: number
  scheduledStartAt?: string
  scheduledEndAt?: string
}

type CommitmentError = 'pickupPast' | 'pickupInvalid' | 'appointmentInvalid' | 'limitInvalid'

/** Pickup promise, callback number (prefilled from the customer) and approval limit of the intake dialog. */
// `typedPhone` is the number of a customer who does not exist yet (AUT-3928).
export function useIntakeCommitments(customerId: string, typedPhone = '') {
  const customer = useCustomer<{ phone?: string | null; phone_numbers?: CustomerPhoneNumber[] }>(customerId)
  const [pickup, setPickup] = useState('')
  const [appointment, setAppointment] = useState('')
  const [edited, setEdited] = useState<{ customerId: string; value: string } | null>(null)
  // An edited number belongs to the customer it was typed for: another customer gets their own number.
  const phoneInput = edited?.customerId === customerId ? edited.value : null
  const setPhoneInput = (value: string | null) => setEdited(value === null ? null : { customerId, value })
  const [limit, setLimit] = useState('')
  const [error, setError] = useState<CommitmentError | null>(null)
  // The date or time text of the pickup is half typed or not real: the last valid pickup must not be sent instead.
  const [pickupTextInvalid, setPickupTextInvalid] = useState(false)
  const [appointmentTextInvalid, setAppointmentTextInvalid] = useState(false)
  const [pickupTimePending, setPickupTimePending] = useState(false)
  const [appointmentTimePending, setAppointmentTimePending] = useState(false)
  const phone = phoneInput ?? customer.data?.phone ?? typedPhone
  const phoneChanged = phoneInput !== null && phoneInput !== (customer.data?.phone ?? typedPhone)
  const customerPhones = customer.data ? customerPhoneNumbers(customer.data) : []
  /** Something was typed or picked that closing the dialog would lose. */
  const changed = [phoneChanged, pickupTextInvalid, appointmentTextInvalid, pickupTimePending, appointmentTimePending, pickup, appointment, limit].some(Boolean)

  /** Validated payload, or null (and an error shown) when a field is invalid. */
  const build = (now = new Date()): IntakeCommitmentPayload | null => {
    if (pickupTextInvalid) return fail('pickupInvalid')
    if (appointmentTextInvalid) return fail('appointmentInvalid')
    const pickupIso = pickup ? fromLocalDateTimeValue(pickup, DEFAULT_TIME_ZONE) : null
    if (pickupIso && new Date(pickupIso) < now) return fail('pickupPast')
    const cents = eurosToCents(limit)
    if (cents !== null && Number.isNaN(cents)) return fail('limitInvalid')
    setError(null)
    return buildCommitmentPayload({
      pickupIso,
      appointmentIso: appointment ? fromLocalDateTimeValue(appointment, DEFAULT_TIME_ZONE) : null,
      phone,
      cents,
    })
  }

  const fail = (code: CommitmentError) => {
    setError(code)
    return null
  }

  const reset = () => {
    setPickup('')
    setAppointment('')
    setPhoneInput(null)
    setLimit('')
    setError(null)
    setPickupTextInvalid(false)
    setAppointmentTextInvalid(false)
    setPickupTimePending(false)
    setAppointmentTimePending(false)
  }

  return { appointment, setAppointment, pickup, setPickup, customerPhones, phone, setPhoneInput, limit, setLimit, error, build, reset, changed, setPickupTextInvalid, setAppointmentTextInvalid, setPickupTimePending, setAppointmentTimePending }
}

export type IntakeCommitments = ReturnType<typeof useIntakeCommitments>

export function IntakeCommitmentFields({ commitments }: { commitments: IntakeCommitments }) {
  const { t } = useTranslation('workshop')
  const { appointment, setAppointment, pickup, setPickup, customerPhones, phone, setPhoneInput, limit, setLimit, error, setPickupTextInvalid, setAppointmentTextInvalid, setPickupTimePending, setAppointmentTimePending } = commitments
  const pickupError = error === 'pickupPast' || error === 'pickupInvalid'
  const quick = pickupQuickValues(new Date(), DEFAULT_TIME_ZONE)

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="scheduledStartAt">{t('startService.appointment.label')}</Label>
        <PickupDateTimeField
          id="scheduledStartAt"
          value={appointment}
          onChange={setAppointment}
          invalid={error === 'appointmentInvalid'}
          describedBy={error === 'appointmentInvalid' ? 'scheduledStartAt-error' : undefined}
          onTextInvalidChange={setAppointmentTextInvalid}
          onPendingTimeChange={setAppointmentTimePending}
          timeLabel={t('startService.appointment.timeLabel')}
        />
        {error === 'appointmentInvalid' && (
          <span id="scheduledStartAt-error" className="text-destructive text-xs">
            {t('startService.pickup.invalid')}
          </span>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="pickupPromisedAt">{t('startService.pickup.label')}</Label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setPickup(quick.today)}>
            {t('startService.pickup.today')}
          </Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setPickup(quick.tomorrow)}>
            {t('startService.pickup.tomorrow')}
          </Button>
        </div>
        <PickupDateTimeField
          id="pickupPromisedAt"
          value={pickup}
          onChange={setPickup}
          invalid={pickupError}
          describedBy={pickupError ? 'pickupPromisedAt-error' : undefined}
          onTextInvalidChange={setPickupTextInvalid}
          onPendingTimeChange={setPickupTimePending}
        />
        {pickupError && (
          <span id="pickupPromisedAt-error" className="text-destructive text-xs">
            {t(error === 'pickupInvalid' ? 'startService.pickup.invalid' : 'startService.pickup.past')}
          </span>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="callbackPhone">{t('startService.callbackPhone')}</Label>
        <Input
          id="callbackPhone"
          type="tel"
          className="min-h-11"
          maxLength={40}
          value={phone}
          onChange={(event) => setPhoneInput(event.target.value)}
        />
        <CallbackPhonePicks phones={customerPhones} onPick={setPhoneInput} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="approvalLimit">{t('startService.approvalLimit')}</Label>
        <Input
          id="approvalLimit"
          inputMode="decimal"
          className="min-h-11"
          value={limit}
          aria-invalid={error === 'limitInvalid'}
          aria-describedby={error === 'limitInvalid' ? 'approvalLimit-error' : undefined}
          onChange={(event) => setLimit(event.target.value)}
        />
        {error === 'limitInvalid' && (
          <span id="approvalLimit-error" className="text-destructive text-xs">{t('startService.limitInvalid')}</span>
        )}
      </div>
    </>
  )
}
