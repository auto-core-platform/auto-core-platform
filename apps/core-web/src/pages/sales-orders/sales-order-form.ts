export interface SalesOrderItemForm {
  /** Server id of the stored line, set after the first save so later saves update the same row. */
  order_item_id?: string
  catalog_item_id?: string
  description: string
  quantity: number
  unit_price: number
  /** Unset for new lines: the server applies the legal entity's default rate. */
  tax_rate?: number
}

export interface SalesOrderForm {
  customer_id: string
  notes: string
  items: SalesOrderItemForm[]
}

/** Request body of a sales order draft: the form with numeric fields normalized. */
export type SalesOrderPayload = {
  customer_id: string
  notes: string
  items: Array<{
    id?: string
    catalog_item_id?: string
    description: string
    quantity: number
    unit_price: number
    tax_rate?: number
  }>
}

export function calculateOrderTotal(items: SalesOrderItemForm[]) {
  return items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unit_price), 0)
}
