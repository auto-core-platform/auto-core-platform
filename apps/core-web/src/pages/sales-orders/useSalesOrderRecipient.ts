import { useCallback, useEffect } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import type { Customer } from '@/api/types'
import type { SalesOrderForm } from './sales-order-form'
import type { useSalesOrderCreateBlock } from './useSalesOrderCreateBlock'
import { useWalkInSaleDraft } from './useWalkInSaleDraft'

/** Choosing who the new order is for, and why "Done" is not available for that choice. */
export function useSalesOrderRecipient(
  form: UseFormReturn<SalesOrderForm>,
  block: ReturnType<typeof useSalesOrderCreateBlock>,
  preselectedCustomer: Customer | undefined,
  setSelectedCustomer: (customer: Customer | null) => void,
) {
  const chooseCustomer = useCallback(
    (customer: Customer | null) => {
      setSelectedCustomer(customer)
      block.reset()
      form.setValue('customer_id', customer?.id ?? '', { shouldDirty: true })
      form.setValue('vehicle_id', '', { shouldDirty: true })
      form.clearErrors('customer_id')
    },
    [block, form, setSelectedCustomer],
  )
  const walkIn = useWalkInSaleDraft(form.watch('items'), chooseCustomer)

  // The customer the page was opened for (?customerId=).
  useEffect(() => {
    if (preselectedCustomer) {
      setSelectedCustomer(preselectedCustomer)
      form.setValue('customer_id', preselectedCustomer.id, { shouldDirty: true })
    }
  }, [preselectedCustomer, form, setSelectedCustomer])

  return { chooseCustomer, walkIn, doneReason: block.reason ?? walkIn.reason }
}
