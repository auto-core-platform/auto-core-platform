import { calculateDiscountAmount, parseDiscountValue } from '@/lib/discount'
import type { DiscountType } from '@/api/types'
import type { components } from '@/api/generated/openapi'
import { coreInputsToForm, isInvalidDeposit } from './sales-order-core-lines'

type PriceSource = components['schemas']['PriceSource']

export interface SalesOrderItemForm {
  /** Server id of the stored line, set after the first save so later saves update the same row. */
  order_item_id?: string
  catalog_item_id?: string
  /** AUT-4369: labor line, quantity is hours. */
  is_labor?: boolean
  description: string
  quantity: number
  unit_price: number
  /** Unset for new lines: the server applies the legal entity's default rate. */
  tax_rate?: number
  /** Line discount: percent or flat amount. An empty value means no discount. */
  line_discount_type?: DiscountType
  line_discount_value?: number | string | null
  /** AUT-4354: set on picked parts so the server prices them; `MANUAL` once price or discount is typed over. */
  price_source?: PriceSource
  /** AUT-4908, DE battery: old batteries returned; unset while not answered. */
  returned_core_quantity?: number
  /** AUT-4908, exchange part: the old part came back at once. */
  core_charge_removed?: boolean
  /** AUT-4908, AT battery: typed deposit per unit, net; '' removes it. */
  deposit_unit_net?: number | ''
}

export interface SalesOrderForm {
  customer_id: string
  /** Optional vehicle of the customer; empty string means none. */
  vehicle_id: string
  notes: string
  /** AUT-4910: only on the new-order page; the stored order saves its number on its own. */
  payer_order_number?: string
  items: SalesOrderItemForm[]
  /** Set only for a new quote (`YYYY-MM-DD`). */
  quote_valid_until?: string
}

/** Request body of a sales order draft: the form with numeric fields normalized. */
export type SalesOrderPayload = {
  customer_id?: string
  vehicle_id?: string | null
  notes?: string
  payerOrderNumber?: string | null
  quote_valid_until?: string
  items: Array<{
    id?: string
    catalog_item_id?: string
    is_labor?: boolean
    description: string
    quantity: number
    unit_price: number
    tax_rate?: number
    line_discount_type?: DiscountType
    line_discount_value?: number
    price_source?: PriceSource
    returned_core_quantity?: number
    core_charge_removed?: boolean
    deposit_unit_net?: number | null
  }>
}

/** Sent rows read back as form rows: a removed deposit is an empty field again. */
export const sentRowsToForm = (rows: SalesOrderPayload['items']) =>
  rows.map(({ id, deposit_unit_net, ...row }): SalesOrderItemForm => ({
    ...row,
    ...(deposit_unit_net === undefined ? {} : { deposit_unit_net: deposit_unit_net ?? '' }),
    order_item_id: id,
  }))

/** A line without a discount: the type the select shows ("%"), so typing a value is enough. */
export const EMPTY_LINE_DISCOUNT = { line_discount_type: 'PERCENTAGE', line_discount_value: '' } as const

const roundCents = (value: number) => Math.round(value * 100) / 100

/** Line value at list price, before the line discount. */
export function lineGrossAmount(item: SalesOrderItemForm) {
  // A line with unreadable input (NaN) counts as 0 until it is fixed.
  return Number(item.quantity) * Number(item.unit_price) || 0
}

/** Discount of one line in money, rounded to cents like the API. */
export function lineDiscountAmount(item: SalesOrderItemForm) {
  const value = parseDiscountValue(item.line_discount_value)
  return roundCents(calculateDiscountAmount(lineGrossAmount(item), item.line_discount_type, value))
}

export function lineNetAmount(item: SalesOrderItemForm) {
  return lineGrossAmount(item) - (hasInvalidDiscount(item) ? 0 : lineDiscountAmount(item))
}

type GrossPricedLine = { id: string; unit_price: string; tax_rate: number; gross_unit_price?: string | null }

/** The gross price of a form line, while it still carries the stored price and rate that price belongs to. */
export function lineAtGross(item: SalesOrderItemForm, stored: readonly GrossPricedLine[]) {
  const line = stored.find((candidate) => candidate.id === item.order_item_id)
  if (!line?.gross_unit_price) return undefined
  if (Number(line.unit_price) !== Number(item.unit_price) || Number(line.tax_rate) !== Number(item.tax_rate)) return undefined
  return { quantity: Number(item.quantity), unitPrice: Number(item.unit_price), grossUnitPrice: Number(line.gross_unit_price) }
}

/** The discount fields as sent to the API: both set, or both omitted when no value is entered. */
export function lineDiscountPayload(item: SalesOrderItemForm) {
  const value = parseDiscountValue(item.line_discount_value)
  if (!item.line_discount_type || value === null) return {}
  return { line_discount_type: item.line_discount_type, line_discount_value: value }
}

export function calculateOrderSubtotal(items: SalesOrderItemForm[]) {
  return items.reduce((sum, item) => sum + lineGrossAmount(item), 0)
}

export function calculateOrderDiscount(items: SalesOrderItemForm[]) {
  return items.reduce((sum, item) => sum + (hasInvalidDiscount(item) ? 0 : lineDiscountAmount(item)), 0)
}

export function calculateOrderTotal(items: SalesOrderItemForm[]) {
  return items.reduce((sum, item) => sum + lineNetAmount(item), 0)
}

export type SalesOrderLineErrorKey =
  | 'descriptionRequired'
  | 'quantityPositive'
  | 'priceNegative'
  | 'discountInvalid'
  | 'depositInvalid'

export interface SalesOrderLineErrors {
  description?: SalesOrderLineErrorKey
  quantity?: SalesOrderLineErrorKey
  unit_price?: SalesOrderLineErrorKey
  discount?: SalesOrderLineErrorKey
  deposit?: SalesOrderLineErrorKey
}

/** Mirrors the API: value above 0; percent up to 100; flat amount up to the line value. */
function hasInvalidDiscount(item: SalesOrderItemForm): boolean {
  const raw = item.line_discount_value
  if (raw === null || raw === undefined || String(raw).trim() === '') return false
  const value = parseDiscountValue(raw)
  if (value === null || value <= 0 || !item.line_discount_type) return true
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) return true
  return item.line_discount_type === 'PERCENTAGE' ? value > 100 : value > lineGrossAmount(item)
}

/** Mirrors the API rules: description not blank, quantity > 0, unit price >= 0, discount within bounds. */
export function getLineErrors(item: SalesOrderItemForm): SalesOrderLineErrors {
  const errors: SalesOrderLineErrors = {}
  if (String(item.description ?? '').trim() === '') errors.description = 'descriptionRequired'
  const quantity = Number(item.quantity)
  if (!Number.isFinite(quantity) || quantity <= 0) errors.quantity = 'quantityPositive'
  const price = Number(item.unit_price)
  if (!Number.isFinite(price) || price < 0) errors.unit_price = 'priceNegative'
  if (hasInvalidDiscount(item)) errors.discount = 'discountInvalid'
  if (isInvalidDeposit(item)) errors.deposit = 'depositInvalid'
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
    is_labor?: boolean
    description: string
    quantity: number | string
    unit_price: number | string
    tax_rate?: number | string | null
    line_discount_type?: DiscountType | null
    line_discount_value?: number | string | null
    linked_line_id?: string | null
    returned_core_quantity?: number | string | null
    core_charge_removed?: boolean
    deposit_unit_net?: number | string | null
  }>,
): SalesOrderItemForm[] {
  // Linked lines are the server's own: they are shown below their part, never edited as rows.
  return items.filter((item) => !item.linked_line_id).map((item) => ({
    order_item_id: item.id,
    ...(item.catalog_item_id ? { catalog_item_id: item.catalog_item_id } : {}),
    ...(item.is_labor ? { is_labor: true } : {}),
    description: item.description,
    quantity: Number(item.quantity),
    unit_price: Number(item.unit_price),
    ...(item.tax_rate == null ? {} : { tax_rate: Number(item.tax_rate) }),
    // A stored discount has to reach the form, otherwise the next save would clear it.
    ...(item.line_discount_type && item.line_discount_value != null && String(item.line_discount_value).trim() !== ''
      ? { line_discount_type: item.line_discount_type, line_discount_value: item.line_discount_value }
      : EMPTY_LINE_DISCOUNT),
    ...coreInputsToForm(item),
  }))
}

/** Select value for "no vehicle" (the select allows no empty string). */
export const NO_VEHICLE = '_none'

/** Plate first, then make and model; empty parts are left out. */
type VehicleOption = { id: string; make?: string | null; model?: string | null; plate?: string | null }

export function vehicleOptionLabel(vehicle: VehicleOption): string {
  const makeModel = [vehicle.make, vehicle.model].filter((part) => part?.trim()).join(' ')
  const plate = vehicle.plate?.trim()
  return plate ? `${plate} · ${makeModel}` : makeModel
}
