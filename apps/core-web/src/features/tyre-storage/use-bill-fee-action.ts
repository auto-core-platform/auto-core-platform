import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { Access } from '@/access/access'
import { useTyreStorageSettings, type TyreSet } from '@/api/tyre-storage'
import { canBillTyreStorageFee } from '@/features/actions/action-role-predicates'
import { createTyreSetBillFeeAction } from '@/features/actions/tyre-set-row-actions'

/** The action with the current season. The settings are only asked for where the button can appear (no 403 for TECH). */
export function useBillFeeAction(tyreSet: TyreSet, access: Access) {
  const { t } = useTranslation('inventory')
  const enabled = tyreSet.status === 'IN_STORAGE' && canBillTyreStorageFee(access)
  const period = useTyreStorageSettings({ enabled }).data?.storageFeeCurrentPeriod
  return useMemo(() => createTyreSetBillFeeAction(t, period), [t, period])
}
