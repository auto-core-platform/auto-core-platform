import type { Invoice } from '@/api/types'
import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'

/** AUT-4354: where a stored line's price came from, and the group and rule it names under the line. */
function storedPrice({ price_source, price_group_code, price_rule_name }: Invoice['items'][number]) {
  const named = price_source !== 'MANUAL' && price_group_code
  return {
    ...(price_source ? { price_source } : {}),
    ...(named ? { price_note: { groupCode: price_group_code, ruleName: price_rule_name } } : {}),
  }
}

/** AUT-4908: core charge, deposit and old-part VAT lines, which the server owns. */
function coreColumns({ line_kind, linked_line_id, core_value_net }: Invoice['items'][number]) {
  return {
    ...(line_kind ? { line_kind } : {}),
    ...(linked_line_id ? { linked_line_id } : {}),
    ...(core_value_net == null ? {} : { core_value_net: Number(core_value_net) }),
  }
}

/** A stored draft line as the editor holds it. */
export function toEditorItem(item: Invoice['items'][number]): InvoiceEditorItem {
  return {
    tempId: item.id,
    id: item.id,
    catalog_item_id: item.catalog_item_id ?? undefined,
    sku: item.sku ?? null,
    workshop_task_line_item_id: item.workshop_task_line_item_id ?? undefined,
    description: item.description,
    quantity: Number(item.quantity),
    unit_price: Number(item.unit_price),
    tax_rate: Number(item.tax_rate),
    gross_unit_price: item.gross_unit_price == null ? null : Number(item.gross_unit_price),
    line_discount_type: item.line_discount_type ?? null,
    line_discount_value: item.line_discount_value ?? null,
    ...storedPrice(item),
    ...coreColumns(item),
  }
}
