import { ImportEntityType, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  applyPartMonthlyQuantityRow,
  applyPartSiteHistoryRow,
} from './part-history-import.apply.js';
import {
  planPartMonthlyQuantityDryRun,
  planPartSiteHistoryDryRun,
} from './part-history-import.dry-run.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Last issue, last receipt and first receipt of a part at one site before ACP (AUT-4904). */
export class PartSiteHistoryImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.PART_SITE_HISTORY;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planPartSiteHistoryDryRun(this.prisma, input, parsed);
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyPartSiteHistoryRow(tx, input.tenantId, row);
  }
}

/** Quantity of a part sold or used per site and month before ACP (AUT-4904). */
export class PartMonthlyQuantityImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.PART_SITE_MONTHLY_QUANTITY;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planPartMonthlyQuantityDryRun(this.prisma, input, parsed);
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyPartMonthlyQuantityRow(tx, input.tenantId, row);
  }
}
