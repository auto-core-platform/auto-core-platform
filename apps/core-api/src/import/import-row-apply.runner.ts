import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import {
  ImportEntityType,
  ImportJobStatus,
  ImportRowAction,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  classifyImportApplyError,
  describeImportApplyCause,
  ImportApplyRetryExhaustedError,
  resolveImportExternalId,
  type ImportApplyFailureReason,
} from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { applySeqForRow } from './import-apply-sequence.js';
import { commitBackgroundApplySpanInTransaction } from './import-background-apply.commit.js';
import { persistImportJobApplyingTotals } from './import-job.guarded-persist.util.js';
import {
  commitApplyWorkerChunkInTransaction,
  commitApplyWorkerRowInTransaction,
} from './import-job.store.worker-lease.js';
import { planImportApplyBatch } from './import-apply-batch.plan.js';
import {
  IMPORT_LOGGER_CONTEXT,
  IMPORT_ROW_TX_MAX_ATTEMPTS,
  IMPORT_SERIALIZABLE_TX,
} from './import.constants.js';
import {
  delayMs,
  isImportSyncLegacyApplyPath,
  retryableTransactionDelayMs,
  withImportSyncApplyIoRetry,
} from './import-transaction-retry.util.js';
import type {
  SerializedImportJob,
  SerializeImportJobFn,
} from './import-job.serializer.js';
import {
  createApplyTotals,
  createResumedApplyTotals,
  priceLossTotals,
} from './import-totals.util.js';
import type {
  ImportApplyBatchOptions,
  ImportApplyInput,
  ImportApplyRow,
} from './import-type-handler.js';
import type { ImportJobTotals } from './import.types.js';
import {
  readImportJobExpectedRowCount,
  tallyImportApplyTotalsFromRows,
} from './import-apply-persisted-totals.js';
import { mergeImportJobApplyFailureReason } from './import-apply-failure.util.js';
import { logImportJobFailed } from './import-job-failed-log.util.js';
import {
  applyOneLegacy,
  type ImportRowWriter,
  type LegacyRowApplyContext,
} from './import-row-apply.legacy-row.js';
import {
  applyCreateRowsTogether,
  type ImportRowsCreator,
} from './import-row-apply.create-span.js';
import {
  applyOneWithSequence,
  type SequenceApplyRowContext,
} from './import-row-apply.sequence-row.js';

function isPastApplyUnitDeadline(deadlineMs: number | undefined): boolean {
  return deadlineMs !== undefined && Date.now() > deadlineMs;
}

function isNoOpRowAction(action: ImportRowAction): boolean {
  return action === ImportRowAction.SKIP || action === ImportRowAction.ERROR;
}

function collectNoOpSpan(
  rows: ImportApplyRow[],
  startIndex: number,
): ImportApplyRow[] {
  let end = startIndex + 1;
  while (end < rows.length && isNoOpRowAction(rows[end].action)) {
    end += 1;
  }
  return rows.slice(startIndex, end);
}

/** The CREATE rows from `startIndex` on, without a row of another action in between. */
function collectCreateSpan(
  rows: ImportApplyRow[],
  startIndex: number,
): ImportApplyRow[] {
  let end = startIndex;
  while (end < rows.length && rows[end].action === ImportRowAction.CREATE) {
    end += 1;
  }
  return rows.slice(startIndex, end);
}

/** Rows refused together with another one are done: the runner passes them like rows the preview refused. */
function markRefused(rows: ImportApplyRow[], rowNos: readonly number[]): void {
  const refused = new Set(rowNos);
  for (const row of rows) {
    if (refused.has(row.row_no)) row.action = ImportRowAction.ERROR;
  }
}

/**
 * Applies a job one row at a time, each row in its own transaction. Row-level data problems
 * become ERROR rows; transaction contention and timeouts are retried or rethrown. A failure
 * outside the rows marks the job FAILED and is rethrown. Customer and vehicle imports use
 * this runner. A handler with a set-based writer has its CREATE rows written together first.
 */
export class RowByRowApplyRunner {
  private readonly logger = new Logger(IMPORT_LOGGER_CONTEXT);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: ImportAuditWriter,
    private readonly serialize: SerializeImportJobFn,
  ) {}

  async run(
    input: ImportApplyInput,
    entityType: ImportEntityType,
    writeRow: ImportRowWriter,
    options?: ImportApplyBatchOptions,
    createRows?: ImportRowsCreator,
  ): Promise<SerializedImportJob> {
    const { job, rows } = input;
    const storedTotals = job.totals_json as ImportJobTotals | null;
    const totals =
      options?.stopAfterBatch && storedTotals
        ? createResumedApplyTotals(rows.length, storedTotals)
        : {
            ...createApplyTotals(
              Math.max(rows.length, storedTotals?.rows ?? 0),
              storedTotals?.custom_field_counts,
            ),
            ...priceLossTotals(storedTotals),
          };
    const plan = planImportApplyBatch(rows, options);
    const guardedWrite = Boolean(options?.stopAfterBatch);

    try {
      const stoppedEarly = await this.runApplyBatchSpan(
        input,
        entityType,
        writeRow,
        plan.batchRows,
        totals,
        plan.resumeAfter,
        options,
        createRows,
      );
      return await this.finishApplyRun(
        input,
        totals,
        guardedWrite,
        plan.batchIncomplete || stoppedEarly,
        options,
      );
    } catch (error) {
      await this.recordApplyRunFailure(
        job.id,
        totals,
        guardedWrite,
        error,
        options,
      );
      throw error;
    }
  }

  private async recordApplyRunFailure(
    jobId: string,
    totals: ImportJobTotals,
    guardedWrite: boolean,
    error: unknown,
    options?: ImportApplyBatchOptions,
  ): Promise<void> {
    const kind = classifyImportApplyError(error);
    if (kind === 'lease_lost' || kind === 'retryable') {
      return;
    }
    const current = await this.prisma.importJob.findFirst({
      where: { id: jobId },
      select: { status: true },
    });
    if (current?.status === ImportJobStatus.APPLIED) {
      return;
    }
    const failureReason: ImportApplyFailureReason =
      error instanceof ImportApplyRetryExhaustedError
        ? 'retry_exhausted'
        : 'apply_error';
    await this.markJobFailed(
      jobId,
      totals,
      guardedWrite,
      failureReason,
      options,
      describeImportApplyCause(error),
    );
  }

  private async serializeSequenceAppliedJob(
    input: ImportApplyInput,
    totals: ImportJobTotals,
    refreshed: NonNullable<
      Awaited<ReturnType<PrismaService['importJob']['findFirst']>>
    >,
  ): Promise<SerializedImportJob> {
    const { tenantId, job, actorUserId } = input;
    const appliedTotals = (refreshed.totals_json as ImportJobTotals) ?? totals;
    await this.audit.writeImportJobAudit(
      this.prisma,
      tenantId,
      actorUserId,
      job.id,
      'applied',
      appliedTotals,
    );
    return this.serialize(refreshed, appliedTotals);
  }

  private async finishApplyRun(
    input: ImportApplyInput,
    totals: ImportJobTotals,
    guardedWrite: boolean,
    batchIncomplete: boolean,
    options?: ImportApplyBatchOptions,
  ): Promise<SerializedImportJob> {
    const { tenantId, job, actorUserId } = input;
    if (options?.useApplySequence) {
      const refreshed = await this.prisma.importJob.findFirst({
        where: { id: job.id },
      });
      const appliedTotals =
        (refreshed?.totals_json as ImportJobTotals) ?? totals;
      if (refreshed?.status === ImportJobStatus.APPLIED) {
        return this.serializeSequenceAppliedJob(input, totals, refreshed);
      }
      // Row commits already persist totals_json; do not overwrite with batch-local totals.
      return this.serialize(refreshed!, appliedTotals);
    }
    if (batchIncomplete) {
      const partialJob = await persistImportJobApplyingTotals(
        this.prisma,
        job.id,
        totals,
        guardedWrite,
      );
      return this.serialize(partialJob!, totals);
    }
    const syncPath = isImportSyncLegacyApplyPath(options);
    return withImportSyncApplyIoRetry(syncPath, async () => {
      const updatedJob = await this.markJobApplied(
        job.id,
        totals,
        guardedWrite,
      );
      const appliedTotals =
        (updatedJob?.totals_json as ImportJobTotals) ?? totals;
      await this.audit.writeImportJobAudit(
        this.prisma,
        tenantId,
        actorUserId,
        job.id,
        'applied',
        appliedTotals,
      );
      return this.serialize(updatedJob!, appliedTotals);
    });
  }

  private async runApplyBatchSpan(
    input: ImportApplyInput,
    entityType: ImportEntityType,
    writeRow: ImportRowWriter,
    batchRows: ImportApplyRow[],
    totals: ImportJobTotals,
    resumeAfter: number,
    options?: ImportApplyInput['batchOptions'],
    createRows?: ImportRowsCreator,
  ): Promise<boolean> {
    return Sentry.startSpan(
      {
        name: 'Import apply batch',
        op: 'import.apply.batch',
        attributes: {
          jobId: input.job.id,
          batchSize: batchRows.length,
          resumeAfterApplySeq: resumeAfter,
        },
      },
      async () => {
        const batchStartedAt = Date.now();
        const prefetchedCommittedCreates = options?.useApplySequence
          ? undefined
          : await this.prefetchCommittedCreateExternalIds(
              input,
              entityType,
              batchRows,
            );
        let appliedInBatch = 0;
        let stoppedEarly = false;
        let index = 0;
        // Rows up to here were refused as a set and are applied one by one.
        let singleRowsUntil = 0;
        while (index < batchRows.length) {
          if (isPastApplyUnitDeadline(options?.chunkDeadlineMs)) {
            stoppedEarly = true;
            break;
          }
          const row = batchRows[index];
          if (isNoOpRowAction(row.action)) {
            const span = collectNoOpSpan(batchRows, index);
            await this.commitNoOpSpan(input, span, totals, options);
            appliedInBatch += span.length;
            index += span.length;
            continue;
          }
          if (createRows && index >= singleRowsUntil) {
            const span = collectCreateSpan(batchRows, index);
            if (
              await this.applyCreateSpan(
                input,
                entityType,
                createRows,
                span,
                totals,
                options,
              )
            ) {
              appliedInBatch += span.length;
              index += span.length;
              continue;
            }
            singleRowsUntil = index + span.length;
          }
          await this.applyOne(
            input,
            entityType,
            writeRow,
            row,
            totals,
            options,
            {
              prefetchedCommittedCreates,
              onRowsRefused: (rowNos) => markRefused(batchRows, rowNos),
            },
          );
          appliedInBatch += 1;
          index += 1;
        }
        if (options?.stopAfterBatch) {
          this.logger.log(
            JSON.stringify({
              metric: 'import.worker.batch_duration_ms',
              jobId: input.job.id,
              durationMs: Date.now() - batchStartedAt,
              rowsApplied: appliedInBatch,
            }),
          );
        }
        return stoppedEarly;
      },
    );
  }

  /** False when the rows are left for the row-by-row path: one row alone, no sequence, or a refused set. */
  private async applyCreateSpan(
    input: ImportApplyInput,
    entityType: ImportEntityType,
    createRows: ImportRowsCreator,
    span: ImportApplyRow[],
    totals: ImportJobTotals,
    options: ImportApplyBatchOptions | undefined,
  ): Promise<boolean> {
    if (!options?.useApplySequence || span.length < 2) {
      return false;
    }
    return applyCreateRowsTogether(
      { logger: this.logger, prisma: this.prisma },
      input,
      entityType,
      createRows,
      span,
      totals,
      options,
    );
  }

  private async prefetchCommittedCreateExternalIds(
    input: ImportApplyInput,
    entityType: ImportEntityType,
    batchRows: ImportApplyRow[],
  ): Promise<Set<string> | undefined> {
    const mappingDelegate = this.prisma.externalIdMapping as
      { findMany?: PrismaService['externalIdMapping']['findMany'] } | undefined;
    if (typeof mappingDelegate?.findMany !== 'function') {
      return undefined;
    }
    const externalIds = [
      ...new Set(
        batchRows
          .filter((row) => row.action === ImportRowAction.CREATE)
          .map((row) =>
            resolveImportExternalId(
              row.normalized_json as Record<string, unknown>,
              row.external_id,
            ),
          )
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (externalIds.length === 0) {
      return new Set();
    }
    const mappings = await this.prisma.externalIdMapping.findMany({
      where: {
        tenant_id: input.tenantId,
        entity_type: entityType,
        source_system: input.job.source_system,
        external_id: { in: externalIds },
      },
      select: { external_id: true, first_seen_import_job_id: true },
    });
    return new Set(
      mappings
        .filter((m) => m.first_seen_import_job_id === input.job.id)
        .map((m) => m.external_id),
    );
  }

  private async commitNoOpSpan(
    input: ImportApplyInput,
    span: ImportApplyRow[],
    totals: ImportJobTotals,
    options?: ImportApplyBatchOptions,
  ): Promise<void> {
    const skipCount = span.filter(
      (row) => row.action === ImportRowAction.SKIP,
    ).length;
    const errorCount = span.length - skipCount;
    if (options?.useApplySequence) {
      await this.commitSequenceNoOpSpan(
        input,
        span,
        totals,
        skipCount,
        errorCount,
        options,
      );
      return;
    }
    totals.skip += skipCount;
    totals.error += errorCount;
    const leaseToken = options?.leaseToken;
    if (!leaseToken) {
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      await commitApplyWorkerChunkInTransaction(
        tx,
        input.tenantId,
        input.job.id,
        leaseToken,
        span.map(applySeqForRow),
        span.map((row) => row.row_no),
      );
    }, IMPORT_SERIALIZABLE_TX);
  }

  private async commitSequenceNoOpSpan(
    input: ImportApplyInput,
    span: ImportApplyRow[],
    totals: ImportJobTotals,
    skipCount: number,
    errorCount: number,
    options: ImportApplyBatchOptions,
  ): Promise<void> {
    const leaseToken = options.leaseToken;
    const maxApplySeq = options.maxApplySeq;
    const applySeqs = span.map((row) => row.apply_seq);
    if (
      applySeqs.some((seq) => seq == null) ||
      !leaseToken ||
      maxApplySeq == null
    ) {
      throw new Error('Background apply row is missing apply_seq');
    }
    if (maxApplySeq === 0) {
      throw new Error('Background apply job has no apply_seq assigned');
    }
    const nextTotals: ImportJobTotals = {
      ...totals,
      skip: totals.skip + skipCount,
      error: totals.error + errorCount,
    };
    const rowNos = span.map((row) => row.row_no);
    for (let attempt = 0; attempt < IMPORT_ROW_TX_MAX_ATTEMPTS; attempt++) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await commitBackgroundApplySpanInTransaction(tx, {
            tenantId: input.tenantId,
            jobId: input.job.id,
            leaseToken,
            applySeqs: applySeqs as number[],
            totals: nextTotals,
            maxApplySeq,
            rowNos,
          });
        }, IMPORT_SERIALIZABLE_TX);
        Object.assign(totals, nextTotals);
        return;
      } catch (error) {
        if (
          classifyImportApplyError(error) === 'retryable' &&
          attempt < IMPORT_ROW_TX_MAX_ATTEMPTS - 1
        ) {
          await delayMs(retryableTransactionDelayMs(attempt));
          continue;
        }
        throw error;
      }
    }
  }

  private async markJobApplied(
    jobId: string,
    totals: ImportJobTotals,
    guardedWrite: boolean,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const job = await tx.importJob.findFirst({
        where: { id: jobId },
        select: { tenant_id: true },
      });
      if (!job) {
        return null;
      }
      const { expectedRows, carried } = await readImportJobExpectedRowCount(
        tx,
        job.tenant_id,
        jobId,
      );
      const tallied = await tallyImportApplyTotalsFromRows(
        tx,
        job.tenant_id,
        jobId,
        expectedRows || totals.rows,
        carried,
      );
      const persistedTotals: ImportJobTotals = totals.custom_field_counts
        ? { ...tallied, custom_field_counts: totals.custom_field_counts }
        : tallied;
      const appliedAt = new Date();
      const data = {
        status: ImportJobStatus.APPLIED,
        appliedAt,
        totals_json: persistedTotals,
      };
      if (guardedWrite) {
        await tx.importJob.updateMany({
          where: { id: jobId, status: ImportJobStatus.APPLYING },
          data,
        });
        return tx.importJob.findFirst({ where: { id: jobId } });
      }
      return tx.importJob.update({
        where: { id: jobId },
        data,
      });
    });
  }

  private async markJobFailed(
    jobId: string,
    totals: ImportJobTotals,
    guardedWrite: boolean,
    failureReason: ImportApplyFailureReason,
    options?: ImportApplyBatchOptions,
    cause?: string,
  ): Promise<void> {
    const persist = async () => {
      const failurePatch = await mergeImportJobApplyFailureReason(
        this.prisma,
        jobId,
        failureReason,
      );
      const data = {
        status: ImportJobStatus.FAILED,
        totals_json: totals,
        failed_at: new Date(),
        ...failurePatch,
      };
      const didMarkFailed = guardedWrite
        ? (
            await this.prisma.importJob.updateMany({
              where: { id: jobId, status: ImportJobStatus.APPLYING },
              data,
            })
          ).count > 0
        : await this.prisma.importJob
            .update({
              where: { id: jobId },
              data,
            })
            .then(() => true)
            .catch(() => false);
      if (didMarkFailed) {
        const job = await this.prisma.importJob.findFirst({
          where: { id: jobId },
          select: { attempts_without_progress: true },
        });
        logImportJobFailed(this.logger, {
          jobId,
          phase: 'apply',
          attempt: job?.attempts_without_progress ?? 0,
          reason: failureReason,
          cause,
        });
      }
    };
    if (
      failureReason === 'retry_exhausted' &&
      isImportSyncLegacyApplyPath(options)
    ) {
      await withImportSyncApplyIoRetry(true, persist);
      return;
    }
    await persist();
  }

  private async applyOne(
    input: ImportApplyInput,
    entityType: ImportEntityType,
    writeRow: ImportRowWriter,
    row: ImportApplyRow,
    totals: ImportJobTotals,
    options: ImportApplyBatchOptions | undefined,
    batch: Pick<
      LegacyRowApplyContext,
      'prefetchedCommittedCreates' | 'onRowsRefused'
    >,
  ): Promise<void> {
    if (options?.useApplySequence) {
      const ctx: SequenceApplyRowContext = {
        logger: this.logger,
        prisma: this.prisma,
        onRowsRefused: batch.onRowsRefused,
      };
      await applyOneWithSequence(
        ctx,
        input,
        entityType,
        writeRow,
        row,
        totals,
        options,
      );
      return;
    }
    await applyOneLegacy(
      this.legacyRowContext(batch),
      input,
      entityType,
      writeRow,
      row,
      totals,
      options,
    );
  }

  private legacyRowContext(
    batch: Pick<
      LegacyRowApplyContext,
      'prefetchedCommittedCreates' | 'onRowsRefused'
    >,
  ): LegacyRowApplyContext {
    return {
      logger: this.logger,
      prisma: this.prisma,
      ...batch,
      advanceWorkerCursor: (input, row, options) =>
        this.advanceWorkerCursor(input, row, options),
    };
  }

  private async advanceWorkerCursor(
    input: ImportApplyInput,
    row: ImportApplyRow,
    options?: ImportApplyBatchOptions,
  ): Promise<void> {
    const leaseToken = options?.leaseToken;
    if (!leaseToken) {
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      await commitApplyWorkerRowInTransaction(
        tx,
        input.tenantId,
        input.job.id,
        leaseToken,
        applySeqForRow(row),
        row.row_no,
      );
    }, IMPORT_SERIALIZABLE_TX);
  }
}
