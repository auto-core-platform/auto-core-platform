import { useEffect, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'

import { useCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import type { SalesOrderForm, SalesOrderPayload } from './sales-order-form'
import { useCustomerChangeDiscounts } from './useCustomerChangeDiscounts'
import { useSalesOrderCreateHold } from './useSalesOrderCreateHold'

/** The customer of the new order: the preselected one, a change (which may ask about discounts) and the holds. */
export function useSalesOrderCreateCustomer(
  form: UseFormReturn<SalesOrderForm>,
  preselectedId: string | null,
  /** The page's form-to-request mapping; must be stable. */
  mapForm: (data: SalesOrderForm) => SalesOrderPayload,
) {
  const [selected, setSelected] = useState<Customer | null>(null)
  const { data: preselected } = useCustomer(preselectedId || '')
  const hold = useSalesOrderCreateHold(selected, form, mapForm)
  const { change, dialog } = useCustomerChangeDiscounts(form, selected, (customer) => {
    setSelected(customer)
    hold.block.reset()
  })

  useEffect(() => {
    if (preselected) {
      setSelected(preselected)
      form.setValue('customer_id', preselected.id, { shouldDirty: true })
    }
  }, [preselected, form])

  return { selected, hold, change, dialog }
}
