import { ImportRowAction } from '@prisma/client';
import {
  countPriceCheck,
  countSharedEmail,
  countSupplierRow,
  countUnknownYear,
} from './import-totals.util.js';
import type { DryRunRowResult, ImportJobTotals } from './import.types.js';
import type {
  ImportJobOptionsWithWorker,
  ImportJobWorkerState,
} from './import-job.worker-state.js';
import type { ImportJobStore } from './import-job.store.js';
import type { ImportTypeHandler } from './import-type-handler.js';
import {
  enqueueImportWorkerContinuation,
  importWorkerTaskClaimSeqForHandoff,
  requeueImportWorkerAfterLeaseSkip,
  type ImportWorkerFlowDeps,
} from './import-worker.flow.js';

export function mergeDryRunBatchTotals(
  totals: ImportJobTotals,
  rows: DryRunRowResult[],
  processed: number,
): ImportJobTotals {
  const mergedTotals = { ...totals };
  for (const row of rows) {
    if (row.action === ImportRowAction.CREATE) mergedTotals.create += 1;
    else if (row.action === ImportRowAction.UPDATE) mergedTotals.update += 1;
    else if (row.action === ImportRowAction.SKIP) mergedTotals.skip += 1;
    else if (row.action === ImportRowAction.ERROR) mergedTotals.error += 1;
    countPriceCheck(mergedTotals, row.normalized?.price_check);
    countSupplierRow(mergedTotals, row);
    countSharedEmail(mergedTotals, row);
    countUnknownYear(mergedTotals, row);
  }
  mergedTotals.rows = Math.max(totals.rows, processed);
  return mergedTotals;
}

export async function persistDryRunBatchAndHandoff(params: {
  jobStore: ImportJobStore;
  flow: ImportWorkerFlowDeps;
  tenantId: string;
  jobId: string;
  handler: ImportTypeHandler;
  options: ImportJobOptionsWithWorker;
  rows: DryRunRowResult[];
  mergedTotals: ImportJobTotals;
  processed: number;
  totalRows: number;
  csvCheckpoint?: Pick<
    ImportJobWorkerState,
    'csv_next_byte' | 'csv_headers' | 'csv_delimiter'
  >;
  onAllRowBatchesDone: () => Promise<void>;
}): Promise<void> {
  const leaseToken = params.options.worker?.lease_token;
  if (!leaseToken) {
    return;
  }
  const appended = await params.jobStore.appendDryRunRows(
    params.tenantId,
    params.jobId,
    params.rows,
    params.mergedTotals,
    {
      processed_rows: params.processed,
      ...params.csvCheckpoint,
    },
    params.options,
    leaseToken,
  );
  if (!appended) {
    await requeueImportWorkerAfterLeaseSkip(params.flow, {
      tenantId: params.tenantId,
      jobId: params.jobId,
      phase: 'dry_run',
    });
    return;
  }
  if (params.processed >= params.totalRows) {
    await params.onAllRowBatchesDone();
    return;
  }
  const refreshed = appended;
  await enqueueImportWorkerContinuation(params.flow, {
    tenantId: params.tenantId,
    jobId: params.jobId,
    phase: 'dry_run',
    claimSeq: refreshed.worker_claim_seq,
    recoverySeq: refreshed.worker_recovery_seq,
    chunkSeq: params.processed,
    taskClaimSeq: importWorkerTaskClaimSeqForHandoff(
      refreshed.worker_claim_seq,
    ),
  });
}
