import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { Customer } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { ActiveOrderRow } from './vehicle-detail-model'

type ChangeCustomerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  selected: Customer | null
  onSelect: (customer: Customer | null) => void
  onSave: () => Promise<void>
  /** Open orders of the current holder; shown as a notice when the holder would change. */
  openOrders?: ActiveOrderRow[]
  currentHolderName?: string
}

export function ChangeCustomerDialog({
  open,
  onOpenChange,
  selected,
  onSelect,
  onSave,
  openOrders = [],
  currentHolderName = '',
}: ChangeCustomerDialogProps) {
  const { t } = useTranslation('vehicles')
  const showOpenOrders = openOrders.length > 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t('detail.changeCustomerDialog.title')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <CustomerSearch value={selected} onChange={(customerValue) => onSelect(customerValue)} />
          {showOpenOrders && (
            <div role='status' className='rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning'>
              <p className='font-medium'>
                {t('detail.changeCustomerDialog.openOrders', { count: openOrders.length, name: currentHolderName })}
              </p>
              <ul className='mt-1'>
                {openOrders.map((order) => (
                  <li key={`${order.type}-${order.id}`}>
                    <Link
                      className='inline-flex min-h-11 items-center underline'
                      to={order.type === 'Service' ? `/workshop/orders/${order.id}` : `/sales-orders/${order.id}`}
                    >
                      {order.number}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter className='flex-row justify-end gap-2'>
            <Button variant='outline' onClick={() => onSelect(null)} disabled={!selected}>
              {t('detail.changeCustomerDialog.unassign')}
            </Button>
            <Button variant='outline' onClick={() => onOpenChange(false)}>
              {t('detail.changeCustomerDialog.cancel')}
            </Button>
            <Button onClick={() => void onSave()}>{t('detail.changeCustomerDialog.save')}</Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
