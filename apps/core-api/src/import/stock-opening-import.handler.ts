import { ImportEntityType, type Prisma } from '@prisma/client';
import type { LedgerService } from '../inventory/ledger.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  loadImportJobOptions,
  storeDryRunTotals,
} from './import-dry-run-slice.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { RowByRowApplyRunner } from './import-row-apply.runner.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult, ImportJobTotals } from './import.types.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';
import { applyStockOpeningRow } from './stock-opening-import.apply.js';
import { planStockOpeningDryRun } from './stock-opening-import.dry-run.js';
import {
  addOtherDateTotals,
  addStockValueTotals,
} from './stock-opening-import.totals.js';

/** Opening stock imports (canonical stock_opening.csv) posted as INITIAL_BALANCE ledger entries. */
export class StockOpeningImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.STOCK_OPENING_BALANCE;

  constructor(
    prisma: PrismaService,
    audit: ImportAuditWriter,
    rowRunner: RowByRowApplyRunner,
    private readonly ledger: LedgerService,
  ) {
    super(prisma, audit, rowRunner);
  }

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planStockOpeningDryRun(this.prisma, input, parsed);
  }

  /** Adds the stock value of the planned rows and its difference to the manifest control sum. */
  async finishCreate(input: {
    tenantId: string;
    jobId: string;
    rows: DryRunRowResult[];
    totals: ImportJobTotals;
  }): Promise<ImportJobTotals> {
    const options = await loadImportJobOptions<{
      stock_value_control?: string;
    }>(this.prisma, input.tenantId, input.jobId);
    const totals = addStockValueTotals(
      addOtherDateTotals(input.totals, input.rows),
      input.rows,
      options.stock_value_control ?? null,
    );
    await storeDryRunTotals(this.prisma, input.tenantId, input.jobId, totals);
    return totals;
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyStockOpeningRow(
      tx,
      {
        tenantId: input.tenantId,
        job: input.job,
        actorUserId: input.actorUserId,
        audit: this.audit,
        ledger: this.ledger,
      },
      row,
    );
  }
}
