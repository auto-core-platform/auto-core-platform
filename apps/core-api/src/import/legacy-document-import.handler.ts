import { ImportEntityType, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import { applyLegacyDocumentImportRow } from './legacy-document-import.apply.js';
import { planLegacyDocumentDryRun } from './legacy-document-import.dry-run.js';
import type { LegacyImportEntityType } from './legacy-document-import.logic.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Read-only legacy history (documents and their lines); never creates ACP invoices. */
abstract class LegacyDocumentImportHandler extends RowByRowImportHandler {
  abstract override readonly entityType: LegacyImportEntityType;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planLegacyDocumentDryRun(
      this.prisma,
      this.entityType,
      input,
      parsed,
    );
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyLegacyDocumentImportRow(
      tx,
      {
        tenantId: input.tenantId,
        job: input.job,
        actorUserId: input.actorUserId,
        audit: this.audit,
        entityType: this.entityType,
      },
      row,
    );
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
