import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { InventoryCount } from '@/api/inventory-counts'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createInventoryCountAddLineAction, type InventoryCountAddLineContext } from '@/features/actions/inventory-count-actions'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { InventoryCountAddLineDialog } from './InventoryCountAddLineDialog'

/** "Position hinzufügen": header button, Cmd+K entry and the dialog behind both. */
export function InventoryCountAddLineControl({ count }: { count: InventoryCount }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const action = useMemo(() => createInventoryCountAddLineAction(t), [t])
  const context = useMemo<InventoryCountAddLineContext>(() => ({ openAddLine: () => setOpen(true) }), [])
  const definitions = useMemo(() => [action], [action])
  const records = useMemo(() => [count], [count])
  usePublishMountedRecordActions('inventory_count', records, definitions, context, access, count.countNumber)
  return (
    <>
      <RegistryActionButton action={action} record={count} runContext={context} access={access} variant="outline" showIcon={false} className="min-h-11" />
      <InventoryCountAddLineDialog countId={count.id} open={open} onOpenChange={setOpen} />
    </>
  )
}
