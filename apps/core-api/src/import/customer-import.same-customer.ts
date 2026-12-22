import { ImportRowAction, Prisma } from '@prisma/client';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import type { CustomerEmailMatch } from './customer-import.email-match.js';
import type { ImportJobOptions } from './import.types.js';

const WRITE_BATCH_SIZE = 50;

type StoredRow = { row_no: number; normalized_json: Prisma.JsonValue };

function chosenData(row: StoredRow, updateExisting: boolean) {
  const normalized = row.normalized_json as Record<string, unknown>;
  const match = normalized.email_match as Partial<CustomerEmailMatch> & {
    vendor_id?: string;
  };
  return {
    action: updateExisting ? ImportRowAction.UPDATE : ImportRowAction.SKIP,
    entity_id: match.customer_id ?? match.vendor_id ?? null,
    normalized_json: {
      ...normalized,
      email: match.email,
    } as Prisma.InputJsonValue,
  };
}

/**
 * Writes the "same customer" or "same supplier" choice onto the dry-run rows, so apply and undo see an
 * ordinary row. Runs inside the apply-lock transaction of a job that still was a dry run: every
 * row is still its own customer then, so only the chosen rows differ and are written.
 */
export async function applySameCustomerChoices(
  tx: Prisma.TransactionClient,
  tenantId: string,
  jobId: string,
  options: ImportJobOptions,
): Promise<void> {
  const chosen = options.same_customer_row_numbers ?? [];
  if (chosen.length === 0) {
    return;
  }
  const rows = await tx.importJobRow.findMany({
    where: {
      tenant_id: tenantId,
      import_job_id: jobId,
      row_no: { in: chosen },
      normalized_json: { path: ['email_match', 'selectable'], equals: true },
    },
    select: { row_no: true, normalized_json: true },
  });
  await chunkedPromiseAll(
    rows,
    (row) =>
      tx.importJobRow.updateMany({
        where: {
          tenant_id: tenantId,
          import_job_id: jobId,
          row_no: row.row_no,
        },
        data: chosenData(row, options.update_existing === true),
      }),
    WRITE_BATCH_SIZE,
  );
}
