import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCustomer } from '@/api/customers'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import {
  eurosToCents,
  appointmentWindow,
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

type CommitmentError = 'pickupPast' | 'limitInvalid'

/** Pickup promise, callback number (prefilled from the customer) and approval limit of the intake dialog. */
export function useIntakeCommitments(customerId: string) {
  const customer = useCustomer<{ phone?: string | null }>(customerId)
  const [pickup, setPickup] = useState('')
  const [appointment, setAppointment] = useState('')
  const [edited, setEdited] = useState<{ customerId: string; value: string } | null>(null)
  // An edited number belongs to the customer it was typed for: another customer gets their own number.
  const phoneInput = edited?.customerId === customerId ? edited.value : null
  const setPhoneInput = (value: string | null) => setEdited(value === null ? null : { customerId, value })
  const [limit, setLimit] = useState('')
  const [error, setError] = useState<CommitmentError | null>(null)
  const phone = phoneInput ?? customer.data?.phone ?? ''

  /** Validated payload, or null (and an error shown) when a field is invalid. */
  const build = (now = new Date()): IntakeCommitmentPayload | null => {
    const pickupIso = pickup ? fromLocalDateTimeValue(pickup, DEFAULT_TIME_ZONE) : null
    if (pickupIso && new Date(pickupIso) < now) return fail('pickupPast')
    const appointmentIso = appointment ? fromLocalDateTimeValue(appointment, DEFAULT_TIME_ZONE) : null
    const cents = eurosToCents(limit)
    if (cents !== null && Number.isNaN(cents)) return fail('limitInvalid')
    setError(null)
    return {
      ...(appointmentIso ? appointmentWindow(appointmentIso, pickupIso) : {}),
      ...(pickupIso ? { pickupPromisedAt: pickupIso } : {}),
      ...(phone.trim() ? { callbackPhone: phone.trim() } : {}),
      ...(cents !== null ? { approvalLimitCents: cents } : {}),
    }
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
  }

  return { appointment, setAppointment, pickup, setPickup, phone, setPhoneInput, limit, setLimit, error, build, reset }
}

export type IntakeCommitments = ReturnType<typeof useIntakeCommitments>

export function IntakeCommitmentFields({ commitments }: { commitments: IntakeCommitments }) {
  const { t } = useTranslation('workshop')
  const { appointment, setAppointment, pickup, setPickup, phone, setPhoneInput, limit, setLimit, error } = commitments
  const quick = pickupQuickValues(new Date(), DEFAULT_TIME_ZONE)

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="scheduledStartAt">{t('startService.appointment.label')}</Label>
        <Input
          id="scheduledStartAt"
          type="datetime-local"
          className="min-h-11"
          value={appointment}
          onChange={(event) => setAppointment(event.target.value)}
        />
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
        <Input
          id="pickupPromisedAt"
          type="datetime-local"
          className="min-h-11"
          value={pickup}
          aria-invalid={error === 'pickupPast'}
          aria-describedby={error === 'pickupPast' ? 'pickupPromisedAt-error' : undefined}
          onChange={(event) => setPickup(event.target.value)}
        />
        {error === 'pickupPast' && (
          <span id="pickupPromisedAt-error" className="text-destructive text-xs">{t('startService.pickup.past')}</span>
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
