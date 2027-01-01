import { ImportEntityType, type Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import { applyPartSiteSettingRow } from './part-site-setting-import.apply.js';
import { planPartSiteSettingDryRun } from './part-site-setting-import.dry-run.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';

/** Settings of a part at one site: minimum stock and refill quantity (AUT-4903). */
export class PartSiteSettingImportHandler extends RowByRowImportHandler {
  readonly entityType = ImportEntityType.PART_SITE_SETTING;

  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    return planPartSiteSettingDryRun(this.prisma, input, parsed);
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyPartSiteSettingRow(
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
