import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { createTyreSetBillFeeAction } from '@/features/actions/tyre-set-row-actions'

/** "Gebühr verrechnen"; which sets it is enabled for comes with each set from the API. */
export function useBillFeeAction() {
  const { t } = useTranslation('inventory')
  return useMemo(() => createTyreSetBillFeeAction(t), [t])
}
