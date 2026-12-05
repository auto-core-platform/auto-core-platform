import { ImportEntityType, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import { applyStandardTimeImportRow } from './labor-standard-time-import.apply.js';
import { planStandardTimeDryRun } from './labor-standard-time-import.dry-run.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Labor standard time imports (canonical labor_standard_times.csv). */
export class LaborStandardTimeImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.LABOR_STANDARD_TIME;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planStandardTimeDryRun(this.prisma, input, parsed);
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyStandardTimeImportRow(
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
}
