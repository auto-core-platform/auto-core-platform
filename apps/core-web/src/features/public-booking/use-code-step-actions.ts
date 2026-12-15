import { useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { resendBookingCode } from '@/api/public-online-booking'
import { bookingErrorMessage } from './booking-errors'

import type { BookingStage } from './use-booking-flow'

type CodeStepDeps = {
  slug: string
  requestId: string | null
  setStage: Dispatch<SetStateAction<BookingStage>>
  setCode: Dispatch<SetStateAction<string>>
  setError: Dispatch<SetStateAction<string | null>>
}

/** The two ways out of the code step (AUT-2331): a new code for the same request, or back to the data. */
export function useCodeStepActions({ slug, requestId, setStage, setCode, setError }: CodeStepDeps) {
  const [resent, setResent] = useState(false)
  const [resending, setResending] = useState(false)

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

  /** Every input and the chosen slot stay; a new submit sends a code to the new address. */
  const changeEmail = () => {
    setStage('form')
    setCode('')
    setError(null)
    setResent(false)
  }

  return { resent, resending, resendCode, changeEmail }
}
