import { ImportEntityType, ImportJobStatus, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type { SerializedImportJob } from './import-job.serializer.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult, ImportJobTotals } from './import.types.js';
import { applyOpenWorkshopOrderRow } from './open-workshop-order-import.apply.js';
import { planOpenWorkshopOrderDryRun } from './open-workshop-order-import.dry-run.js';
import { checkOpenOrders } from './open-workshop-order-import.order-check.js';
import { openOrderFileKind } from './open-workshop-order-import.types.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Open orders of the old system: open_orders.csv, then open_order_tasks.csv, then open_order_lines.csv. */
export class OpenWorkshopOrderImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.OPEN_WORKSHOP_ORDER;
  readonly limitsOwnGroups = true;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planOpenWorkshopOrderDryRun(this.prisma, input, parsed);
  }

  /** The preview says which imported orders would not bill what their header announced. */
  finishCreate(input: {
    tenantId: string;
    jobId: string;
    rows: DryRunRowResult[];
    totals: ImportJobTotals;
  }): Promise<ImportJobTotals> {
    const { tenantId, jobId, rows, totals } = input;
    // A background job hands over its rows page by page; the check needs all of them stored and runs once.
    return rows.some((row) => row.row_no === totals.rows)
      ? this.addOrderCheck(
          tenantId,
          jobId,
          totals,
          ImportJobStatus.DRY_RUN_DONE,
        )
      : Promise.resolve(totals);
  }

  /** Checked again after the last row, because a line can still be refused while it is written. */
  async apply(input: ImportApplyInput): Promise<SerializedImportJob> {
    const job = await super.apply(input);
    if (job.status !== ImportJobStatus.APPLIED) return job;
    const totals = await this.addOrderCheck(
      input.tenantId,
      input.job.id,
      job.totals,
      ImportJobStatus.APPLIED,
    );
    return { ...job, totals };
  }

  /** Only for the lines file; orders and tasks alone are never complete. */
  private async addOrderCheck(
    tenantId: string,
    jobId: string,
    totals: ImportJobTotals,
    status: ImportJobStatus,
  ): Promise<ImportJobTotals> {
    const job = await this.prisma.importJob.findFirst({
      where: { tenant_id: tenantId, id: jobId },
      select: { source_system: true, mapping_json: true },
    });
    const mapping = job?.mapping_json as Record<string, string>;
    if (!job || openOrderFileKind(mapping) !== 'LINE') return totals;
    const checked: ImportJobTotals = {
      ...totals,
      open_orders: await checkOpenOrders(
        this.prisma,
        { tenantId, jobId, sourceSystem: job.source_system },
        { plannedLines: status === ImportJobStatus.DRY_RUN_DONE },
      ),
    };
    // A background dry run is not in this status yet and stores the returned totals itself.
    await this.prisma.importJob.updateMany({
      where: { tenant_id: tenantId, id: jobId, status },
      data: { totals_json: checked },
    });
    return checked;
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
    isLastAttempt: boolean,
  ): Promise<void | readonly string[]> {
    return applyOpenWorkshopOrderRow(
      tx,
      {
        tenantId: input.tenantId,
        job: input.job,
        actorUserId: input.actorUserId,
        audit: this.audit,
        isLastAttempt,
      },
      row,
    );
  }
}
