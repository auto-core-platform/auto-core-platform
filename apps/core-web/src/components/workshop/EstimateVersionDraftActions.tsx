import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { cn } from '@/lib/utils'
import type { Access } from '@/access/access'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { useEstimateDraftDialogs } from '@/components/workshop/use-estimate-draft-dialogs'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createEstimateRowActions, type EstimateActionRecord } from '@/features/actions/estimate-row-actions'
import { DocumentMoreMenu, menuEntry, type MenuEntry } from '@/components/document/DocumentMoreMenu'
import type { WorkOrderEstimateActionRecord } from '@/features/actions/work-order-estimate-actions'

const CARD_ACTION_IDS: string[] = [ENTITY_ACTION_IDS.estimateCopy, ENTITY_ACTION_IDS.estimateDiscard]

/** AUT-3893: copy (newest version) and discard (newest draft), behind the "⋯" of the order's estimate card. */
export function EstimateVersionDraftActions({
  version,
  isLatest,
  leading,
  record: { estimate, orderId },
  access,
  className,
}: {
  version: WorkshopEstimateVersionSummary
  isLatest: boolean
  /** Entries above copy and discard. */
  leading: MenuEntry[]
  record: WorkOrderEstimateActionRecord
  access: Access
  className?: string
}) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const { openDiscard, openCopy, dialogs } = useEstimateDraftDialogs()
  const actions = useMemo(
    () => createEstimateRowActions(t).filter((action) => CARD_ACTION_IDS.includes(action.id)),
    [t],
  )
  if (!estimate) return null

  const record: EstimateActionRecord = {
    id: version.id,
    version_id: version.id,
    estimate_number: estimate.estimate_number,
    version: version.version,
    order_id: orderId,
    status: version.status,
  }
  const runContext = { navigate, onDiscard: openDiscard, onCopy: openCopy }

  return (
    <>
      <DocumentMoreMenu
        entries={[
          ...leading,
          ...(isLatest ? actions : []).flatMap((action) =>
            menuEntry(action, record, runContext, access, { danger: action.id === ENTITY_ACTION_IDS.estimateDiscard }),
          ),
        ]}
        label={t('estimateCard.versionMenu', { version: version.version })}
        triggerClassName={cn('px-2', className)}
      />
      {dialogs}
    </>
  )
}
