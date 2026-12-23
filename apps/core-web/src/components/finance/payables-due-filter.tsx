import { useTranslation } from 'react-i18next'
import { PURCHASE_INVOICE_DUE_FILTERS, type PurchaseInvoiceDueFilter } from '@/api/purchase-invoice-filters'
import { Button } from '@/components/ui/button'

function useDueLabel() {
  const { t } = useTranslation('finance')
  return (due: PurchaseInvoiceDueFilter) => {
    if (due === 'pay_week') return t('payables.filter.payWeek')
    if (due === 'overdue') return t('payables.filter.overdue')
    if (due === 'skonto') return t('payables.filter.skonto')
    return t('purchaseBills.list.summary.due_soon')
  }
}

type Props = {
  active: PurchaseInvoiceDueFilter | undefined
  onChange: (due: PurchaseInvoiceDueFilter | undefined) => void
}

/** One-tap due chips; a second tap clears. The applied value lives in the URL (`filter_due`). */
export function PayablesDueFilter({ active, onChange }: Props) {
  const { t } = useTranslation('finance')
  const dueLabel = useDueLabel()
  return (
    <div className='flex flex-wrap gap-2' role='group' aria-label={t('payables.filter.label')} data-testid='payables-due-filter'>
      {PURCHASE_INVOICE_DUE_FILTERS.map((due) => (
        <Button
          key={due}
          type='button'
          size='sm'
          variant={active === due ? 'secondary' : 'outline'}
          aria-pressed={active === due}
          onClick={() => onChange(active === due ? undefined : due)}
          className='h-11 px-3 md:h-8'
          data-testid={`payables-filter-${due}`}
        >
          {dueLabel(due)}
        </Button>
      ))}
    </div>
  )
}
