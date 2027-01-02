import { ImportEntityType, ImportJobStatus, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import { IMPORT_SET_APPLY_BATCH_SIZE } from './import.constants.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportJobTotals,
} from './import.types.js';
import {
  applyLegacyDocumentImportRow,
  createLegacyDocumentImportRows,
  type LegacyDocumentApplyContext,
} from './legacy-document-import.apply.js';
import { planLegacyDocumentDryRun } from './legacy-document-import.dry-run.js';
import { CorrectedInvoiceFileIndex } from './legacy-document-import.corrections.js';
import { addDocumentTotals } from './legacy-document-import.totals.js';
import type { LegacyImportEntityType } from './legacy-document-import.logic.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Read-only legacy history (documents and their lines); never creates ACP invoices. */
abstract class LegacyDocumentImportHandler extends RowByRowImportHandler {
  abstract override readonly entityType: LegacyImportEntityType;
  readonly applyBatchSize = IMPORT_SET_APPLY_BATCH_SIZE;
  private readonly fileInvoices = new CorrectedInvoiceFileIndex();

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planLegacyDocumentDryRun(
      this.prisma,
      this.entityType,
      input,
      parsed,
      this.fileInvoices,
    );
  }

  /** Legacy invoices: year-month totals and their difference to the manifest control sums. */
  async finishCreate(input: {
    tenantId: string;
    jobId: string;
    rows: DryRunRowResult[];
    totals: ImportJobTotals;
  }): Promise<ImportJobTotals> {
    if (this.entityType !== ImportEntityType.LEGACY_INVOICE) {
      return input.totals;
    }
    const job = await this.prisma.importJob.findFirst({
      where: { tenant_id: input.tenantId, id: input.jobId },
      select: { options_json: true },
    });
    const options = (job?.options_json ?? {}) as ImportJobOptions;
    const totals = addDocumentTotals(
      input.totals,
      input.rows,
      options.document_totals_control ?? null,
    );
    // A sync dry run stored its totals before this hook; a background job persists the returned totals itself.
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
    return applyLegacyDocumentImportRow(tx, this.applyContext(input), row);
  }

  protected override createRows(
    tx: Prisma.TransactionClient,
    rows: ImportApplyRow[],
    input: ImportApplyInput,
  ): Promise<ReadonlyMap<number, string>> {
    return createLegacyDocumentImportRows(tx, this.applyContext(input), rows);
  }

  private applyContext(input: ImportApplyInput): LegacyDocumentApplyContext {
    return {
      tenantId: input.tenantId,
      job: input.job,
      actorUserId: input.actorUserId,
      audit: this.audit,
      entityType: this.entityType,
    };
  }
}

/** Posted invoices and credit memos (legacy_documents.csv plus its lines). */
export class LegacyInvoiceImportHandler extends LegacyDocumentImportHandler {
  readonly entityType = ImportEntityType.LEGACY_INVOICE;
}

/** Service orders, quotes, warranty claims, contracts, tyre orders and history summaries. */
export class LegacyServiceOrderImportHandler extends LegacyDocumentImportHandler {
  readonly entityType = ImportEntityType.LEGACY_SERVICE_ORDER;
}
