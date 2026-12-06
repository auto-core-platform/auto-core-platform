import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { PurchaseBillQuickCostKey } from '@/features/actions/purchase-bill-actions'
import type { PurchaseBillFormModel } from '../form-model'

export function useQuickCostRunner(form: PurchaseBillFormModel) {
  const { t } = useTranslation('finance')
  const { addFreeTextLine } = form
  return useCallback(
    (key: PurchaseBillQuickCostKey) => addFreeTextLine(t(`purchaseBills.form.quickCost.${key}`)),
    [addFreeTextLine, t],
  )
}
