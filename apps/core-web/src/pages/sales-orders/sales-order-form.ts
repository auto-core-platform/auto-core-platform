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
  /** Optional vehicle of the customer; empty string means none. */
  vehicle_id: string
  notes: string
  items: SalesOrderItemForm[]
}

/** Request body of a sales order draft: the form with numeric fields normalized. */
export type SalesOrderPayload = {
  customer_id?: string
  vehicle_id?: string | null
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

/** Plate first, then make and model; empty parts are left out. */
type VehicleOption = { id: string; make?: string | null; model?: string | null; plate?: string | null }

export function vehicleOptionLabel(vehicle: VehicleOption): string {
  const makeModel = [vehicle.make, vehicle.model].filter((part) => part?.trim()).join(' ')
  const plate = vehicle.plate?.trim()
  return plate ? `${plate} · ${makeModel}` : makeModel
}
