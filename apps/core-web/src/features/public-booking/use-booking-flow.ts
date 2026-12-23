import { useRef, useState } from 'react'
import { fetchAltchaChallenge, submitBookingRequest, verifyBookingRequest } from '@/api/public-online-booking'
import type { PublicBookingHold, PublicBookingProfile } from '@/api/public-online-booking'
import { i18n } from '@/lib/i18n'
import { solveAltcha } from './altcha-solver'
import { preselectedBookingTypeId } from './booking-type-preselect'
import { bookingErrorMessage, slotConflict, submitFailure, validationErrors } from './booking-errors'
import type { SlotConflict } from './booking-errors'
import { EMPTY_CONTACT, formIssues, isValidCode } from './booking-validation'
import type { ContactValues } from './booking-validation'
import { useBookingIssues } from './use-booking-issues'
import { useBookingSlots } from './use-booking-slots'
import { useCodeStepActions } from './use-code-step-actions'

export type BookingStage = 'form' | 'code' | 'done'

/** All state of the booking flow: type, slot, contact, then the emailed code, then the hold. */
export function useBookingFlow(slug: string, profile: PublicBookingProfile) {
  const [typeId, setTypeId] = useState<string | null>(() => preselectedBookingTypeId(window.location.search, profile))
  const [slotStart, setSlotStart] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [contact, setContact] = useState<ContactValues>(EMPTY_CONTACT)
  const [stage, setStage] = useState<BookingStage>('form')
  const [requestId, setRequestId] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const issues = useBookingIssues()
  const [hold, setHold] = useState<PublicBookingHold | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<SlotConflict | null>(null)
  const keyRef = useRef<{ signature: string; key: string } | null>(null)
  const slots = useBookingSlots(slug, profile, typeId, now)

  const codeActions = useCodeStepActions({ slug, requestId, setStage, setCode, setError })

  const chooseType = (id: string) => {
    setTypeId(id)
    setSlotStart(null)
    issues.clear('type')
  }

  const changeContact = (next: ContactValues) => {
    issues.clear(...(Object.keys(next) as (keyof ContactValues)[]).filter((key) => next[key] !== contact[key]))
    setContact(next)
  }

  const changeCode = (next: string) => {
    setCode(next)
    issues.clear('code')
  }

  /** A message for the whole step; it is brought on screen like a field error. */
  const fail = (message: string) => {
    setError(message)
    issues.show({})
  }

  const idempotencyKey = (signature: string): string => {
    if (keyRef.current?.signature !== signature) keyRef.current = { signature, key: crypto.randomUUID() }
    return keyRef.current.key
  }

  const submit = async () => {
    const invalid = formIssues(typeId, slotStart, contact)
    setError(null)
    if (invalid.length > 0) return issues.show(validationErrors(invalid))
    if (!typeId) return
    issues.reset()
    setBusy(true)
    try {
      const altcha = await solveAltcha(await fetchAltchaChallenge(slug))
      if (!altcha) throw new Error('altcha')
      const created = await submitBookingRequest(slug, {
        altcha,
        appointmentTypeId: typeId,
        customerName: contact.name.trim(),
        email: contact.email.trim(),
        plate: contact.plate.trim(),
        phone: contact.phone.trim() || undefined,
        vehicleLabel: contact.vehicleLabel.trim() || undefined,
        message: contact.message.trim() || undefined,
        locale: i18n.language === 'en' ? 'en' : 'de',
      })
      setRequestId(created.requestId)
      setStage('code')
    } catch (caught) {
      const failure = submitFailure(caught)
      setError(failure.general)
      issues.show(failure.fields)
    } finally {
      setBusy(false)
    }
  }

  const verify = async () => {
    setError(null)
    if (!requestId || !slotStart) return issues.show(validationErrors(['slot']))
    if (!isValidCode(code)) return issues.show(validationErrors(['code']))
    issues.reset()
    setBusy(true)
    try {
      setHold(
        await verifyBookingRequest(
          slug,
          requestId,
          { code, slotStartAt: slotStart },
          idempotencyKey(`${code}|${slotStart}`),
        ),
      )
      setStage('done')
    } catch (caught) {
      const lost = slotConflict(caught)
      if (lost) {
        // The code stays valid: offer the next free slots and verify again with the new choice.
        setConflict(lost)
        setSlotStart(null)
        setNow(new Date())
      } else {
        fail(bookingErrorMessage(caught))
      }
    } finally {
      setBusy(false)
    }
  }

  const chooseSlot = (startAt: string) => {
    setSlotStart(startAt)
    setConflict(null)
    issues.clear('slot')
  }

  return {
    typeId,
    slotStart,
    contact,
    stage,
    code,
    hold,
    busy,
    error,
    conflict,
    fieldErrors: issues.errors,
    attempt: issues.attempt,
    ...codeActions,
    slots,
    chooseType,
    chooseSlot,
    setContact: changeContact,
    setCode: changeCode,
    submit,
    verify,
  }
}
