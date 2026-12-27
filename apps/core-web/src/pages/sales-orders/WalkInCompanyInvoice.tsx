import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useUpdateSalesOrder } from '@/api/sales-orders'
import type { Customer, SalesOrder } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { flushOrderEdits } from './sales-order-edit-flush'
import { isSalesOrderEditable } from './SalesOrderLinesEditor'

/** On a stored walk-in order: move it to a customer with name and address before the invoice exists. */
export function WalkInCompanyInvoice({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const update = useUpdateSalesOrder()
  const [open, setOpen] = useState(false)

  if (!isSalesOrderEditable(order) || !canUpdateSalesOrder(access)) return null

  const move = async (customer: Customer | null) => {
    if (!customer) return
    try {
      // The lines first: a later line save would otherwise run into the newer version.
      if (!(await flushOrderEdits(order.id))) return
      await update.mutateAsync({ id: order.id, data: { customer_id: customer.id } })
    } catch (error) {
      toast.error(getPermissionAwareErrorMessage(error, t('orders.walkIn.failed')))
    }
  }

  return open ? (
    <div className="space-y-1">
      <p id="walk-in-company-label" className="text-sm font-medium">
        {t('orders.create.selectCustomer')}
      </p>
      <CustomerSearch
        labelledBy="walk-in-company-label"
        value={null}
        onChange={(customer) => void move(customer)}
        pending={update.isPending}
        initialFocus
      />
    </div>
  ) : (
    <Button type="button" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal" onClick={() => setOpen(true)} data-action-exempt="ui-state">
      {t('orders.walkIn.companyInvoice')}
    </Button>
  )
}
