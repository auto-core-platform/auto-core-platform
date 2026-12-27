import {
  AuditLogAction,
  PurchaseInvoiceStatus,
  type Prisma,
} from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import { resolveActorLabel } from '../common/utils/actor-label.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** AUT-3266: history entry of a document handed in after posting. */
export const LATE_DOCUMENT_AUDIT_SOURCE =
  'purchase-invoice-document-late-upload';

/** A posted or paid bill without a document takes one exactly once; cancelled bills never. */
export const LATE_DOCUMENT_STATUSES: PurchaseInvoiceStatus[] = [
  PurchaseInvoiceStatus.POSTED,
  PurchaseInvoiceStatus.PAID,
];

export async function recordLateDocument(
  audit: AuditService,
  tx: Prisma.TransactionClient,
  invoiceId: string,
  filename: string,
): Promise<void> {
  await audit.recordTenantMutation(
    {
      entityType: 'PurchaseInvoice',
      entityId: invoiceId,
      action: AuditLogAction.UPDATE,
      source: LATE_DOCUMENT_AUDIT_SOURCE,
      before: { document_filename: null },
      after: { document_filename: filename },
      diff: { document_filename: { before: null, after: filename } },
    },
    tx,
  );
}

/** Adds who handed the document in after posting; a document attached on the draft stays as it is. */
export async function withLateDocumentActor<
  T extends { id: string; status: string; document: object | null },
>(prisma: PrismaService, tenantId: string, invoice: T) {
  if (!invoice.document || invoice.status === PurchaseInvoiceStatus.DRAFT) {
    return invoice;
  }
  const entry = await prisma.auditLog.findFirst({
    where: {
      tenant_id: tenantId,
      entity_type: 'PurchaseInvoice',
      entity_id: invoice.id,
      source: LATE_DOCUMENT_AUDIT_SOURCE,
    },
    select: { actor_user_id: true },
  });
  if (!entry) return invoice;
  const user = entry.actor_user_id
    ? await prisma.user.findFirst({
        where: { id: entry.actor_user_id },
        select: {
          firstName: true,
          lastName: true,
          employees: {
            where: { tenant_id: tenantId },
            select: { tenant_id: true, name: true },
          },
        },
      })
    : null;
  return {
    ...invoice,
    document: {
      ...invoice.document,
      addedAfterPosting: true,
      addedBy: resolveActorLabel(user, tenantId),
    },
  };
}
