import { ConflictException } from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import {
  actorLabel,
  resolveAuditActors,
} from '../audit/audit-actor.resolver.js';

export const PURCHASE_INVOICE_STALE_CODE = 'PURCHASE_INVOICE_STALE';
export const PURCHASE_INVOICE_ALREADY_POSTED_CODE =
  'PURCHASE_INVOICE_ALREADY_POSTED';

type ConflictClient = Pick<
  Prisma.TransactionClient,
  'purchaseInvoice' | 'auditLog' | 'tenantMember'
>;

/** Who made the matching change of the bill and when, as far as the audit log knows. */
async function findChange(
  tx: ConflictClient,
  tenantId: string,
  invoiceId: string,
  filter: Prisma.AuditLogWhereInput,
  order: 'asc' | 'desc',
): Promise<{ changedBy?: string; changedAt?: string }> {
  const change = await tx.auditLog.findFirst({
    where: {
      tenant_id: tenantId,
      entity_type: 'PurchaseInvoice',
      entity_id: invoiceId,
      ...filter,
    },
    orderBy: { occurred_at: order },
    select: { actor_user_id: true, occurred_at: true },
  });
  if (!change) return {};
  const actors = await resolveAuditActors(tx, tenantId, [change.actor_user_id]);
  const changedBy = actorLabel(actors.get(change.actor_user_id ?? ''));
  return {
    ...(changedBy ? { changedBy } : {}),
    changedAt: change.occurred_at.toISOString(),
  };
}

/** The audit rows of a change to this status. */
function statusChange(
  status: PurchaseInvoiceStatus,
): Prisma.AuditLogWhereInput {
  return {
    changed_fields: { array_contains: ['status'] },
    after: { path: ['status'], equals: status },
  };
}

async function alreadyPostedConflict(
  tx: ConflictClient,
  tenantId: string,
  invoiceId: string,
): Promise<ConflictException> {
  return new ConflictException({
    code: PURCHASE_INVOICE_ALREADY_POSTED_CODE,
    message: 'The bill was posted in the meantime.',
    // The first change to POSTED: later status changes are payments.
    ...(await findChange(
      tx,
      tenantId,
      invoiceId,
      statusChange(PurchaseInvoiceStatus.POSTED),
      'asc',
    )),
  });
}

async function staleConflict(
  tx: ConflictClient,
  tenantId: string,
  invoiceId: string,
  filter: Prisma.AuditLogWhereInput,
): Promise<ConflictException> {
  return new ConflictException({
    code: PURCHASE_INVOICE_STALE_CODE,
    message: 'The bill was changed in the meantime. Reload it.',
    ...(await findChange(tx, tenantId, invoiceId, filter, 'desc')),
  });
}

/**
 * Locks a draft for a change of its content and moves its revision on (AUT-3259). A change based on an older
 * revision, or on a bill that was posted or returned meanwhile, writes nothing and throws a 409. Returns false
 * when the tenant has no such bill.
 */
export async function claimDraftRevision(
  tx: ConflictClient,
  tenantId: string,
  invoiceId: string,
  expectedRevision: number | undefined,
): Promise<boolean> {
  const claimed = await tx.purchaseInvoice.updateMany({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      status: PurchaseInvoiceStatus.DRAFT,
      ...(expectedRevision === undefined
        ? {}
        : { draft_revision: expectedRevision }),
    },
    data: { draft_revision: { increment: 1 } },
  });
  if (claimed.count > 0) return true;

  const current = await tx.purchaseInvoice.findFirst({
    where: { id: invoiceId, tenant_id: tenantId },
    select: { status: true },
  });
  if (!current) return false;
  if (
    current.status === PurchaseInvoiceStatus.POSTED ||
    current.status === PurchaseInvoiceStatus.PAID
  ) {
    throw await alreadyPostedConflict(tx, tenantId, invoiceId);
  }
  // A returned or cancelled bill: who did that, not who saved its content last.
  throw await staleConflict(
    tx,
    tenantId,
    invoiceId,
    current.status === PurchaseInvoiceStatus.CANCELLED
      ? statusChange(PurchaseInvoiceStatus.CANCELLED)
      : { changed_fields: { array_contains: ['draft_revision'] } },
  );
}
