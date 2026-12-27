import { useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import type { Customer } from '@/api/types'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { customerPartsDiscount, linesAfterCustomerChange, needsDiscountQuestion } from './sales-order-discounts'
import type { SalesOrderForm } from './sales-order-form'

/**
 * AUT-3381: a customer change on a draft with stock lines asks whether their discounts follow the new customer.
 * The change is applied only after the answer; "Cancel" keeps the old customer.
 */
export function useCustomerChangeDiscounts(
  form: UseFormReturn<SalesOrderForm>,
  current: Customer | null,
  onApplied: (customer: Customer | null) => void,
) {
  const { t } = useTranslation('sales')
  const [pending, setPending] = useState<Customer | null>(null)

  const apply = (customer: Customer | null) => {
    onApplied(customer)
    form.setValue('customer_id', customer?.id ?? '', { shouldDirty: true })
    form.setValue('vehicle_id', '', { shouldDirty: true })
    form.clearErrors('customer_id')
  }

  const change = (next: Customer | null) => {
    if (needsDiscountQuestion(form.getValues('items'), current, next)) setPending(next)
    else apply(next)
  }

  const answer = (choice: 'adjust' | 'keep') => {
    if (!pending) return
    form.setValue('items', linesAfterCustomerChange(form.getValues('items'), choice, pending), { shouldDirty: true })
    apply(pending)
    setPending(null)
  }

  const dialog = (
    <AlertDialog open={Boolean(pending)} onOpenChange={(open) => !open && setPending(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('orders.discounts.changeTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('orders.discounts.changeText', { percent: customerPartsDiscount(pending) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel className="min-h-11">{t('shared.cancel')}</AlertDialogCancel>
          <AlertDialogAction className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 text-foreground hover:text-accent-foreground')} onClick={() => answer('keep')}>
            {t('orders.discounts.keep')}
          </AlertDialogAction>
          <AlertDialogAction className="min-h-11" onClick={() => answer('adjust')}>
            {t('orders.discounts.adjust')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return { change, dialog }
}
