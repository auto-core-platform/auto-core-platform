import { AuditLogAction, InvoiceStatus, Prisma } from '@prisma/client';
import {
  actorLabel,
  resolveAuditActors,
} from '../../audit/audit-actor.resolver.js';
import {
  invoiceDraftStale,
  invoiceNotDraft,
} from '../../common/errors/invoice-state-errors.js';

/**
 * AUT-3323: why the guarded draft update matched no row. A draft that is still a draft was saved by someone else;
 * the name comes from the newest audit entry of the invoice.
 */
export async function draftUpdateRefusal(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
) {
  const current = await tx.invoice.findFirst({
    where: { id: invoiceId, tenant_id: tenantId },
    select: { status: true },
  });
  if (current?.status !== InvoiceStatus.DRAFT) return invoiceNotDraft();
  const last = await tx.auditLog.findFirst({
    where: {
      tenant_id: tenantId,
      entity_type: 'Invoice',
      entity_id: invoiceId,
      action: AuditLogAction.UPDATE,
    },
    orderBy: { occurred_at: 'desc' },
    select: { actor_user_id: true },
  });
  const actors = await resolveAuditActors(tx, tenantId, [last?.actor_user_id]);
  return invoiceDraftStale(actorLabel(actors.get(last?.actor_user_id ?? '')));
}
