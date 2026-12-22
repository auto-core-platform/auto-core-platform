import { ImportRowAction, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CustomerEmailMatch } from './customer-import.email-match.js';
import type { ImportJobOptions } from './import.types.js';

function chosenRow(
  normalized: Record<string, unknown>,
  match: CustomerEmailMatch,
  chosen: boolean,
  updateExisting: boolean,
) {
  const sameAction = updateExisting
    ? ImportRowAction.UPDATE
    : ImportRowAction.SKIP;
  return {
    action: chosen ? sameAction : ImportRowAction.CREATE,
    entity_id: chosen ? match.customer_id : null,
    normalized_json: {
      ...normalized,
      email: chosen ? match.email : null,
    } as Prisma.InputJsonValue,
  };
}

/**
 * Writes the Inhaber's "same customer" choice onto the dry-run rows before the job is locked, so
 * apply and undo see an ordinary update. Rows not chosen (any more) stay a customer of their own.
 */
export async function applySameCustomerChoices(
  prisma: PrismaService,
  tenantId: string,
  jobId: string,
  options: ImportJobOptions,
): Promise<void> {
  const rows = await prisma.importJobRow.findMany({
    where: {
      tenant_id: tenantId,
      import_job_id: jobId,
      normalized_json: { path: ['email_match', 'selectable'], equals: true },
    },
    select: { row_no: true, normalized_json: true },
  });
  const chosen = new Set(options.same_customer_row_numbers ?? []);
  for (const row of rows) {
    const normalized = row.normalized_json as Record<string, unknown> | null;
    const match = normalized?.email_match as CustomerEmailMatch | undefined;
    if (!normalized || !match?.selectable) {
      continue;
    }
    await prisma.importJobRow.updateMany({
      where: {
        tenant_id: tenantId,
        import_job_id: jobId,
        row_no: row.row_no,
      },
      data: chosenRow(
        normalized,
        match,
        chosen.has(row.row_no),
        options.update_existing === true,
      ),
    });
  }
}
