import { useRef, useState } from 'react'
import { fetchAltchaChallenge, resendBookingCode, submitBookingRequest, verifyBookingRequest } from '@/api/public-online-booking'
import type { PublicBookingHold, PublicBookingProfile } from '@/api/public-online-booking'
import { i18n } from '@/lib/i18n'
import { solveAltcha } from './altcha-solver'
import { preselectedBookingTypeId } from './booking-type-preselect'
import { bookingErrorMessage, isSlotTaken } from './booking-errors'
import { EMPTY_CONTACT, firstFormIssue, isValidCode } from './booking-validation'
import type { ContactValues } from './booking-validation'
import { useBookingSlots } from './use-booking-slots'

export type BookingStage = 'form' | 'code' | 'done'

/** All state of the booking flow: type, slot, contact, then the emailed code, then the hold. */
export function useBookingFlow(slug: string, profile: PublicBookingProfile) {
  const [typeId, setTypeId] = useState<string | null>(() => preselectedBookingTypeId(window.location.search, profile))
  const [slotStart, setSlotStart] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [now, setNow] = useState(() => new Date())
  const [contact, setContact] = useState<ContactValues>(EMPTY_CONTACT)
  const [stage, setStage] = useState<BookingStage>('form')
  const [requestId, setRequestId] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [hold, setHold] = useState<PublicBookingHold | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [slotTaken, setSlotTaken] = useState(false)
  const [resent, setResent] = useState(false)
  const [resending, setResending] = useState(false)
  const keyRef = useRef<{ signature: string; key: string } | null>(null)
  const slots = useBookingSlots(slug, profile, typeId, page, now)

  const chooseType = (id: string) => {
    setTypeId(id)
    setSlotStart(null)
    setPage(0)
  }

  const idempotencyKey = (signature: string): string => {
    if (keyRef.current?.signature !== signature) keyRef.current = { signature, key: crypto.randomUUID() }
    return keyRef.current.key
  }

  const submit = async () => {
    const issue = firstFormIssue(typeId, slotStart, contact)
    if (issue) return setError(i18n.t(`workshop:publicBooking.validation.${issue}`))
    if (!typeId) return
    setBusy(true)
    setError(null)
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
      setError(bookingErrorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  const verify = async () => {
    if (!requestId || !slotStart) return setError(i18n.t('workshop:publicBooking.validation.slot'))
    if (!isValidCode(code)) return setError(i18n.t('workshop:publicBooking.validation.code'))
    setBusy(true)
    setError(null)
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
      if (isSlotTaken(caught)) {
        // The code stays valid: offer the next free slots and verify again with the new choice.
        setSlotTaken(true)
        setSlotStart(null)
        setPage(0)
        setNow(new Date())
      } else {
        setError(bookingErrorMessage(caught))
      }
    } finally {
      setBusy(false)
    }
  }

  const resendCode = async () => {
    if (!requestId) return
    setResending(true)
    setError(null)
    setResent(false)
    try {
      await resendBookingCode(slug, requestId)
      setCode('')
      setResent(true)
    } catch (caught) {
      setError(bookingErrorMessage(caught))
    } finally {
      setResending(false)
    }
  }

  /** Back to the data step: every input and the chosen slot stay, a new submit sends a code to the new address. */
  const changeEmail = () => {
    setStage('form')
    setCode('')
    setError(null)
    setResent(false)
  }

  const changePage = (delta: -1 | 1) => {
    setPage((current) => Math.max(0, current + delta))
    setSlotStart(null)
  }

  const chooseSlot = (startAt: string) => {
    setSlotStart(startAt)
    setSlotTaken(false)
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
    slotTaken,
    resent,
    resending,
    slots,
    chooseType,
    chooseSlot,
    changePage,
    setContact,
    setCode,
    submit,
    verify,
    resendCode,
    changeEmail,
  }
}
