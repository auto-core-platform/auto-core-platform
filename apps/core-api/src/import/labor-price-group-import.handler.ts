import { ImportEntityType, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import { applyLaborPriceGroupImportRow } from './labor-price-group-import.apply.js';
import { planLaborPriceGroupDryRun } from './labor-price-group-import.dry-run.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Labor price group imports (canonical labor_price_groups.csv). */
export class LaborPriceGroupImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.LABOR_PRICE_GROUP;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planLaborPriceGroupDryRun(this.prisma, input, parsed);
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyLaborPriceGroupImportRow(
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
