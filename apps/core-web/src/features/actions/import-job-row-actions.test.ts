// @vitest-environment node
import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { ImportJobStatus } from '@/api/imports'
import { ENTITY_ACTION_IDS, filterEntityActions } from './entity-action'
import {
  createImportJobRowActions,
  isResumableImportJobStatus,
  isUndoableImportJob,
  type ImportJobActionRecord,
} from './import-job-row-actions'

const t = ((key: string) => key) as unknown as TFunction<'settings'>

function record(
  status: ImportJobStatus,
  error = 0,
  cancellable = false,
  create = 0,
  update = 0,
  undoable?: boolean,
): ImportJobActionRecord {
  return { id: 'job-1', status, totals: { error, create, update }, cancellable, undoable }
}

function enabledIds(role: FixtureRole | null, rec: ImportJobActionRecord): string[] {
  return filterEntityActions(createImportJobRowActions(t), accessForRole(role), rec).map((action) => action.id)
}

describe('createImportJobRowActions', () => {
  it('offers restoring the previous snapshot only on the current open item import, to owner and admin', () => {
    const current = { ...record('APPLIED'), is_current_snapshot: true }
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(enabledIds(role, current)).toContain(ENTITY_ACTION_IDS.importJobRestorePrevious)
    }
    expect(enabledIds('ACCOUNTING', current)).not.toContain(ENTITY_ACTION_IDS.importJobRestorePrevious)
    expect(enabledIds('OWNER', record('APPLIED'))).not.toContain(ENTITY_ACTION_IDS.importJobRestorePrevious)
  })

  it('offers resume plus cancel and error download for a cancellable background dry run (admin)', () => {
    expect(enabledIds('ADMIN', record('APPLYING', 2, true))).toEqual([
      ENTITY_ACTION_IDS.importJobResume,
      ENTITY_ACTION_IDS.importJobDownloadErrors,
      ENTITY_ACTION_IDS.importJobCancel,
    ])
  })

  it('withholds cancel from a running apply phase the API cannot cancel (admin)', () => {
    expect(enabledIds('ADMIN', record('APPLYING', 2))).toEqual([
      ENTITY_ACTION_IDS.importJobResume,
      ENTITY_ACTION_IDS.importJobDownloadErrors,
    ])
  })

  it('offers resume for a finished dry run without errors (admin)', () => {
    expect(enabledIds('ADMIN', record('DRY_RUN_DONE'))).toEqual([
      ENTITY_ACTION_IDS.importJobResume,
    ])
  })

  it('offers open plus undo for an applied undoable job (owner)', () => {
    expect(enabledIds('OWNER', record('APPLIED', 0, false, 0, 0, true))).toEqual([
      ENTITY_ACTION_IDS.importJobOpen,
      ENTITY_ACTION_IDS.importJobUndo,
    ])
  })

  it('hides undo for an applied job when undoable is false or missing (owner)', () => {
    expect(enabledIds('OWNER', record('APPLIED', 0, false, 0, 0, false))).toEqual([
      ENTITY_ACTION_IDS.importJobOpen,
    ])
    expect(enabledIds('OWNER', record('APPLIED'))).toEqual([
      ENTITY_ACTION_IDS.importJobOpen,
    ])
  })

  it('offers resume plus undo and error download for a failed job with applied rows when undoable is true (admin)', () => {
    expect(enabledIds('ADMIN', record('FAILED', 3, false, 2, 0, true))).toEqual([
      ENTITY_ACTION_IDS.importJobResume,
      ENTITY_ACTION_IDS.importJobUndo,
      ENTITY_ACTION_IDS.importJobDownloadErrors,
    ])
  })

  it('hides undo for a failed job when undoable is false or missing (admin)', () => {
    expect(enabledIds('ADMIN', record('FAILED', 3, false, 2, 0, false))).toEqual([
      ENTITY_ACTION_IDS.importJobResume,
      ENTITY_ACTION_IDS.importJobDownloadErrors,
    ])
    expect(enabledIds('ADMIN', record('FAILED', 3, false, 2, 0))).toEqual([
      ENTITY_ACTION_IDS.importJobResume,
      ENTITY_ACTION_IDS.importJobDownloadErrors,
    ])
  })

  it.each(['SALES', 'TECH', 'DEMO', null] as const)(
    'hides every action from a member without import access (%s)',
    (role) => {
      expect(enabledIds(role, record('APPLIED', 0, false, 0, 0, true))).toEqual([])
    },
  )

  it('treats dry run, applying and failed as resumable', () => {
    expect(isResumableImportJobStatus('DRY_RUN_DONE')).toBe(true)
    expect(isResumableImportJobStatus('APPLYING')).toBe(true)
    expect(isResumableImportJobStatus('FAILED')).toBe(true)
    expect(isResumableImportJobStatus('APPLIED')).toBe(false)
    expect(isResumableImportJobStatus('CANCELLED')).toBe(false)
    expect(isResumableImportJobStatus('UNDONE')).toBe(false)
    expect(isResumableImportJobStatus('PARTIALLY_UNDONE')).toBe(false)
  })

  it('identifies undoable jobs strictly from row.undoable', () => {
    expect(isUndoableImportJob(record('APPLIED', 0, false, 0, 0, true))).toBe(true)
    expect(isUndoableImportJob(record('PARTIALLY_UNDONE', 0, false, 0, 0, true))).toBe(true)
    expect(isUndoableImportJob(record('FAILED', 1, false, 5, 0, true))).toBe(true)
    expect(isUndoableImportJob(record('APPLIED', 0, false, 0, 0, false))).toBe(false)
    expect(isUndoableImportJob(record('APPLIED'))).toBe(false)
    expect(isUndoableImportJob(record('FAILED', 1, false, 5, 0, false))).toBe(false)
    expect(isUndoableImportJob(record('FAILED', 1, false, 5, 0))).toBe(false)
    expect(isUndoableImportJob(record('DRY_RUN_DONE'))).toBe(false)
    expect(isUndoableImportJob(record('UNDONE'))).toBe(false)
  })
})
