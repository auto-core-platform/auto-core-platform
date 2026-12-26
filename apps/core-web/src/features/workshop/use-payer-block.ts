import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useCustomerBlockOverrideDraft } from '@/components/customers/CustomerBlockOverrideControl'
import { getErrorBody, getErrorCode, getErrorMessage } from '@/lib/error-utils'

const PAYER_BLOCKED_CODE = 'CUSTOMER_PAYER_BLOCKED_ORDERS'

type Payer = { id: string; name: string }

/**
 * AUT-4624: the server refused the payer of an order as blocked. Holds what the user then does: choose another payer,
 * or (owner) give a reason for an exception. `resetKey` names the order or party the refusal belongs to.
 */
export function usePayerBlock(
  resetKey: string,
  /** The ordering customer, who is never offered as the other payer. */
  customerId?: string,
) {
  const [refusal, setRefusal] = useState<{ message: string; reason: string } | null>(null)
  const [otherPayer, setOtherPayer] = useState<Payer | null>(null)
  const { t } = useTranslation('workshop')
  const override = useCustomerBlockOverrideDraft()
  const [seenKey, setSeenKey] = useState(resetKey)

  const reset = () => {
    setRefusal(null)
    setOtherPayer(null)
    override.setOverrideEnabled(false)
    override.setOverrideReason('')
  }
  if (seenKey !== resetKey) {
    setSeenKey(resetKey)
    reset()
  }

  /** True when the error was the blocked payer, so the caller shows nothing else. */
  const capture = (error: unknown): boolean => {
    if (getErrorCode(error) !== PAYER_BLOCKED_CODE) return false
    const params = getErrorBody(error)?.params as { blockReason?: string } | undefined
    setRefusal({ message: getErrorMessage(error, t('orderParties.saveFailed')), reason: params?.blockReason ?? '' })
    setOtherPayer(null)
    return true
  }

  const needsException = refusal !== null && otherPayer === null

  return {
    customerId,
    refusal,
    otherPayer,
    setOtherPayer,
    override,
    capture,
    reset,
    needsException,
    /** Fields to add to the request that is sent again. */
    payload: {
      ...(otherPayer ? { billToCustomerId: otherPayer.id } : {}),
      ...override.payloadFor(needsException),
    },
  }
}

/** The payer block of an order created for a picked vehicle, dropped when the sheet or the vehicle changes. */
export function useVehiclePayerBlock(open: boolean, vehicle: { id: string; customer?: { id: string } | null } | null) {
  return usePayerBlock(`${open}:${vehicle?.id}`, vehicle?.customer?.id)
}

export type PayerBlock = ReturnType<typeof usePayerBlock>
