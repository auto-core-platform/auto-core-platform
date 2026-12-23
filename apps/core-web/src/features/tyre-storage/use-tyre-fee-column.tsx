import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { Access } from '@/access/access'
import { useTyreStorageSettings, type TyreSet } from '@/api/tyre-storage'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createTyreSetBillFeeAction, type TyreSetBillFeeContext } from '@/features/actions/tyre-set-row-actions'

import { TyreStorageFeeDialog } from './TyreStorageFeeDialog'
import { TYRE_STORAGE_FEE_OPEN } from './tyre-storage-list-constants'

function TyreFeeRowButton({ row, context, access }: { row: TyreSet; context: TyreSetBillFeeContext; access: Access }) {
  const { t } = useTranslation('inventory')
  const { data: settings } = useTyreStorageSettings()
  const action = useMemo(() => createTyreSetBillFeeAction(t, settings?.storageFeeCurrentPeriod), [t, settings?.storageFeeCurrentPeriod])
  return <RegistryActionButton action={action} record={row} runContext={context} access={access} showIcon={false} className="min-h-11" />
}

/** Row button and dialog of the "Gebühr offen" list; nothing on the other views. */
export function useTyreFeeColumn(feeFilter: string, access: Access) {
  const [tyreSet, setTyreSet] = useState<TyreSet | null>(null)
  const context = useMemo(() => ({ billFee: setTyreSet }), [])
  const renderCell = useCallback(
    (row: TyreSet) => <TyreFeeRowButton row={row} context={context} access={access} />,
    [access, context],
  )

  return {
    feeCell: feeFilter === TYRE_STORAGE_FEE_OPEN ? renderCell : undefined,
    dialog: tyreSet ? <TyreStorageFeeDialog tyreSet={tyreSet} onClose={() => setTyreSet(null)} /> : null,
  }
}
