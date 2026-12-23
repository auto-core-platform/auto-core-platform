import { NotFoundException } from '@nestjs/common';
import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { workshopOrderNotInvoiced } from '../common/errors/invoice-state-errors.js';
import { appendWorkshopOrderStatusChangedIfSited } from './workshop-domain-event.helpers.js';

/**
 * AUT-4049: an invoiced order goes back to COMPLETED and starts its next billing round.
 * Stock stays as it is: consumed parts stay consumed. Returns false when the order is not INVOICED.
 */
async function reopenInvoicedOrder(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  params: { tenantId: string; orderId: string; siteId: string },
): Promise<boolean> {
  const { tenantId, orderId, siteId } = params;
  const reopened = await tx.workshopOrder.updateMany({
    where: {
      id: orderId,
      tenant_id: tenantId,
      status: WorkshopOrderStatus.INVOICED,
    },
    data: {
      status: WorkshopOrderStatus.COMPLETED,
      billing_round: { increment: 1 },
    },
  });
  if (reopened.count === 0) return false;
  await appendWorkshopOrderStatusChangedIfSited(tx, domainEventStore, {
    tenantId,
    siteId,
    orderId,
    fromStatus: WorkshopOrderStatus.INVOICED,
    toStatus: WorkshopOrderStatus.COMPLETED,
  });
  return true;
}

/** AUT-4049: a fully credited invoice no longer counts, and its order can be billed again. */
export async function releaseFullyCreditedInvoice(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  params: {
    tenantId: string;
    invoiceId: string;
    orderId: string;
    /** The invoice's site, which is the site of its order. */
    siteId: string;
    creditedAt: Date;
  },
): Promise<void> {
  const { tenantId, invoiceId, orderId, siteId, creditedAt } = params;
  await tx.invoice.updateMany({
    where: { id: invoiceId, tenant_id: tenantId, fully_credited_at: null },
    data: { fully_credited_at: creditedAt },
  });
  const reopened = await reopenInvoicedOrder(tx, domainEventStore, {
    tenantId,
    orderId,
    siteId,
  });
  // Split invoicing: the order may still wait for another draft; the credited bearer still needs a new round.
  if (!reopened) {
    await tx.workshopOrder.updateMany({
      where: { id: orderId, tenant_id: tenantId },
      data: { billing_round: { increment: 1 } },
    });
  }
}

/** AUT-4049: reopens an invoiced order so that new lines can be billed as an additional invoice. */
export async function executeStartSupplementaryBilling(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  params: { tenantId: string; orderId: string; siteId: string },
) {
  const { tenantId, orderId, siteId } = params;
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { id: true },
  });
  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  if (!(await reopenInvoicedOrder(tx, domainEventStore, params))) {
    throw workshopOrderNotInvoiced();
  }
  return { id: orderId, status: WorkshopOrderStatus.COMPLETED };
}
