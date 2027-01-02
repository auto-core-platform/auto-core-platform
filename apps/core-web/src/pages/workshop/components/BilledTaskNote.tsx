import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import type { WorkshopInvoiceSummary } from '@/api/types'
import { Button } from '@/components/ui/button'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { formatInvoiceNumber } from '@/lib/format'

/** Why the lines and the payer of a task are fixed, in the place of "+ Position hinzufügen". */
export function BilledTaskNote({ invoice }: { invoice: WorkshopInvoiceSummary }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const text = t('taskList.billedBy', { number: formatInvoiceNumber(invoice) })
  if (!canOpenBackOfficeDetail(access)) return <p className='px-2 py-1.5 text-sm text-muted-foreground'>{text}</p>
  return (
    <Button asChild variant='link' size='sm' className='h-11 px-2 font-normal text-muted-foreground pointer-fine:h-8'>
      <Link to={`/sales/invoices/${invoice.id}`}>{text}</Link>
    </Button>
  )
}
