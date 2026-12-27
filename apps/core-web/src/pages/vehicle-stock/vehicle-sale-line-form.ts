import { useTranslation } from 'react-i18next'

import type { components } from '@/api/generated/openapi'
import type { VehicleSaleLine, VehicleSaleLineChange, VehicleSaleLineType } from '@/api/vehicle-stock'
import { parseLocalizedAmount } from '@/lib/euro-input'

export type LineFormValues = {
  type: VehicleSaleLineType
  description: string
  /** As typed; a comma or a point separates the decimals. */
  quantity: string
  /** The value of a number field: a plain number string, "" or unclear. */
  price: string
  targetId: string
  /** The article picked from the parts store; only an accessory takes it. */
  catalogItemId?: string
  /** AUT-4550: only registration fee and other can be money paid in the buyer's name. */
  taxRule: 'STANDARD' | 'PASS_THROUGH'
  passThroughReference: string
  passThroughConfirmed: boolean
}

export function allowsPassThrough(type: VehicleSaleLineType): boolean {
  return type === 'REGISTRATION_FEE' || type === 'OTHER'
}

/** Select value for the car of a sale without stored lines: it has no id, and a select item needs one. */
export const UNSTORED_CAR_TARGET = 'car'

/** Literal keys, so the i18n check sees every label as used. */
export function useLineTypeLabel(): (type: VehicleSaleLineType) => string {
  const { t } = useTranslation('vehicleStock')
  const labels: Record<VehicleSaleLineType, string> = {
    VEHICLE: t('sale.lines.types.VEHICLE'),
    ACCESSORY: t('sale.lines.types.ACCESSORY'),
    FITTING: t('sale.lines.types.FITTING'),
    TRANSFER: t('sale.lines.types.TRANSFER'),
    REGISTRATION_FEE: t('sale.lines.types.REGISTRATION_FEE'),
    OTHER: t('sale.lines.types.OTHER'),
    DISCOUNT: t('sale.lines.types.DISCOUNT'),
    NOVA: t('sale.lines.types.NOVA'),
  }
  return (type) => labels[type]
}

type TaxFields = Pick<
  components['schemas']['CreateVehicleSaleLineDto'],
  'tax_rule' | 'pass_through_reference' | 'pass_through_confirmed'
>

function isPassThroughChoice(values: LineFormValues): boolean {
  return allowsPassThrough(values.type) && values.taxRule === 'PASS_THROUGH'
}

/** True while money paid for the buyer lacks its receipt number or the confirmation. */
export function passThroughIncomplete(values: LineFormValues): boolean {
  return isPassThroughChoice(values) && !(values.passThroughReference.trim() && values.passThroughConfirmed)
}

/** The tax part of the request; a standard position sends it only to switch back. */
function taxFields(values: LineFormValues, line: VehicleSaleLine | null): TaxFields {
  if (isPassThroughChoice(values)) {
    return {
      tax_rule: 'PASS_THROUGH',
      pass_through_reference: values.passThroughReference.trim(),
      pass_through_confirmed: values.passThroughConfirmed,
    }
  }
  return line?.tax_rule === 'PASS_THROUGH' ? { tax_rule: 'STANDARD' } : {}
}

/** The request for the form, or null while the description, quantity or price is missing. */
export function toLineChange(values: LineFormValues, line: VehicleSaleLine | null): VehicleSaleLineChange | null {
  const description = values.description.trim()
  const price = Number(values.price)
  const discount = values.type === 'DISCOUNT'
  const quantity = discount ? 1 : parseLocalizedAmount(values.quantity.replace('.', ','), 'de') ?? 0
  if (!description || !(price > 0) || !(quantity > 0) || passThroughIncomplete(values)) return null
  const data = { description, quantity, unit_price_gross: price, ...taxFields(values, line) }
  if (line) return { type: 'update', lineId: line.id ?? '', data }
  return {
    type: 'add',
    data: {
      ...data,
      line_type: values.type as Exclude<VehicleSaleLineType, 'VEHICLE' | 'NOVA'>,
      ...(values.type === 'ACCESSORY' && values.catalogItemId ? { catalog_item_id: values.catalogItemId } : {}),
      ...(discount ? { discount_target_line_id: values.targetId === UNSTORED_CAR_TARGET ? undefined : values.targetId || undefined } : {}),
    },
  }
}
