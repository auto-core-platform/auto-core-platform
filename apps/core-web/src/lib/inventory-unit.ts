import { useTranslation } from 'react-i18next'
import { formatNumber } from '@/lib/format'

/** Units the API accepts for catalog items (AUT-1466); `pcs` is the default. */
export const INVENTORY_UNITS = ['pcs', 'l', 'm', 'kg', 'set'] as const

export type InventoryUnit = (typeof INVENTORY_UNITS)[number]

export const DEFAULT_INVENTORY_UNIT: InventoryUnit = 'pcs'

/** Formats "quantity + unit label" (e.g. "5 l", "4 Stk."); a missing unit counts as pieces. */
export function useQuantityWithUnit() {
  const { t } = useTranslation('inventory')
  return (quantity: number, unit?: string | null): string =>
    t('unit.quantity', {
      qty: formatNumber(quantity),
      unit: t(`unit.short.${unit ?? DEFAULT_INVENTORY_UNIT}`, { defaultValue: unit ?? '' }),
    })
}
