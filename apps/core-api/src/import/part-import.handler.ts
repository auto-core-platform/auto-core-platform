import {
  ImportEntityType,
  ImportJobStatus,
  ImportRowAction,
  type Prisma,
} from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import { toImportApplyRow } from './import-job.store.js';
import type { SerializedImportJob } from './import-job.serializer.js';
import type {
  ImportApplyInput,
  ImportApplyPreparation,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import { assertPriceLossesAccepted } from './import-price-check.js';
import type { DryRunRowResult, ImportJobOptions } from './import.types.js';
import {
  applyPartImportRow,
  resolvePartSupersessions,
} from './part-import.apply.js';
import { planPartDryRun } from './part-import.dry-run.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Parts master-data imports into CatalogItem + optional VendorArticle (canonical parts.csv). */
export class PartImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.PART;

  /** Parts priced at or below cost need a confirmation before anything is written. */
  override prepareApply(input?: {
    rows: ImportApplyRow[];
    applyOptions?: ImportJobOptions;
  }): Promise<ImportApplyPreparation> {
    assertPriceLossesAccepted(input?.rows ?? [], input?.applyOptions);
    return super.prepareApply();
  }

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planPartDryRun(this.prisma, input, parsed);
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyPartImportRow(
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

  override async apply(input: ImportApplyInput): Promise<SerializedImportJob> {
    const result = await super.apply(input);
    if (result.status !== ImportJobStatus.APPLIED) {
      return result;
    }
    const persisted = await this.prisma.importJobRow.findMany({
      where: {
        tenant_id: input.tenantId,
        import_job_id: input.job.id,
        action: { in: [ImportRowAction.CREATE, ImportRowAction.UPDATE] },
      },
      orderBy: { row_no: 'asc' },
    });
    await resolvePartSupersessions(
      this.prisma,
      input.tenantId,
      input.job.source_system,
      persisted.map(toImportApplyRow),
    );
    return result;
  }
}
