import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Receipt } from 'lucide-react'

import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'

/** AUT-3333: "Freie Rechnung" on the customer file, for roles that may create invoice drafts. */
export function CustomerFreeInvoiceLink({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const { freeInvoice } = createCustomerPageActions(t)
  if (!freeInvoice.isAllowed(access)) return null
  return (
    <Button variant='outline' className='max-sm:min-h-11' asChild>
      <Link data-action-id={freeInvoice.id} to={freeInvoice.href({ id: customerId })}>
        <Receipt className='mr-2 h-4 w-4' />
        {freeInvoice.label}
      </Link>
    </Button>
  )
}
