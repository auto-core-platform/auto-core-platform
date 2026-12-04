import { ImportEntityType, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';
import { applyTyreSetImportRow } from './tyre-set-import.apply.js';
import { planTyreSetDryRun } from './tyre-set-import.dry-run.js';

/** Stored tyre set imports (canonical tyre_sets.csv). */
export class TyreSetImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.TYRE_SET;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planTyreSetDryRun(this.prisma, input, parsed);
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyTyreSetImportRow(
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
