import type { TFunction } from 'i18next'
import { Ban, Download, ExternalLink, History, Play, RotateCcw } from 'lucide-react'

import type { ImportJobStatus } from '@/api/imports'
import { canManageImportJobs } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** What the registry actions read of an import job list row. */
export type ImportJobActionRecord = {
  id: string
  status: ImportJobStatus
  totals: { error: number; create?: number; update?: number }
  cancellable: boolean
  undoable?: boolean
  /** Open item import whose snapshot is the current one of its legal entity. */
  is_current_snapshot?: boolean
}

export type ImportJobActionContext = {
  openJob: (jobId: string) => void
  cancelJob: (jobId: string) => void
  downloadErrors: (jobId: string) => void
  undoJob?: (jobId: string) => void
  restorePrevious?: (jobId: string) => void
}

/** A job that can be picked back up in the wizard: a finished dry run, a running apply, or a failed apply. */
export function isResumableImportJobStatus(status: ImportJobStatus): boolean {
  return status === 'DRY_RUN_DONE' || status === 'APPLYING' || status === 'FAILED'
}

/** A job whose applied records can be undone. Server computes undoable eligibility. */
export function isUndoableImportJob(row: ImportJobActionRecord): boolean {
  return row.undoable === true
}

export function createImportJobRowActions<TRecord extends ImportJobActionRecord>(
  t: TFunction<'settings'>,
): EntityActionDefinition<TRecord, ImportJobActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.importJobResume,
      kind: 'navigate',
      label: t('dataImport.history.actions.resume'),
      icon: Play,
      isAllowed: canManageImportJobs,
      isEnabled: (row) => isResumableImportJobStatus(row.status),
      run: (row, { openJob }) => openJob(row.id),
    },
    {
      id: ENTITY_ACTION_IDS.importJobOpen,
      kind: 'navigate',
      label: t('dataImport.history.actions.open'),
      icon: ExternalLink,
      isAllowed: canManageImportJobs,
      isEnabled: (row) => !isResumableImportJobStatus(row.status),
      run: (row, { openJob }) => openJob(row.id),
    },
    {
      id: ENTITY_ACTION_IDS.importJobUndo,
      kind: 'dialog',
      label: t('dataImport.history.actions.undo'),
      icon: RotateCcw,
      isAllowed: canManageImportJobs,
      isEnabled: (row) => isUndoableImportJob(row),
      run: (row, { undoJob }) => undoJob?.(row.id),
    },
    {
      id: ENTITY_ACTION_IDS.importJobRestorePrevious,
      kind: 'dialog',
      label: t('dataImport.history.actions.restorePrevious'),
      icon: History,
      isAllowed: canManageImportJobs,
      isEnabled: (row) => row.is_current_snapshot === true,
      run: (row, { restorePrevious }) => restorePrevious?.(row.id),
    },
    {
      id: ENTITY_ACTION_IDS.importJobDownloadErrors,
      label: t('dataImport.history.actions.downloadErrors'),
      icon: Download,
      isAllowed: canManageImportJobs,
      isEnabled: (row) => row.totals.error > 0,
      run: (row, { downloadErrors }) => downloadErrors(row.id),
    },
    {
      id: ENTITY_ACTION_IDS.importJobCancel,
      destructive: true,
      label: t('dataImport.history.actions.cancel'),
      icon: Ban,
      isAllowed: canManageImportJobs,
      isEnabled: (row) => row.cancellable,
      confirm: {
        title: t('dataImport.history.actions.cancelConfirmTitle'),
        description: t('dataImport.history.actions.cancelConfirmDescription'),
      },
      run: (row, { cancelJob }) => cancelJob(row.id),
    },
  ]
}
