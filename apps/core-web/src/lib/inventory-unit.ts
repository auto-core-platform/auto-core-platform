import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'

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

/** Short unit label alone ("Stk.", "l"), for pages that do not load the inventory texts; empty until they are there. */
export function useUnitLabel() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  return (unit?: string | null): string => {
    const known = INVENTORY_UNITS.find((entry) => entry === (unit ?? DEFAULT_INVENTORY_UNIT))
    return known ? t(`unit.short.${known}`, { defaultValue: '' }) : (unit ?? '')
  }
}

/** Units counted in whole pieces; mirrors `isWholeNumberUnit` of the API (imports store units as free text). */
const WHOLE_NUMBER_UNITS: ReadonlySet<string> = new Set([
  'pcs', 'pc', 'piece', 'pieces', 'stk', 'stk.', 'st', 'st.', 'stck', 'ea', 'stück', 'stueck', 'set',
])

/** Like the API, a missing unit counts as pieces; every unit not listed keeps decimals. */
export function isWholeNumberUnit(unit: string | null | undefined): boolean {
  return WHOLE_NUMBER_UNITS.has((unit ?? DEFAULT_INVENTORY_UNIT).trim().toLowerCase())
}
