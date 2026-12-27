import { useRef, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { resolvePartsPrices, type ResolvedPartsPrice } from '@/api/parts-pricing'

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
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { formatTaxRatePercent } from '@/lib/format/display'
import { cn } from '@/lib/utils'
import { customerPriceChange, linesAfterCustomerChange, repriceablePartIds } from './sales-order-discounts'
import type { SalesOrderForm, SalesOrderItemForm } from './sales-order-form'

type Prices = ReadonlyMap<string, ResolvedPartsPrice>
type Question = { customer: Customer; prices: Prices; onCancel?: () => void }

/** One discount for every changed line and no other price: it can be named. Otherwise the text stays general. */
function sharedDiscount(items: SalesOrderItemForm[], previous: Customer | null, prices: Prices): number | null {
  const discounts = new Set<number>()
  for (const item of items) {
    const change = customerPriceChange(item, previous, prices)
    if (!change) continue
    if (change.unit_price !== Number(item.unit_price)) return null
    discounts.add(Number(change.line_discount_value))
  }
  return discounts.size === 1 ? [...discounts][0] : null
}

/**
 * AUT-3381: a customer change on a draft with stock lines asks whether their discounts follow the new customer,
 * with the server's prices for that customer (price group or fixed discount). The change is applied only after the
 * answer; "Cancel" keeps the old customer.
 */
export function useCustomerChangeDiscounts(
  form: UseFormReturn<SalesOrderForm>,
  current: Customer | null,
  onApplied: (customer: Customer | null) => void,
) {
  const { t, i18n } = useTranslation('sales')
  const [pending, setPending] = useState<Question | null>(null)
  /** Only the newest choice counts, however long its prices take. */
  const turnRef = useRef(0)
  /** True from a choice that may ask until it is applied or dropped. */
  const openRef = useRef(false)
  /** The unanswered question: Radix closes the dialog after a button click as well, so only the first answer counts. */
  const unansweredRef = useRef<Question | null>(null)

  const apply = (customer: Customer | null) => {
    openRef.current = false
    onApplied(customer)
    form.setValue('customer_id', customer?.id ?? '', { shouldDirty: true })
    form.setValue('vehicle_id', '', { shouldDirty: true })
    form.clearErrors('customer_id')
  }

  const drop = (onCancel?: () => void) => {
    openRef.current = false
    onCancel?.()
    setPending(null)
  }

  const ask = async (customer: Customer, partIds: string[], onCancel?: () => void) => {
    const turn = turnRef.current
    try {
      const resolved = await resolvePartsPrices({ customer_id: customer.id, part_ids: partIds })
      if (turn !== turnRef.current) return
      const prices = new Map(resolved.map((price) => [price.catalog_item_id, price]))
      const differs = form.getValues('items').some((item) => customerPriceChange(item, current, prices))
      if (!differs) return apply(customer)
      unansweredRef.current = { customer, prices, onCancel }
      setPending(unansweredRef.current)
    } catch (error) {
      if (turn !== turnRef.current) return
      // Without the new prices nobody could be asked, so the customer stays as it was.
      toast.error(getPermissionAwareErrorMessage(error, t('orders.discounts.failed')))
      drop(onCancel)
    }
  }

  const change = (next: Customer | null, onCancel?: () => void) => {
    turnRef.current += 1
    const partIds = next && next.id !== current?.id ? repriceablePartIds(form.getValues('items'), current) : []
    openRef.current = partIds.length > 0
    if (next && partIds.length > 0) void ask(next, partIds, onCancel)
    else apply(next)
  }

  const takeQuestion = () => {
    const question = unansweredRef.current
    unansweredRef.current = null
    return question
  }

  const answer = (choice: 'adjust' | 'keep') => {
    const question = takeQuestion()
    if (!question) return
    const items = linesAfterCustomerChange(form.getValues('items'), choice, current, question.prices)
    form.setValue('items', items, { shouldDirty: true })
    apply(question.customer)
    setPending(null)
  }

  const dismiss = () => {
    const question = takeQuestion()
    if (question) drop(question.onCancel)
  }

  const discount = pending ? sharedDiscount(form.getValues('items'), current, pending.prices) : null
  /** While true, the focus must not move on: a question may come. */
  const isAsking = () => openRef.current

  const dialog = (
    <AlertDialog open={Boolean(pending)} onOpenChange={(open) => !open && dismiss()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('orders.discounts.changeTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {discount === null
              ? t('orders.discounts.changeTextPrices')
              : t('orders.discounts.changeText', { percent: formatTaxRatePercent(discount, i18n.language) })}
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

  return { change, dialog, isAsking }
}
