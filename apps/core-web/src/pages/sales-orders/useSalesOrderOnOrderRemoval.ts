import type { UseFieldArrayReturn, UseFormReturn } from 'react-hook-form'
import { useOnOrderLineRemoval } from '@/features/part-cancellations/use-on-order-line-removal'
import type { SalesOrderForm } from './sales-order-form'
import { useSalesOrderLineUndo, type SalesOrderLineUndo } from './use-sales-order-line-undo'
import { useSalesOrderLineRemoval } from './useSalesOrderLineActions'

/**
 * Line removal of the order form: a stored line that is on order asks first what should happen to the part
 * (AUT-4593); a stored order also offers "Undo" and asks before picked parts go back (AUT-3384).
 */
export function useSalesOrderOnOrderRemoval(
  orderId: string | undefined,
  form: UseFormReturn<SalesOrderForm>,
  lines: UseFieldArrayReturn<SalesOrderForm, 'items'>,
  undo?: SalesOrderLineUndo,
) {
  const onOrder = useOnOrderLineRemoval({ salesOrderId: orderId }, Boolean(orderId))
  const { remove, pickedDialog } = useSalesOrderLineUndo(form, lines, undo, onOrder)
  const removal = useSalesOrderLineRemoval(
    lines.fields,
    form.watch('items').map((item) => String(item?.description ?? '').trim()),
    remove,
  )
  return { removal, onOrderDialog: onOrder.dialog, pickedDialog }
}
