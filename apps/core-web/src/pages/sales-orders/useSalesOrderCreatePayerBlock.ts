import { useCallback, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { reportSaveError } from '@/hooks/useDebouncedAutoSave'
import { usePayerBlock } from '@/features/workshop/use-payer-block'
import type { Customer } from '@/api/types'
import { useDraftHold } from './useDraftHold'

/**
 * AUT-3337: the server refused the stored recipient of a new order as blocked. Like a blocked customer
 * (`useSalesOrderCreateBlock`) the draft is then not autosaved: "Done" sends it with the chosen payer or the
 * owner's exception. Another customer or car starts over.
 */
export function useSalesOrderCreatePayerBlock(customer: Customer | null, vehicleId: string) {
  const { t } = useTranslation('sales')
  const block = usePayerBlock(`${customer?.id ?? ''}:${vehicleId}`, customer?.id)
  const refused = block.refusal !== null
  const blocked = block.override.blocksSubmit(block.needsException)
  const { isHeld, releasedPayload, release, hold } = useDraftHold<typeof block.payload>({
    held: refused,
    blocked,
    payload: () => block.payload,
    decision: JSON.stringify([block.otherPayer?.id, block.override.overrideEnabled, block.override.overrideReason]),
  })

  const captureRef = useRef(block.capture)
  useLayoutEffect(() => {
    captureRef.current = block.capture
  })
  /** Stable, as the autosave is keyed on it. */
  const onSaveError = useCallback((error: unknown) => {
    if (!captureRef.current(error)) reportSaveError(error)
  }, [])

  const reason = blocked
    ? t(block.override.isOwner ? 'orders.create.payerBlock.ownerReason' : 'orders.create.payerBlock.otherReason')
    : null

  return { block, refused, reason, isHeld, payload: releasedPayload, release, hold, onSaveError }
}
