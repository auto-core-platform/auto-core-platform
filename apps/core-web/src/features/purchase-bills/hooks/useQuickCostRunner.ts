import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { PurchaseBillQuickCostKey } from '@/features/actions/purchase-bill-actions'
import type { PurchaseBillFormModel } from '../form-model'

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
      const overrides = key === 'depositReturn' ? { quantity: -1 } : undefined
      addFreeTextLine(t(`purchaseBills.form.quickCost.${key}`), overrides)
    },
    [addFreeTextLine, openDiscount, t],
  )
}
