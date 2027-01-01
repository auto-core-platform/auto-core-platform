import { useEffect } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import type { Customer } from '@/api/types'
import type { SalesOrderForm } from './sales-order-form'
import { useCustomerChangeDiscounts } from './useCustomerChangeDiscounts'
import type { useSalesOrderCreateHold } from './useSalesOrderCreateHold'
import type { CoreOrder } from './sales-order-core-lines'
import { useWalkInSaleDraft } from './useWalkInSaleDraft'

/** Choosing who the new order is for (a change may ask about discounts), and why "Done" is not available. */
export function useSalesOrderRecipient(
  form: UseFormReturn<SalesOrderForm>,
  hold: ReturnType<typeof useSalesOrderCreateHold>,
  selectedCustomer: Customer | null,
  setSelectedCustomer: (customer: Customer | null) => void,
  preselectedCustomer: Customer | undefined,
  savedOrder?: CoreOrder,
) {
  const { change: chooseCustomer, dialog: discountDialog, isAsking } = useCustomerChangeDiscounts(form, selectedCustomer, (customer) => {
    setSelectedCustomer(customer)
    hold.block.reset()
  })
  const walkIn = useWalkInSaleDraft(form.watch('items'), chooseCustomer, savedOrder)

  // The customer the page was opened for (?customerId=).
  useEffect(() => {
    if (preselectedCustomer) {
      setSelectedCustomer(preselectedCustomer)
      form.setValue('customer_id', preselectedCustomer.id, { shouldDirty: true })
    }
  }, [preselectedCustomer, form, setSelectedCustomer])

  return { chooseCustomer, discountDialog, isAskingDiscounts: isAsking, walkIn, doneReason: hold.reason ?? walkIn.reason }
}
