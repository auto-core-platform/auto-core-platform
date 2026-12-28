import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Copy, ExternalLink, Phone, PhoneOff, Plus, Trash2 } from 'lucide-react'

import type { WorkshopEstimateListRow, WorkshopEstimateVersionDetail } from '@/api/workshop-estimates'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { canDiscardEstimate, canFollowUpEstimate, canOpenEstimate } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'

/** What the registry actions read of an estimate version: shared by list rows and the command palette. */
export type EstimateActionRecord = Pick<WorkshopEstimateListRow, 'version_id' | 'estimate_number' | 'version' | 'order_id' | 'status'> &
  Partial<Pick<WorkshopEstimateListRow, 'follow_up_call_block_reason'>> & {
    id: string
  }

/** A list row keyed by the estimate version, which is the id the registry and the table use. */
export type EstimateListRow = WorkshopEstimateListRow & { id: string }

export function estimateVersionToActionRecord(version: WorkshopEstimateVersionDetail): EstimateActionRecord {
  return {
    id: version.id,
    version_id: version.id,
    estimate_number: version.estimate_number,
    version: version.version,
    order_id: version.workshop_order_id,
    status: version.status,
  }
}

export function toEstimateListRow(row: WorkshopEstimateListRow): EstimateListRow {
  return { ...row, id: row.version_id }
}

/** The work order, scrolled to the estimate version of the row. */
export function getEstimateRowHref(row: Pick<EstimateActionRecord, 'order_id' | 'version'>): string {
  return `${APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', row.order_id)}#estimate-version-${row.version}`
}

/** Follow-up exists only for a sent estimate or one that has expired (AUT-2529); mirrors `ESTIMATE_FOLLOW_UP_NOT_SENT`. */
export function isEstimateFollowUpStatus(status: EstimateActionRecord['status']): boolean {
  return status === 'SENT' || status === 'EXPIRED'
}

export type EstimateRowActionContext = {
  navigate: NavigateFunction
  /** The estimates list opens its follow-up dialog directly; without it (palette) the action links to the list. */
  onFollowUp?: (row: EstimateActionRecord) => void
  /** Likewise for "Entwurf verwerfen" and "Für anderes Fahrzeug kopieren" (AUT-3893). */
  onDiscard?: (row: EstimateActionRecord) => void
  onCopy?: (row: EstimateActionRecord) => void
}

/** Link of the palette: the estimates list opens the dialog of `actionId` for this version. */
export function getEstimateDialogHref(
  actionId: string,
  row: Pick<EstimateActionRecord, 'version_id' | 'estimate_number'>,
): string {
  const params = new URLSearchParams({ version: row.version_id, number: row.estimate_number })
  return buildActionDialogHref(APP_ROUTE_PATHS.workshopEstimates, actionId, params.toString())
}

/** Link of the palette: the estimates list opens the follow-up dialog of this version (`?action=estimate.followUp`). */
export function getEstimateFollowUpHref(row: Pick<EstimateActionRecord, 'version_id' | 'estimate_number'>): string {
  return getEstimateDialogHref(ENTITY_ACTION_IDS.estimateFollowUp, row)
}

export function createEstimateRowActions<TRecord extends EstimateActionRecord>(
  t: TFunction<'workshop'>,
): EntityActionDefinition<TRecord, EstimateRowActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.estimateOpen,
      kind: 'navigate',
      label: t('estimateList.actions.open'),
      icon: ExternalLink,
      shortcutKey: 'o',
      isAllowed: canOpenEstimate,
      isEnabled: () => true,
      run: (row, { navigate }) => {
        navigate(getEstimateRowHref(row))
      },
    },
    {
      id: ENTITY_ACTION_IDS.estimateFollowUp,
      kind: 'dialog',
      label: t('estimateList.actions.followUp'),
      icon: Phone,
      isAllowed: canFollowUpEstimate,
      isEnabled: (row) => isEstimateFollowUpStatus(row.status) && !row.follow_up_call_block_reason,
      run: (row, { navigate, onFollowUp }) => {
        if (onFollowUp) onFollowUp(row)
        else navigate(getEstimateFollowUpHref(row))
      },
    },
    {
      // AUT-2539: the click itself sits in the follow-up dialog; the palette opens that dialog.
      id: ENTITY_ACTION_IDS.estimateNoCalls,
      kind: 'dialog',
      label: t('estimateList.actions.noCalls'),
      icon: PhoneOff,
      isAllowed: canFollowUpEstimate,
      isEnabled: (row) => isEstimateFollowUpStatus(row.status),
      run: (row, { navigate, onFollowUp }) => {
        if (onFollowUp) onFollowUp(row)
        else navigate(getEstimateFollowUpHref(row))
      },
    },
    {
      id: ENTITY_ACTION_IDS.estimateCopy,
      kind: 'dialog',
      label: t('estimateList.actions.copy'),
      icon: Copy,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: () => true,
      run: (row, { navigate, onCopy }) => {
        if (onCopy) onCopy(row)
        else navigate(getEstimateDialogHref(ENTITY_ACTION_IDS.estimateCopy, row))
      },
    },
    {
      id: ENTITY_ACTION_IDS.estimateDiscard,
      kind: 'dialog',
      label: t('estimateList.actions.discard'),
      icon: Trash2,
      isAllowed: canDiscardEstimate,
      isEnabled: (row) => row.status === 'DRAFT',
      run: (row, { navigate, onDiscard }) => {
        if (onDiscard) onDiscard(row)
        else navigate(getEstimateDialogHref(ENTITY_ACTION_IDS.estimateDiscard, row))
      },
    },
  ]
}

/** "Neuer Kostenvoranschlag" on the estimate list: the dialog is owned by the page. */
export function createEstimateListActions(t: TFunction<'workshop'>) {
  const create: EntityActionDefinition<object, { openCreate: () => void }> = {
    id: ENTITY_ACTION_IDS.estimateCreate,
    kind: 'dialog',
    label: t('estimateList.newEstimate'),
    icon: Plus,
    isAllowed: canManageWorkshopEstimates,
    isEnabled: () => true,
    run: (_record, { openCreate }) => openCreate(),
  }
  return { create }
}
