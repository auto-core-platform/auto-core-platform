import { NotFoundException } from '@nestjs/common';
import {
  InvoiceStatus,
  Prisma,
  WorkshopOrderStatus,
  type CostBearer,
} from '@prisma/client';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { isSplitInvoicingEnabled } from '../invoices/invoice-split-creation.helpers.js';
import { workshopOrderNotInvoiced } from '../common/errors/invoice-state-errors.js';
import { hasLineOnNoValidInvoice } from './workshop-billed-lines.js';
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

type BilledInvoice = {
  id: string;
  cost_bearer: CostBearer;
  status: InvoiceStatus;
  createdAt: Date;
  fully_credited_at: Date | null;
  items: { workshop_task_line_item_id: string | null }[];
};

/**
 * AUT-2954: whether a fully credited invoice was billed again: a valid invoice for the same cost
 * bearer that bills one of its lines (a regenerated draft keeps its old creation time) or was created
 * after the credit note (lines may have been replaced since). A supplementary invoice from before the
 * credit note that bills other lines does not count.
 */
export function isCreditedInvoiceRebilled(
  credited: BilledInvoice,
  orderInvoices: BilledInvoice[],
): boolean {
  const creditedAt = credited.fully_credited_at;
  if (!creditedAt) return false;
  const lineIds = new Set(
    credited.items.flatMap((item) => item.workshop_task_line_item_id ?? []),
  );
  return orderInvoices.some(
    (invoice) =>
      invoice.id !== credited.id &&
      invoice.status !== InvoiceStatus.CANCELLED &&
      !invoice.fully_credited_at &&
      invoice.cost_bearer === credited.cost_bearer &&
      (invoice.createdAt > creditedAt ||
        invoice.items.some((item) =>
          lineIds.has(item.workshop_task_line_item_id ?? ''),
        )),
  );
}

export function billedInvoiceSelect(tenantId: string) {
  return {
    id: true,
    cost_bearer: true,
    status: true,
    createdAt: true,
    fully_credited_at: true,
    billing_round: true,
    items: {
      where: { tenant_id: tenantId },
      select: { workshop_task_line_item_id: true },
    },
  } satisfies Prisma.InvoiceSelect;
}

/**
 * AUT-2954: undoes the release above when the credit note is reversed: the invoice counts again and
 * its order returns to the round of its latest invoice. The caller has refused a rebilled invoice and
 * an order that is not completed or invoiced.
 */
export async function restoreReversedCreditInvoice(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  params: {
    tenantId: string;
    invoiceId: string;
    orderId: string;
    siteId: string;
  },
): Promise<void> {
  const { tenantId, invoiceId, orderId, siteId } = params;
  await tx.invoice.updateMany({
    where: { id: invoiceId, tenant_id: tenantId },
    data: { fully_credited_at: null },
  });
  const invoices = await tx.invoice.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: billedInvoiceSelect(tenantId),
  });
  // Another credited invoice still waits to be billed again: the order stays open for it.
  const waiting = invoices.some(
    (invoice) =>
      invoice.fully_credited_at &&
      !isCreditedInvoiceRebilled(invoice, invoices),
  );
  if (waiting) return;
  // Work added since the credit note: the order stays in the raised round and only that gets billed.
  const splitInvoicing = await isSplitInvoicingEnabled(tx, tenantId);
  if (
    await hasLineOnNoValidInvoice(
      tx,
      tenantId,
      orderId,
      invoices,
      splitInvoicing,
    )
  ) {
    return;
  }
  // A supplementary invoice lives in a later round than the restored one.
  const billingRound = Math.max(
    0,
    ...invoices
      .filter((invoice) => invoice.status !== InvoiceStatus.CANCELLED)
      .map((invoice) => invoice.billing_round),
  );
  await tx.workshopOrder.updateMany({
    where: {
      id: orderId,
      tenant_id: tenantId,
      billing_round: { gt: billingRound },
    },
    data: { billing_round: billingRound },
  });
  // A draft of the other cost bearer keeps the order waiting for it.
  const drafts = await tx.invoice.count({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: InvoiceStatus.DRAFT,
    },
  });
  if (drafts > 0) return;
  const restored = await tx.workshopOrder.updateMany({
    where: {
      id: orderId,
      tenant_id: tenantId,
      status: WorkshopOrderStatus.COMPLETED,
    },
    data: { status: WorkshopOrderStatus.INVOICED },
  });
  if (restored.count === 0) return;
  await appendWorkshopOrderStatusChangedIfSited(tx, domainEventStore, {
    tenantId,
    siteId,
    orderId,
    fromStatus: WorkshopOrderStatus.COMPLETED,
    toStatus: WorkshopOrderStatus.INVOICED,
  });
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
