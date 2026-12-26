import { useOnOrderLineRemoval } from '@/features/part-cancellations/use-on-order-line-removal'
import type { SalesOrderItemForm } from './sales-order-form'
import { useSalesOrderLineRemoval } from './useSalesOrderLineActions'

/** Line removal of the order form: a stored line that is on order asks first what should happen to the part (AUT-4593). */
export function useSalesOrderOnOrderRemoval(
  orderId: string | undefined,
  fields: Parameters<typeof useSalesOrderLineRemoval>[0],
  items: SalesOrderItemForm[],
  remove: (index: number) => void,
) {
  const onOrder = useOnOrderLineRemoval({ salesOrderId: orderId }, Boolean(orderId))
  const removal = useSalesOrderLineRemoval(
    fields,
    items.map((item) => String(item?.description ?? '').trim()),
    (index) => onOrder.remove(items[index]?.order_item_id ?? '', () => remove(index)),
  )
  return { removal, onOrderDialog: onOrder.dialog }
}
