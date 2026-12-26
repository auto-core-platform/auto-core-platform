import type { CreateInvoicePayload } from '@/api/sales'
import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import { parseDiscountValue } from '@/lib/discount'

export function invoiceEditorLineToPayloadItem(
  item: Pick<
    InvoiceEditorItem,
  | 'catalog_item_id'
    | 'workshop_task_line_item_id'
    | 'description'
    | 'quantity'
    | 'unit_price'
    | 'tax_rate'
    | 'price_source'
    | 'line_discount_type'
    | 'line_discount_value'
  >,
): CreateInvoicePayload['items'][number] {
  return {
    catalogItemId: item.catalog_item_id,
    ...(item.workshop_task_line_item_id
      ? { workshopTaskLineItemId: item.workshop_task_line_item_id }
      : {}),
    description: item.description,
    quantity: item.quantity,
    unitPrice: item.unit_price,
    taxRate: item.tax_rate,
    // AUT-4354: on a priced line the server stores the discount shown here, also "none".
    ...(item.price_source
      ? {
          priceSource: item.price_source,
          lineDiscountType: item.line_discount_type ?? null,
          lineDiscountValue: item.line_discount_type ? parseDiscountValue(item.line_discount_value) : null,
        }
      : {}),
  }
}
