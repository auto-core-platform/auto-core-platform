import type { CreateInvoicePayload } from '@/api/sales'
import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import { discountToSend, type DraftDiscount } from '@/lib/invoice-discount'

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
    ...(item.price_source ? { priceSource: item.price_source } : {}),
    ...lineDiscountPayload(item),
  }
}

/** AUT-4908: a draft with linked lines names the stored line each one continues, so its links stay. */
export function draftPayloadItem(
  item: Parameters<typeof invoiceEditorLineToPayloadItem>[0] & Pick<InvoiceEditorItem, 'id'>,
  hasLinkedLines: boolean,
): CreateInvoicePayload['items'][number] {
  const payload = invoiceEditorLineToPayloadItem(item)
  return hasLinkedLines && item.id ? { id: item.id, ...payload } : payload
}

/** The server stores the discount shown here, also "none"; a line that never had one keeps the stored one. */
function lineDiscountPayload(item: Pick<InvoiceEditorItem, 'price_source' | 'line_discount_type' | 'line_discount_value'>) {
  if (!item.price_source && !item.line_discount_type) return {}
  const discount = discountToSend(item.line_discount_type, item.line_discount_value)
  return discount ? { lineDiscountType: discount.type, lineDiscountValue: discount.value } : {}
}

/** AUT-3341: the discount on the whole invoice; left out while the draft never had one. */
export function globalDiscountPayload(globalDiscount: DraftDiscount | null) {
  const discount = globalDiscount ? discountToSend(globalDiscount.type, globalDiscount.value) : null
  return discount ? { globalDiscountType: discount.type, globalDiscountValue: discount.value } : {}
}
