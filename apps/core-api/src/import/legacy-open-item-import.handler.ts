import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import {
  ImportEntityType,
  ImportJobStatus,
  ImportRowAction,
  MigrationRunStatus,
  type Prisma,
} from '@prisma/client';
import type { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ParsedCsv } from './csv-parse.util.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { RowByRowApplyRunner } from './import-row-apply.runner.js';
import type { SerializedImportJob } from './import-job.serializer.js';
import type {
  ImportApplyInput,
  ImportApplyJob,
  ImportApplyPreparation,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportJobTotals,
} from './import.types.js';
import {
  applyLegacyOpenItemRow,
  publishOpenItemSnapshot,
} from './legacy-open-item-import.apply.js';
import {
  loadOpenItemComparison,
  needsSnapshotConfirmation,
} from './legacy-open-item-import.comparison.js';
import {
  loadCurrentSnapshotDays,
  planLegacyOpenItemDryRun,
} from './legacy-open-item-import.dry-run.js';
import type { NormalizedOpenItemRow } from './legacy-open-item-import.logic.js';
import { planTechnicalRetry } from './import-technical-retry.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Legacy open items (canonical open_items.csv): a read-only snapshot per run, never invoices or payments. */
export class LegacyOpenItemImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.LEGACY_OPEN_ITEM;

  constructor(
    prisma: PrismaService,
    audit: ImportAuditWriter,
    rowRunner: RowByRowApplyRunner,
    private readonly realtime: Pick<
      DashboardRealtimeService,
      'emitEntityUpdated'
    >,
  ) {
    super(prisma, audit, rowRunner);
  }

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planLegacyOpenItemDryRun(this.prisma, input, parsed);
  }

  /**
   * Adds the comparison with the current snapshot. A file with error rows gets none: it is never
   * applied and its counts would be incomplete. The background dry run calls this once per row
   * batch; the comparison reads all rows itself, so later calls keep it.
   */
  async finishCreate(input: {
    tenantId: string;
    jobId: string;
    totals: ImportJobTotals;
  }): Promise<ImportJobTotals> {
    const { tenantId, jobId, totals } = input;
    if (totals.error > 0 || totals.open_items_comparison) {
      return totals;
    }
    const job = await this.prisma.importJob.findFirst({
      where: { tenant_id: tenantId, id: jobId },
      select: { id: true, source_system: true },
    });
    const comparison = job
      ? await loadOpenItemComparison(this.prisma, tenantId, job)
      : null;
    if (!comparison) {
      return totals;
    }
    const withComparison = { ...totals, open_items_comparison: comparison };
    // As for stock openings: the sync dry run already stored its totals.
    await this.prisma.importJob.updateMany({
      where: {
        tenant_id: tenantId,
        id: jobId,
        status: ImportJobStatus.DRY_RUN_DONE,
      },
      data: { totals_json: withComparison },
    });
    return withComparison;
  }

  /**
   * Refuses error rows, then every replacement the apply request has not confirmed. The comparison
   * with the current items reads both sides whole, so it runs once before the lock, not per batch.
   */
  async prepareApply(input?: {
    tenantId: string;
    job: ImportApplyJob;
    effectiveOptions: ImportJobOptions;
    inWorker?: boolean;
  }): Promise<ImportApplyPreparation> {
    if (input) {
      const { tenantId, job, effectiveOptions, inWorker } = input;
      await this.assertNoErrorRows(tenantId, job.id);
      if (effectiveOptions.accept_older_snapshot !== true) {
        await this.assertNotOlderThanCurrent(tenantId, job.id);
      }
      if (!inWorker && effectiveOptions.accept_snapshot_replacement !== true) {
        await this.assertReplacementConfirmed(tenantId, job);
      }
    }
    return super.prepareApply();
  }

  /**
   * An older file replaces a newer current snapshot only with an explicit confirmation. The check
   * runs against the snapshot that is current now, not the one the dry-run saw.
   */
  private async assertNotOlderThanCurrent(
    tenantId: string,
    jobId: string,
  ): Promise<void> {
    const row = await this.prisma.importJobRow.findFirst({
      where: {
        tenant_id: tenantId,
        import_job_id: jobId,
        action: ImportRowAction.CREATE,
      },
      orderBy: { row_no: 'asc' },
      select: { normalized_json: true },
    });
    const item = row?.normalized_json as Pick<
      NormalizedOpenItemRow,
      'balance_as_of' | 'legal_entity_id'
    > | null;
    const current = item?.legal_entity_id
      ? (await loadCurrentSnapshotDays(this.prisma, tenantId)).get(
          item.legal_entity_id,
        )
      : undefined;
    if (item && current && item.balance_as_of < current) {
      throw new BadRequestException({
        code: IMPORT_ERROR_CODES.OLDER_SNAPSHOT_REQUIRES_CONFIRMATION,
        message: 'An older snapshot replaces the current one only if confirmed',
      });
    }
  }

  /** Checked against the snapshot that is current now, not the one the dry-run saw. */
  private async assertReplacementConfirmed(
    tenantId: string,
    job: ImportApplyJob,
  ): Promise<void> {
    const comparison = await loadOpenItemComparison(this.prisma, tenantId, job);
    if (needsSnapshotConfirmation(comparison)) {
      throw new BadRequestException({
        code: IMPORT_ERROR_CODES.SNAPSHOT_REPLACEMENT_REQUIRES_CONFIRMATION,
        message:
          'A large drop or a change of source system must be confirmed before it replaces the current open items',
      });
    }
  }

  /**
   * An incomplete snapshot is never published, so a job with stored business error rows is refused
   * before it is locked: the check covers the whole file, not just one apply batch. Technical row
   * failures (deadlock, lost connection, lease) are retried by a re-apply and do not count.
   */
  private async assertNoErrorRows(
    tenantId: string,
    jobId: string,
  ): Promise<void> {
    const errorRows = await this.prisma.importJobRow.findMany({
      where: {
        tenant_id: tenantId,
        import_job_id: jobId,
        action: ImportRowAction.ERROR,
      },
      select: { row_no: true, entity_id: true, errors_json: true },
    });
    const technical = planTechnicalRetry(errorRows).count;
    if (errorRows.length - technical > 0) {
      throw new BadRequestException({
        code: IMPORT_ERROR_CODES.OPEN_ITEM_SNAPSHOT_HAS_ERRORS,
        message:
          'Open items with error rows are not applied: fix the file and import it again',
      });
    }
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyLegacyOpenItemRow(
      tx,
      {
        tenantId: input.tenantId,
        job: input.job,
        actorUserId: input.actorUserId,
        audit: this.audit,
      },
      row,
    );
  }

  /** Creates the migration run that owns this job's snapshot (once per job). */
  private async ensureRun(input: ImportApplyInput): Promise<string | null> {
    const { tenantId, job } = input;
    const stored = await this.prisma.importJob.findFirst({
      where: { id: job.id, tenant_id: tenantId },
      select: { migration_run_id: true, file_sha256: true, file_name: true },
    });
    if (!stored || stored.migration_run_id) {
      return stored?.migration_run_id ?? null;
    }
    const items = input.rows
      .filter((row) => row.action === ImportRowAction.CREATE)
      .map((row) => row.normalized_json as unknown as NormalizedOpenItemRow);
    if (items.length === 0) {
      return null;
    }
    const manifest = {
      kind: 'open_items_snapshot',
      open_items_as_of: items[0].balance_as_of,
    };
    const run = await this.prisma.migrationRun.create({
      data: {
        tenant_id: tenantId,
        source_system: job.source_system,
        legal_entity_id: items[0].legal_entity_id as string,
        name: `Open items ${items[0].balance_as_of}`,
        cutover_date: new Date(
          `${(job.options_json as { cutover_date?: string } | null)?.cutover_date ?? items[0].balance_as_of}T00:00:00.000Z`,
        ),
        status: MigrationRunStatus.DRY_RUN_DONE,
        manifest_json: manifest,
        manifest_sha256: createHash('sha256')
          .update(stored.file_sha256)
          .digest('hex'),
      },
    });
    await this.prisma.importJob.updateMany({
      where: { id: job.id, tenant_id: tenantId },
      data: { migration_run_id: run.id },
    });
    return run.id;
  }

  async apply(input: ImportApplyInput): Promise<SerializedImportJob> {
    const runId = await this.ensureRun(input);
    const result = await super.apply(input);
    if (runId && result.status === ImportJobStatus.APPLIED) {
      const failed = await this.prisma.importJobRow.count({
        where: {
          tenant_id: input.tenantId,
          import_job_id: input.job.id,
          action: ImportRowAction.ERROR,
        },
      });
      // A snapshot with a blocked row is incomplete and never replaces the current one.
      if (failed === 0) {
        const published = await this.prisma.$transaction((tx) =>
          publishOpenItemSnapshot(tx, input.tenantId, runId),
        );
        // After the commit: one event per published snapshot, so open lists reload (AUT-2985).
        if (published) {
          this.realtime.emitEntityUpdated(input.tenantId, {
            type: 'LEGACY_OPEN_ITEM_SNAPSHOT',
            action: 'UPDATED',
            entityId: runId,
            ...(published.asOf ? { asOf: published.asOf } : {}),
          });
        }
      }
    }
    return result;
  }
}
