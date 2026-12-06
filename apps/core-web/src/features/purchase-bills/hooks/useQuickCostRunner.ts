import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { quickCostKeyOf, type PurchaseBillQuickCostKey } from '@/features/actions/purchase-bill-actions'
import type { PurchaseBillFormModel } from '../form-model'

export function useQuickCostRunner(form: PurchaseBillFormModel) {
  const { t } = useTranslation('finance')
  const { addFreeTextLine, vendorId } = form
  const addQuickCost = useCallback(
    (key: PurchaseBillQuickCostKey) => addFreeTextLine(t(`purchaseBills.form.quickCost.${key}`)),
    [addFreeTextLine, t],
  )
  const dispatchActionParam = useCallback(
    (actionId: string) => {
      const key = quickCostKeyOf(actionId)
      if (!key) return false
      if (vendorId) addQuickCost(key)
      else toast.error(t('purchaseBills.form.selectVendorFirst'))
      return true
    },
    [addQuickCost, t, vendorId],
  )
  return { addQuickCost, dispatchActionParam }
}
