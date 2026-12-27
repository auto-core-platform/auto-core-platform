import { useEffect, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'

import { useCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import type { SalesOrderForm } from './sales-order-form'
import { useCustomerChangeDiscounts } from './useCustomerChangeDiscounts'
import { useSalesOrderCreateBlock } from './useSalesOrderCreateBlock'

/** The customer of the new order: the preselected one, a change (which may ask about discounts) and a block. */
export function useSalesOrderCreateCustomer(form: UseFormReturn<SalesOrderForm>, preselectedId: string | null) {
  const [selected, setSelected] = useState<Customer | null>(null)
  const { data: preselected } = useCustomer(preselectedId || '')
  const block = useSalesOrderCreateBlock(selected)
  const { change, dialog } = useCustomerChangeDiscounts(form, selected, (customer) => {
    setSelected(customer)
    block.reset()
  })

  useEffect(() => {
    if (preselected) {
      setSelected(preselected)
      form.setValue('customer_id', preselected.id, { shouldDirty: true })
    }
  }, [preselected, form])

  return { selected, block, change, dialog }
}
