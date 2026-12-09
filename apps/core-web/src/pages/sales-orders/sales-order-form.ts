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
  customer_id?: string
  notes?: string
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

export type SalesOrderLineErrorKey = 'descriptionRequired' | 'quantityPositive' | 'priceNegative'

export interface SalesOrderLineErrors {
  description?: SalesOrderLineErrorKey
  quantity?: SalesOrderLineErrorKey
  unit_price?: SalesOrderLineErrorKey
}

/** Mirrors the API rules: description not blank, quantity > 0, unit price >= 0. */
export function getLineErrors(item: SalesOrderItemForm): SalesOrderLineErrors {
  const errors: SalesOrderLineErrors = {}
  if (String(item.description ?? '').trim() === '') errors.description = 'descriptionRequired'
  const quantity = Number(item.quantity)
  if (!Number.isFinite(quantity) || quantity <= 0) errors.quantity = 'quantityPositive'
  const price = Number(item.unit_price)
  if (!Number.isFinite(price) || price < 0) errors.unit_price = 'priceNegative'
  return errors
}

export function hasInvalidLines(items: SalesOrderItemForm[]): boolean {
  return items.some((item) => Object.keys(getLineErrors(item)).length > 0)
}

/** Form rows of a stored order: every row keeps its server id so autosave updates it in place. */
export function orderItemsToForm(
  items: Array<{
    id: string
    catalog_item_id?: string | null
    description: string
    quantity: number | string
    unit_price: number | string
    tax_rate?: number | string | null
  }>,
): SalesOrderItemForm[] {
  return items.map((item) => ({
    order_item_id: item.id,
    ...(item.catalog_item_id ? { catalog_item_id: item.catalog_item_id } : {}),
    description: item.description,
    quantity: Number(item.quantity),
    unit_price: Number(item.unit_price),
    ...(item.tax_rate == null ? {} : { tax_rate: Number(item.tax_rate) }),
  }))
}

/** Request lines of the form rows: server ids as `id`, numeric fields normalized. */
export function toPayloadItems(items: SalesOrderItemForm[]): SalesOrderPayload['items'] {
  return items.map(({ order_item_id, ...item }) => ({
    ...item,
    ...(order_item_id ? { id: order_item_id } : {}),
    quantity: Number(item.quantity),
    unit_price: Number(item.unit_price),
    ...(item.tax_rate === undefined ? {} : { tax_rate: Number(item.tax_rate) }),
  }))
}

/** Detail-page save body: lines only, so a stale form never overwrites customer or notes edited elsewhere. */
export function toItemsPayload(data: SalesOrderForm): SalesOrderPayload {
  return { items: toPayloadItems(data.items) }
}
