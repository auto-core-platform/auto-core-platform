import { InternalServerErrorException } from '@nestjs/common';
import {
  type CreditNote,
  type CreditNoteItem,
  type Prisma,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { buildAuditLogCreateData } from '../prisma/prisma-audit.extension.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';

const CREDIT_NOTE_AUDIT_ENTITY = 'CreditNote';

type AuditedCreditNote = CreditNote & { items: CreditNoteItem[] };

/** "2 × Oil Filter (100.00 / 120.00)": description, then net / gross. */
function auditLine(item: CreditNoteItem): string {
  const line = item.snapshot as {
    description?: string;
    net?: string;
    gross?: string;
    credit_amount_net?: string;
  } | null;
  // An amount credit has no quantity (stored as 0).
  const quantity = line?.credit_amount_net
    ? ''
    : `${item.quantity.toString()} × `;
  return `${quantity}${line?.description ?? ''} (${line?.net} / ${line?.gross})`;
}

/**
 * The business values of a credit note. The document snapshot (customer and
 * seller data) and the PDF job columns stay out of the log.
 */
function creditNoteAuditValues(note: AuditedCreditNote, timeZone: string) {
  return {
    credit_number: note.credit_number,
    status: note.status,
    date: calendarDateInTimeZone(note.date, timeZone),
    reason: note.reason,
    total_net: note.total_net.toFixed(2),
    total_tax: note.total_tax.toFixed(2),
    total_gross: note.total_gross.toFixed(2),
    billing_error: note.billing_error,
    original_invoice_id: note.original_invoice_id,
    site_id: note.site_id,
    // Sorted: rewritten item rows come back in no fixed order.
    lines: note.items.map(auditLine).sort().join('; '),
    // AUT-2954: the counter document, once there is one.
    ...(note.reversal_number
      ? {
          reversal_number: note.reversal_number,
          reversal_date: note.reversal_date?.toISOString().slice(0, 10),
        }
      : {}),
  };
}

/**
 * Writes the history row of a credit note inside the caller's transaction.
 * CreditNote is not audited by the Prisma extension (it records no creates and
 * would log the PDF job's technical writes), so the service calls this itself.
 */
export async function recordCreditNoteAudit(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  change: {
    before: AuditedCreditNote | null;
    after: AuditedCreditNote;
    timeZone: string;
  },
): Promise<void> {
  const user = TenantContextStorage.getUser();
  if (!user?.tenantId) {
    throw new InternalServerErrorException(
      'Tenant context not initialised. Is the JwtAuthGuard applied?',
    );
  }
  const data = buildAuditLogCreateData({
    actor: {
      tenantId: user.tenantId,
      user,
      requestMeta: TenantContextStorage.getRequestMeta(),
    },
    model: CREDIT_NOTE_AUDIT_ENTITY,
    entityId: change.after.id,
    action: change.before ? 'UPDATE' : 'CREATE',
    before:
      change.before && creditNoteAuditValues(change.before, change.timeZone),
    after: creditNoteAuditValues(change.after, change.timeZone),
  });
  // An update that changes no business value is no history.
  if (!data) return;
  await tx.auditLog.create({
    data: data as Prisma.AuditLogUncheckedCreateInput,
  });
}
