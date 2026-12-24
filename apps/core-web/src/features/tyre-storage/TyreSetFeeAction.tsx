import { useMemo, useState } from 'react'

import type { Access } from '@/access/access'
import type { TyreSet } from '@/api/tyre-storage'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'

import { TyreStorageFeeDialog } from './TyreStorageFeeDialog'
import { useBillFeeAction } from './use-bill-fee-action'

/** "Gebühr verrechnen" of the set page; the same definition is offered in Cmd+K. */
export function TyreSetFeeAction({ tyreSet, access }: { tyreSet: TyreSet; access: Access }) {
  const [open, setOpen] = useState(false)
  const action = useBillFeeAction(tyreSet, access)
  const definitions = useMemo(() => [action], [action])
  const context = useMemo(() => ({ billFee: () => setOpen(true) }), [])
  usePublishCurrentRecordActions('tyre_set', tyreSet, definitions, context, access, tyreSet.label)

  return (
    <>
      <RegistryActionButton action={action} record={tyreSet} runContext={context} access={access} variant="default" className="min-h-11" />
      {open ? <TyreStorageFeeDialog tyreSet={tyreSet} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
