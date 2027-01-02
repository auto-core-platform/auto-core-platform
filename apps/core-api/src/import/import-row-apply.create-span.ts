import type { Logger } from '@nestjs/common';
import { ImportEntityType, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ApplyRowStaleError,
  classifyImportApplyError,
  coerceWriteRowToDomainError,
  describeImportApplyCause,
  resolveImportExternalId,
} from './import-apply.errors.js';
import {
  assertApplyWorkerLease,
  commitBackgroundApplySpanInTransaction,
} from './import-background-apply.commit.js';
import {
  IMPORT_ROW_TX_MAX_ATTEMPTS,
  IMPORT_SERIALIZABLE_TX,
} from './import.constants.js';
import { recordImportRowEntityIds } from './import-row-snapshot.util.js';
import {
  delayMs,
  retryableTransactionDelayMs,
} from './import-transaction-retry.util.js';
import { importTotalsAfterApplyRowTally } from './import-totals.util.js';
import type {
  ImportApplyBatchOptions,
  ImportApplyInput,
  ImportApplyRow,
} from './import-type-handler.js';
import type { ImportJobTotals } from './import.types.js';

/** Writes many CREATE rows at once and returns the record id of each row number. */
export type ImportRowsCreator = (
  tx: Prisma.TransactionClient,
  rows: ImportApplyRow[],
) => Promise<ReadonlyMap<number, string>>;

type CreateSpanContext = { logger: Logger; prisma: PrismaService };

type CreateSpan = {
  input: ImportApplyInput;
  entityType: ImportEntityType;
  createRows: ImportRowsCreator;
  rows: ImportApplyRow[];
  leaseToken: string;
  maxApplySeq: number;
  applySeqs: number[];
};

/**
 * The freshness check of `assertApplyRowIsFresh` for all rows at once. An external id that is already mapped, or
 * that two of the rows share, needs the row-by-row path to tell a repeat from a duplicate.
 */
async function assertCreateRowsAreFresh(
  tx: Prisma.TransactionClient,
  span: CreateSpan,
): Promise<void> {
  const externalIds = span.rows.map((row) =>
    resolveImportExternalId(
      row.normalized_json as Record<string, unknown>,
      row.external_id,
    ),
  );
  if (new Set(externalIds).size !== externalIds.length) {
    throw new ApplyRowStaleError();
  }
  const mapped = await tx.externalIdMapping.findMany({
    where: {
      tenant_id: span.input.tenantId,
      entity_type: span.entityType,
      source_system: span.input.job.source_system,
      external_id: { in: externalIds },
    },
    select: { id: true },
    take: 1,
  });
  if (mapped.length > 0) {
    throw new ApplyRowStaleError();
  }
}

/** Records, row results, cursor and totals commit together or not at all. */
async function commitCreateSpan(
  prisma: PrismaService,
  span: CreateSpan,
  nextTotals: ImportJobTotals,
): Promise<void> {
  const { tenantId, job } = span.input;
  await prisma.$transaction(async (tx) => {
    await assertApplyWorkerLease(tx, tenantId, job.id, span.leaseToken);
    await assertCreateRowsAreFresh(tx, span);
    let entityIds: ReadonlyMap<number, string>;
    try {
      entityIds = await span.createRows(tx, span.rows);
    } catch (error) {
      throw coerceWriteRowToDomainError(error);
    }
    await recordImportRowEntityIds(tx, tenantId, job.id, entityIds);
    await commitBackgroundApplySpanInTransaction(tx, {
      tenantId,
      jobId: job.id,
      leaseToken: span.leaseToken,
      applySeqs: span.applySeqs,
      totals: nextTotals,
      maxApplySeq: span.maxApplySeq,
      rowNos: span.rows.map((row) => row.row_no),
    });
  }, IMPORT_SERIALIZABLE_TX);
}

/**
 * A lost connection can leave the caller without the answer to a commit that did happen. The span's job rows get
 * their record ids in that commit. The cursor does not tell: rows that are retried lie below it already.
 */
async function isSpanCommitted(
  prisma: PrismaService,
  span: CreateSpan,
): Promise<boolean> {
  const written = await prisma.importJobRow.count({
    where: {
      tenant_id: span.input.tenantId,
      import_job_id: span.input.job.id,
      row_no: { in: span.rows.map((row) => row.row_no) },
      entity_id: { not: null },
    },
  });
  return written === span.rows.length;
}

function toCreateSpan(
  input: ImportApplyInput,
  entityType: ImportEntityType,
  createRows: ImportRowsCreator,
  rows: ImportApplyRow[],
  options: ImportApplyBatchOptions,
): CreateSpan {
  const { leaseToken, maxApplySeq } = options;
  const applySeqs = rows.flatMap((row) => row.apply_seq ?? []);
  if (!leaseToken || !maxApplySeq || applySeqs.length !== rows.length) {
    throw new Error('Background apply row is missing apply_seq');
  }
  return {
    input,
    entityType,
    createRows,
    rows,
    leaseToken,
    maxApplySeq,
    applySeqs,
  };
}

/**
 * What follows a failed attempt: the set committed after all, it is tried again, or its rows are left for the
 * row-by-row path. Errors that are not about a row or contention are thrown.
 */
async function afterFailedAttempt(
  ctx: CreateSpanContext,
  span: CreateSpan,
  error: unknown,
  attempt: number,
): Promise<'committed' | 'retry' | 'row_by_row'> {
  const kind = classifyImportApplyError(error);
  if (kind === 'lease_lost') {
    throw error;
  }
  if (await isSpanCommitted(ctx.prisma, span)) {
    return 'committed';
  }
  if (kind !== 'row' && kind !== 'retryable') {
    throw error;
  }
  if (kind === 'retryable' && attempt < IMPORT_ROW_TX_MAX_ATTEMPTS) {
    await delayMs(retryableTransactionDelayMs(attempt - 1));
    return 'retry';
  }
  ctx.logger.warn(
    `Import apply rows written one by one jobId=${span.input.job.id} fromRowNo=${span.rows[0].row_no} cause=${describeImportApplyCause(error)}`,
  );
  return 'row_by_row';
}

/**
 * Set-based apply of planned CREATE rows of a background job, in one serializable transaction. Returns false when
 * nothing was written and the rows have to be applied one by one, which names the reason per row. Errors that are not
 * about a row are thrown as on the row-by-row path.
 */
export async function applyCreateRowsTogether(
  ctx: CreateSpanContext,
  input: ImportApplyInput,
  entityType: ImportEntityType,
  createRows: ImportRowsCreator,
  rows: ImportApplyRow[],
  totals: ImportJobTotals,
  options: ImportApplyBatchOptions,
): Promise<boolean> {
  const span = toCreateSpan(input, entityType, createRows, rows, options);
  const nextTotals = rows.reduce(
    (sum, row) => importTotalsAfterApplyRowTally(sum, row.action, 'written'),
    totals,
  );
  for (let attempt = 1; ; attempt++) {
    try {
      await commitCreateSpan(ctx.prisma, span, nextTotals);
      break;
    } catch (error) {
      const next = await afterFailedAttempt(ctx, span, error, attempt);
      if (next === 'row_by_row') {
        return false;
      }
      if (next === 'committed') {
        break;
      }
    }
  }
  Object.assign(totals, nextTotals);
  return true;
}
