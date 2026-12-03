import { ImportEntityType, ImportJobStatus, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type { SerializedImportJob } from './import-job.serializer.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  applyPartImportRow,
  resolvePartSupersessions,
} from './part-import.apply.js';
import { planPartDryRun } from './part-import.dry-run.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Parts master-data imports into CatalogItem + optional VendorArticle (canonical parts.csv). */
export class PartImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.PART;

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
    if (result.status === ImportJobStatus.APPLIED) {
      await resolvePartSupersessions(
        this.prisma,
        input.tenantId,
        input.job.source_system,
        input.rows,
      );
    }
    return result;
  }
}
