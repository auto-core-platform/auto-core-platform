import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

export type PaletteContextTranslations = {
  nav: TFunction<'nav'>
  workshop: TFunction<'workshop'>
  customers: TFunction<'customers'>
  vehicles: TFunction<'vehicles'>
  finance: TFunction<'finance'>
  sales: TFunction<'sales'>
  hr: TFunction<'hr'>
  vehicleStock: TFunction<'vehicleStock'>
  inventory: TFunction<'inventory'>
}

export function usePaletteContextTranslations(): PaletteContextTranslations {
  const { t: nav } = useTranslation('nav')
  const { t: workshop } = useTranslation('workshop')
  const { t: customers } = useTranslation('customers')
  const { t: vehicles } = useInspectionTranslation('vehicles')
  const { t: finance } = useTranslation('finance')
  const { t: sales } = useTranslation('sales')
  const { t: hr } = useTranslation('hr')
  const { t: vehicleStock } = useTranslation('vehicleStock')
  const { t: inventory } = useTranslation('inventory')

  return useMemo(
    () => ({ nav, workshop, customers, vehicles, finance, sales, hr, vehicleStock, inventory }),
    [nav, workshop, customers, vehicles, finance, sales, hr, vehicleStock, inventory],
  )
}
