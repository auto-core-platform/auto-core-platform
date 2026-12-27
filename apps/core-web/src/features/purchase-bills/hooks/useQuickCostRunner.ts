import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { PurchaseBillQuickCostKey } from '@/features/actions/purchase-bill-actions'
import type { PurchaseBillFormModel } from '../form-model'
import type { BillLine } from '../types'

/** AUT-3275: freight and packaging lines carry their cost type, so they can go into the cost price. */
const QUICK_COST_OVERRIDES: Partial<Record<PurchaseBillQuickCostKey, Partial<BillLine>>> = {
  freight: { costType: 'FREIGHT' },
  packaging: { costType: 'PACKAGING' },
  depositReturn: { quantity: -1 },
}

/** A quick cost adds its line directly; the discount first asks for amount or percent (`openDiscount`). */
export function useQuickCostRunner(form: PurchaseBillFormModel, openDiscount: () => void) {
  const { t } = useTranslation('finance')
  const { addFreeTextLine } = form
  return useCallback(
    (key: PurchaseBillQuickCostKey) => {
      if (key === 'discount') {
        openDiscount()
        return
      }
      addFreeTextLine(t(`purchaseBills.form.quickCost.${key}`), QUICK_COST_OVERRIDES[key])
    },
    [addFreeTextLine, openDiscount, t],
  )
}
