import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getApiErrorBody } from '@/api/api-error'
import { useEraseCustomer } from '@/api/customer-gdpr'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { matchesCustomerName } from './erase-confirmation'
import type { StoredTyreSet } from './StoredTyreSetLinks'

/** The sets a `CUSTOMER_ERASE_TYRE_SETS_STORED` refusal names; empty for any other failure. */
const storedTyreSets = (failure: unknown) => (getApiErrorBody(failure)?.tyreSets ?? []) as StoredTyreSet[]

/** Name confirmation, the request and the API's refusals (loaner out, open reservations, stored tyre sets). */
export function useCustomerEraseForm(customerId: string, name: string, onErased: () => void) {
  const { t } = useTranslation('customers')
  const erase = useEraseCustomer(customerId)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [tyreSets, setTyreSets] = useState<StoredTyreSet[]>([])
  const [reservationsOpen, setReservationsOpen] = useState(false)
  const [cancelReservations, setCancelReservations] = useState(false)

  const blockedReason = () => {
    if (!matchesCustomerName(typed, name)) return t('gdpr.dialog.typeNameReason')
    if (reservationsOpen && !cancelReservations) return t('gdpr.dialog.confirmReservationsReason')
    return null
  }
  const reason = blockedReason()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (reason !== null || erase.isPending) return
    setError(null)
    setTyreSets([])
    try {
      const result = await erase.mutateAsync(cancelReservations ? { confirmOpenReservations: true } : {})
      toast.success(t(result.already_erased ? 'gdpr.alreadyErased' : 'gdpr.erased'))
      onErased()
    } catch (failure: unknown) {
      if (getErrorCode(failure) === 'CUSTOMER_ERASE_OPEN_RESERVATIONS') setReservationsOpen(true)
      setTyreSets(storedTyreSets(failure))
      setError(getErrorMessage(failure, t('gdpr.eraseFailed')))
    }
  }

  return {
    typed,
    setTyped,
    error,
    tyreSets,
    reason,
    pending: erase.isPending,
    reservationsOpen,
    cancelReservations,
    setCancelReservations,
    submit,
  }
}
