import { ImportEntityType, ImportJobStatus, type Prisma } from '@prisma/client';
import type { LedgerService } from '../inventory/ledger.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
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
import { addStockValueTotals } from './stock-opening-import.totals.js';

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
    const job = await this.prisma.importJob.findFirst({
      where: { tenant_id: input.tenantId, id: input.jobId },
      select: { options_json: true },
    });
    const options = (job?.options_json ?? {}) as {
      stock_value_control?: string;
    };
    const totals = addStockValueTotals(
      input.totals,
      input.rows,
      options.stock_value_control ?? null,
    );
    // The sync dry run stored its totals before this hook; a background job is not
    // DRY_RUN_DONE yet and persists the returned totals itself.
    await this.prisma.importJob.updateMany({
      where: {
        tenant_id: input.tenantId,
        id: input.jobId,
        status: ImportJobStatus.DRY_RUN_DONE,
      },
      data: { totals_json: totals },
    });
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
