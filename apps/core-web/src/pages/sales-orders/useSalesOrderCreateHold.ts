import { useCallback } from 'react'
import type { UseFormReturn } from 'react-hook-form'

import type { Customer } from '@/api/types'
import { toSalesOrderPayload, type SalesOrderForm } from './sales-order-form'
import { useSalesOrderCreateBlock } from './useSalesOrderCreateBlock'
import { useSalesOrderCreatePayerBlock } from './useSalesOrderCreatePayerBlock'

/** Both reasons to hold back a new order: a blocked customer and a blocked invoice recipient. */
export function useSalesOrderCreateHold(customer: Customer | null, form: UseFormReturn<SalesOrderForm>) {
  const vehicleId = form.watch('vehicle_id') ?? ''
  const block = useSalesOrderCreateBlock(customer)
  const payer = useSalesOrderCreatePayerBlock(customer, vehicleId)
  const { isHeld: isCustomerHeld, overridePayload } = block
  const { isHeld: isPayerHeld, payload: payerPayload } = payer

  const toPayload = useCallback(
    (data: SalesOrderForm) => ({ ...toSalesOrderPayload(data), ...overridePayload(), ...payerPayload() }),
    [overridePayload, payerPayload],
  )
  const isHeld = useCallback(() => isCustomerHeld() || isPayerHeld(), [isCustomerHeld, isPayerHeld])
  /** False while either block stands. */
  const release = () => block.release() && payer.release()
  const hold = () => {
    block.hold()
    payer.hold()
  }

  /** Held orders are only sent by "Done", so there is no retry button for them. */
  const savesByItself = block.savesByItself && !payer.refused

  return { block, payer, toPayload, isHeld, release, hold, savesByItself, reason: block.reason ?? payer.reason }
}
