import { ImportEntityType, type Prisma } from '@prisma/client';
import { applySameCustomerChoices } from './customer-import.same-customer.js';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult, ImportJobOptions } from './import.types.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';
import { applyVendorImportRow } from './vendor-import.apply.js';
import { planVendorDryRun } from './vendor-import.dry-run.js';

/** Vendor master-data imports (canonical vendors.csv). */
export class VendorImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.VENDOR;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planVendorDryRun(this.prisma, input, parsed);
  }

  onDryRunLocked(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; jobId: string; options: ImportJobOptions },
  ): Promise<void> {
    return applySameCustomerChoices(
      tx,
      input.tenantId,
      input.jobId,
      input.options,
    );
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyVendorImportRow(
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
