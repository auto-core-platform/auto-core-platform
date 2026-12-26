import type { CreateVehicleOrderInput, UpdateVehicleOrderInput, VehicleOrder } from '@/api/vehicle-orders'
import { INVALID_NUMBER } from '@/lib/number-field'

export type VehicleOrderOptionForm = { key: string; code: string; text: string; listPrice: string }

/** New or demonstrator car (the stock role it will get, not a user role). */
export const ORDER_CAR_KINDS = ['NEW', 'DEMO'] as const

export const toOrderCarKind = (value: string) => ORDER_CAR_KINDS.find((kind) => kind === value) ?? 'NEW'

export type VehicleOrderForm = {
  make: string
  model: string
  variant: string
  color: string
  interior: string
  modelYear: string
  role: 'NEW' | 'DEMO'
  listPrice: string
  expectedPrice: string
  taxBasis: 'VAT_SHOWN' | 'EU_TAX_FREE'
  vendorId: string
  supplierNumber: string
  options: VehicleOrderOptionForm[]
}

export const emptyVehicleOrderForm: VehicleOrderForm = {
  make: '',
  model: '',
  variant: '',
  color: '',
  interior: '',
  modelYear: '',
  role: 'NEW',
  listPrice: '',
  expectedPrice: '',
  taxBasis: 'VAT_SHOWN',
  vendorId: '',
  supplierNumber: '',
  options: [],
}

const text = (value: string | number | null | undefined) => (value == null ? '' : String(value))

const amount = (value: string | null | undefined) => (value == null ? '' : String(Number(value)))

export function vehicleOrderToForm(order: VehicleOrder): VehicleOrderForm {
  return {
    make: order.make,
    model: order.model,
    variant: text(order.variant),
    color: text(order.color),
    interior: text(order.interior),
    modelYear: text(order.model_year),
    role: toOrderCarKind(order.inventory_role),
    listPrice: amount(order.list_price_net),
    expectedPrice: amount(order.expected_purchase_price_net),
    taxBasis: order.expected_tax_basis === 'EU_TAX_FREE' ? 'EU_TAX_FREE' : 'VAT_SHOWN',
    vendorId: text(order.vendor_id),
    supplierNumber: text(order.supplier_order_number),
    options: order.options.map((option) => ({
      key: option.id,
      code: text(option.code),
      text: option.text,
      listPrice: amount(option.list_price_net),
    })),
  }
}

export function isValidModelYear(value: string): boolean {
  return value === '' || (/^\d{4}$/.test(value) && Number(value) >= 1900 && Number(value) <= 2100)
}

/** A row with a code or a price needs its description; only a fully empty row is left out. */
export const isMissingOptionText = (option: VehicleOrderOptionForm) =>
  !option.text.trim() && Boolean(option.code.trim() || option.listPrice)

const hasInvalidNumber = (form: VehicleOrderForm) =>
  [form.listPrice, form.expectedPrice, ...form.options.map((option) => option.listPrice)].includes(INVALID_NUMBER) ||
  !isValidModelYear(form.modelYear)

/**
 * What the form saves, or null while make, model or an option's description is missing or a number is unreadable. An
 * emptied field is sent as `null`, so it is cleared; the expected price is left out for a user who may not see it.
 */
export function vehicleOrderPayload(
  form: VehicleOrderForm,
  seesExpectedPrice: boolean,
): (CreateVehicleOrderInput & UpdateVehicleOrderInput) | null {
  if (!form.make.trim() || !form.model.trim() || hasInvalidNumber(form) || form.options.some(isMissingOptionText)) {
    return null
  }
  const price = (value: string) => (value === '' ? null : Number(value))
  return {
    make: form.make.trim(),
    model: form.model.trim(),
    variant: form.variant.trim() || null,
    color: form.color.trim() || null,
    interior: form.interior.trim() || null,
    model_year: form.modelYear ? Number(form.modelYear) : null,
    inventory_role: form.role,
    list_price_net: price(form.listPrice),
    ...(seesExpectedPrice ? { expected_purchase_price_net: price(form.expectedPrice) } : {}),
    expected_tax_basis: form.taxBasis,
    vendor_id: form.vendorId || null,
    supplier_order_number: form.supplierNumber.trim() || null,
    options: form.options
      .filter((option) => option.text.trim())
      .map((option) => ({
        code: option.code.trim() || null,
        text: option.text.trim(),
        list_price_net: price(option.listPrice),
      })),
  }
}
