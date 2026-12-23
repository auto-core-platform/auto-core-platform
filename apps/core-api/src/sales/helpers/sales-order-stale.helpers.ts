import { ConflictException } from '@nestjs/common';
import {
  actorLabel,
  resolveAuditActors,
} from '../../audit/audit-actor.resolver.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

export const SALES_ORDER_STALE_CODE = 'SALES_ORDER_STALE';

type StaleOrderClient = Pick<
  PrismaService,
  'salesOrder' | 'auditLog' | 'tenantMember'
>;

/** True when the client loaded an older version of the order than the stored one. */
function isStaleSalesOrderVersion(
  storedUpdatedAt: Date,
  expectedUpdatedAt: string | undefined,
): boolean {
  return (
    expectedUpdatedAt !== undefined &&
    storedUpdatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()
  );
}

/** 409 for a save that is based on an outdated order, naming who changed it when the audit log knows. */
export async function salesOrderStaleConflict(
  prisma: StaleOrderClient,
  tenantId: string,
  orderId: string,
  expectedUpdatedAt: string,
): Promise<ConflictException> {
  const change = await prisma.auditLog.findFirst({
    where: {
      tenant_id: tenantId,
      entity_type: 'SalesOrder',
      entity_id: orderId,
      occurred_at: { gt: new Date(expectedUpdatedAt) },
    },
    orderBy: { occurred_at: 'desc' },
    select: { actor_user_id: true },
  });
  const actorId = change?.actor_user_id;
  const actors = await resolveAuditActors(prisma, tenantId, [actorId]);
  const changedBy = actorLabel(actorId ? actors.get(actorId) : undefined);
  return new ConflictException({
    code: SALES_ORDER_STALE_CODE,
    message: 'The sales order was changed since it was loaded.',
    ...(changedBy ? { changedBy } : {}),
  });
}

/** Pre-check of an update: rejects a save that names an older version than the loaded order. */
export async function assertSalesOrderNotStale(
  prisma: StaleOrderClient,
  tenantId: string,
  order: { id: string; updatedAt: Date },
  expectedUpdatedAt: string | undefined,
): Promise<void> {
  if (isStaleSalesOrderVersion(order.updatedAt, expectedUpdatedAt)) {
    throw await salesOrderStaleConflict(
      prisma,
      tenantId,
      order.id,
      expectedUpdatedAt!,
    );
  }
}

/**
 * After a guarded write matched no row: throws the stale conflict when the order is no longer at the loaded
 * version (or left the loaded site), else returns so the caller reports its own cause.
 */
export async function assertSalesOrderVersionCurrent(
  prisma: StaleOrderClient,
  order: { tenantId: string; id: string; siteId: string | null | undefined },
  expectedUpdatedAt: string | undefined,
): Promise<void> {
  if (expectedUpdatedAt === undefined) return;
  const current = await prisma.salesOrder.findFirst({
    where: {
      id: order.id,
      tenant_id: order.tenantId,
      site_id: order.siteId,
      updatedAt: new Date(expectedUpdatedAt),
    },
    select: { id: true },
  });
  if (!current) {
    throw await salesOrderStaleConflict(
      prisma,
      order.tenantId,
      order.id,
      expectedUpdatedAt,
    );
  }
}
