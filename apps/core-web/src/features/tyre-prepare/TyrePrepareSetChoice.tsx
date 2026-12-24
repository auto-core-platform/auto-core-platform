import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import type { TyrePrepareItem } from '@/api/tyre-prepare'
import { StatusBadge } from '@/components/status/StatusBadge'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createTyreOutboundAssignAction } from '@/features/actions/tyre-set-row-actions'

export type TyrePrepareSetAssign = { pending: boolean; assign: (item: TyrePrepareItem) => void }

/** "Satz klären" and, for members who may assign, the choice of this row's set. */
export function TyrePrepareSetChoice({ item, choice }: { item: TyrePrepareItem; choice: TyrePrepareSetAssign }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const navigate = useNavigate()
  if (!item.needsSetChoice) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <StatusBadge status="RECOMMENDED" label={t('tyreStorage.prepare.clarifySet')} />
      <RegistryActionButton
        className="min-h-11 w-full sm:w-auto"
        disabled={choice.pending}
        action={createTyreOutboundAssignAction(t('tyreStorage.prepare.chooseSet'))}
        record={{ orderId: item.workshopOrderId, bookable: item.setAssignable }}
        runContext={{ navigate, page: { run: () => choice.assign(item) } }}
        access={access}
        showIcon={false}
      />
    </div>
  )
}
