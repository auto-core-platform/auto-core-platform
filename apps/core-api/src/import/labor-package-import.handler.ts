import { ImportEntityType, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import { applyLaborPackageImportRow } from './labor-package-import.apply.js';
import { planLaborPackageDryRun } from './labor-package-import.dry-run.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Labor package imports: canonical labor_packages.csv (versions), then labor_package_items.csv. */
export class LaborPackageImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.LABOR_PACKAGE;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planLaborPackageDryRun(this.prisma, input, parsed);
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyLaborPackageImportRow(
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
