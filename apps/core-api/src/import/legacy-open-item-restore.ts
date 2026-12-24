import { ConflictException } from '@nestjs/common';
import {
  ImportEntityType,
  ImportJobStatus,
  LegacyDocumentType,
  MigrationRunStatus,
  Prisma,
} from '@prisma/client';
import { importJobNotFound } from './import-job.errors.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';

export type OpenItemSnapshotSummary = {
  run_id: string;
  as_of: string;
  count: number;
  remaining_amount: string;
};

export type OpenItemRestoreState = {
  legalEntityId: string;
  currentManifest: Prisma.JsonObject;
  current: OpenItemSnapshotSummary;
  previous: OpenItemSnapshotSummary | null;
};

type SnapshotRun = { id: string; manifest_json: Prisma.JsonValue };

export function snapshotNotCurrent(): ConflictException {
  return new ConflictException({
    code: IMPORT_ERROR_CODES.SNAPSHOT_NOT_CURRENT,
    message: 'This import is no longer the current open item snapshot',
  });
}

export function snapshotNoPrevious(): ConflictException {
  return new ConflictException({
    code: IMPORT_ERROR_CODES.SNAPSHOT_NO_PREVIOUS,
    message: 'There is no previous open item snapshot to restore',
  });
}

function manifestOf(run: SnapshotRun): Prisma.JsonObject {
  return (run.manifest_json ?? {}) as Prisma.JsonObject;
}

async function summarize(
  tx: Prisma.TransactionClient,
  tenantId: string,
  run: SnapshotRun,
): Promise<OpenItemSnapshotSummary> {
  const total = await tx.legacyDocument.aggregate({
    where: {
      tenant_id: tenantId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      migration_run_id: run.id,
    },
    _sum: { remaining_amount: true },
    _count: { _all: true },
  });
  return {
    run_id: run.id,
    as_of: manifestOf(run).open_items_as_of as string,
    count: total._count._all,
    remaining_amount: (
      total._sum.remaining_amount ?? new Prisma.Decimal(0)
    ).toFixed(2),
  };
}

/** The run that was current before `runId`; a run withdrawn by a restore is never offered again. */
async function findPreviousRun(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  runId: string,
): Promise<SnapshotRun | null> {
  const replaced = await tx.legacyDocument.groupBy({
    by: ['migration_run_id'],
    where: {
      tenant_id: tenantId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      legal_entity_id: legalEntityId,
      superseded_by_run_id: runId,
    },
  });
  const runs = await tx.migrationRun.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      status: MigrationRunStatus.APPLIED,
      id: {
        in: replaced.flatMap((row) =>
          row.migration_run_id ? [row.migration_run_id] : [],
        ),
      },
    },
    orderBy: { created_at: 'desc' },
    select: { id: true, manifest_json: true },
  });
  return runs.find((run) => !manifestOf(run).withdrawn_at) ?? null;
}

/** Current and previous snapshot behind an import job; refuses a job that is not current. */
export async function loadOpenItemRestoreState(
  tx: Prisma.TransactionClient,
  tenantId: string,
  jobId: string,
): Promise<OpenItemRestoreState> {
  const job = await tx.importJob.findFirst({
    where: { id: jobId, tenant_id: tenantId },
    select: { entity_type: true, status: true, migration_run_id: true },
  });
  if (!job) {
    throw importJobNotFound();
  }
  if (
    job.entity_type !== ImportEntityType.LEGACY_OPEN_ITEM ||
    job.status !== ImportJobStatus.APPLIED ||
    !job.migration_run_id
  ) {
    throw snapshotNotCurrent();
  }
  const run = await tx.migrationRun.findFirst({
    where: {
      id: job.migration_run_id,
      tenant_id: tenantId,
      status: MigrationRunStatus.APPLIED,
    },
    select: { id: true, legal_entity_id: true, manifest_json: true },
  });
  const live = run
    ? await tx.legacyDocument.count({
        where: {
          tenant_id: tenantId,
          doc_type: LegacyDocumentType.OPEN_ITEM,
          migration_run_id: run.id,
          superseded_by_run_id: null,
        },
      })
    : 0;
  if (!run || live === 0) {
    throw snapshotNotCurrent();
  }
  const previous = await findPreviousRun(
    tx,
    tenantId,
    run.legal_entity_id,
    run.id,
  );
  return {
    legalEntityId: run.legal_entity_id,
    currentManifest: manifestOf(run),
    current: await summarize(tx, tenantId, run),
    previous: previous ? await summarize(tx, tenantId, previous) : null,
  };
}

/** Flips which of the two runs is superseded; no row is deleted. */
export async function swapOpenItemSnapshots(
  tx: Prisma.TransactionClient,
  tenantId: string,
  state: OpenItemRestoreState,
  previousRunId: string,
): Promise<void> {
  const openItems = {
    tenant_id: tenantId,
    doc_type: LegacyDocumentType.OPEN_ITEM,
    legal_entity_id: state.legalEntityId,
  };
  const currentRunId = state.current.run_id;
  await tx.legacyDocument.updateMany({
    where: {
      ...openItems,
      migration_run_id: previousRunId,
      superseded_by_run_id: currentRunId,
    },
    data: { superseded_by_run_id: null },
  });
  await tx.legacyDocument.updateMany({
    where: {
      ...openItems,
      migration_run_id: currentRunId,
      superseded_by_run_id: null,
    },
    data: { superseded_by_run_id: previousRunId },
  });
  await tx.migrationRun.updateMany({
    where: { id: currentRunId, tenant_id: tenantId },
    data: {
      manifest_json: {
        ...state.currentManifest,
        withdrawn_at: new Date().toISOString(),
      },
    },
  });
}
