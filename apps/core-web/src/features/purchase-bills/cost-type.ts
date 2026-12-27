import { useTranslation } from 'react-i18next'
import type { Vendor } from '@/api/types'

export type PurchaseCostType = NonNullable<Vendor['default_cost_type']>

/** AUT-3274: order of the selects; the API enum `PurchaseCostType`. */
export const PURCHASE_COST_TYPES = [
  'PARTS',
  'FREIGHT',
  'PACKAGING',
  'RENT',
  'ENERGY',
  'EXTERNAL_SERVICE',
  'OTHER',
] as const satisfies readonly PurchaseCostType[]

export function useCostTypeLabels(): Record<PurchaseCostType, string> {
  const { t } = useTranslation('finance')
  return {
    PARTS: t('purchaseBills.costType.PARTS'),
    FREIGHT: t('purchaseBills.costType.FREIGHT'),
    PACKAGING: t('purchaseBills.costType.PACKAGING'),
    RENT: t('purchaseBills.costType.RENT'),
    ENERGY: t('purchaseBills.costType.ENERGY'),
    EXTERNAL_SERVICE: t('purchaseBills.costType.EXTERNAL_SERVICE'),
    OTHER: t('purchaseBills.costType.OTHER'),
  }
}
