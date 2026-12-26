import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import {
  applyDownPayments,
  markPaidWhenPrepaid,
} from './down-payment-settlement.js';
import { assertEstimateApprovedOrAcknowledged } from '../workshop/workshop-estimate-approval-gate.js';
import { appendWorkshopOrderStatusChangedDomainEvent } from '../workshop/workshop-domain-event.helpers.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  CostBearer,
  InvoiceStatus,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  assertInvoiceHasSourceDocument,
  type InvoiceSnapshotCommitService,
} from './invoice-snapshot-commit.service.js';
import {
  type EInvoicePreflight,
  openEInvoiceCommit,
} from '../e-invoice/e-invoice-commit.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import { reloadInvoiceForResponse } from './invoice-reload.helpers.js';
import { generateInvoiceNumber } from '../sales/helpers/invoice-number.helpers.js';
import { extendEstimateRetentionForInvoicedOrder } from '../workshop/workshop-estimate-retention.helpers.js';
import type { AuditService } from '../audit/audit.service.js';
import type { IssueInvoiceDto } from './dto/issue-invoice.dto.js';
import { assertPayerReferencesPresent } from './invoice-payer-reference.helpers.js';
import {
  assertDraftMatchesOrder,
  loadLockedOrderForDraft,
} from './invoice-draft-staleness.helpers.js';
import { assertNoLineMissingOnIssuedInvoices } from '../workshop/workshop-billed-lines.js';
import { isBlockExceptedForOrder } from '../customer/customer-block-exception.helpers.js';
import { assertCustomerNotBlocked } from '../customer/customer-block.helpers.js';
import { invoiceNotDraft } from '../common/errors/invoice-state-errors.js';
import {
  allowedInvoiceTaxRates,
  assertInvoiceLineTaxRateAllowed,
  resolveInvoiceTaxCountry,
} from '../sales/helpers/invoice-item-validation.helpers.js';
import { orderPayerOf } from './payer/order-payer.js';
import { refreshDraftClaimLinks } from './invoice-claim-links.js';
import { isSplitInvoicingEnabled } from './invoice-split-creation.helpers.js';

export function assertInvoiceEligibleForIssue(invoice: {
  status: InvoiceStatus;
  workshop_order_id: string | null;
  sales_order_id?: string | null;
  vehicle_sale_id?: string | null;
}): void {
  if (!invoice.workshop_order_id) {
    throw new BadRequestException('Invoice is not linked to a workshop order');
  }

  if (invoice.status !== InvoiceStatus.DRAFT) {
    throw invoiceNotDraft();
  }

  assertInvoiceHasSourceDocument({
    status: invoice.status,
    workshop_order_id: invoice.workshop_order_id,
    sales_order_id: invoice.sales_order_id ?? null,
    vehicle_sale_id: invoice.vehicle_sale_id ?? null,
  });
}

export const INVOICE_BILL_TO_CHANGED_CODE = 'INVOICE_BILL_TO_CHANGED';

/** The draft was made out to the payer of that moment; it must still be the order's payer when it is issued. */
export function assertInvoicePayerMatchesOrder(invoice: {
  customer_id: string;
  cost_bearer?: CostBearer | null;
  workshop_order?: {
    customer_id: string | null;
    bill_to_customer_id: string | null;
  } | null;
}): void {
  const order = invoice.workshop_order;
  // AUT-640: warranty/goodwill invoices go to the configured payer, not the order's bill-to.
  if (
    !order ||
    (invoice.cost_bearer && invoice.cost_bearer !== CostBearer.CUSTOMER)
  ) {
    return;
  }
  const payerId = orderPayerOf(order).customerId;
  if (payerId !== invoice.customer_id) {
    throw new ConflictException({
      code: INVOICE_BILL_TO_CHANGED_CODE,
      message:
        'The bill-to customer of the order changed after the draft was created. Create the draft again.',
    });
  }
}

/** AUT-4051: a task added after the draft reopens the order; the draft cannot be issued until it is done. */
export function assertOrderCompletedForIssue(order: {
  status: WorkshopOrderStatus;
}): void {
  if (order.status !== WorkshopOrderStatus.COMPLETED) {
    throw new ConflictException({
      code: 'INVOICE_ISSUE_ORDER_NOT_COMPLETED',
      message:
        'The workshop order is not completed. Finish all tasks before issuing the invoice.',
    });
  }
}

export async function executeIssueInvoice(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    invoiceId: string;
    snapshotCommit: InvoiceSnapshotCommitService;
    override?: IssueInvoiceDto;
    userRole?: string | null;
    userId?: string | null;
    auditService?: AuditService;
    domainEventStore: DomainEventStoreService;
    /** AUT-2424: invoices of other locations are not found. */
    authorizedSiteIds: string[];
    /** AUT-4295: the validated e-invoice candidate; null for an ordinary issue. */
    eInvoicePreflight?: EInvoicePreflight | null;
  },
) {
  const {
    tenantId,
    authorizedSiteIds,
    invoiceId,
    snapshotCommit,
    override,
    userRole,
    userId,
    auditService,
    domainEventStore,
  } = params;

  const initialInvoice = await tx.invoice.findFirst({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      site_id: { in: authorizedSiteIds },
    },
    include: {
      items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
      customer: true,
      vehicle: true,
      workshop_order: true,
    },
  });

  if (!initialInvoice) {
    throw new NotFoundException('Invoice not found');
  }

  assertInvoiceEligibleForIssue(initialInvoice);

  // AUT-2422: task rows are locked first (as in draft creation), then the invoice row.
  const lockedOrder = await loadLockedOrderForDraft(
    tx,
    tenantId,
    initialInvoice,
  );

  const commitmentContext = await snapshotCommit.lockCommitmentContext(
    tx,
    tenantId,
    initialInvoice,
    null,
  );
  await snapshotCommit.lockInvoiceRow(tx, tenantId, invoiceId);

  const invoice = await tx.invoice.findFirst({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      site_id: { in: authorizedSiteIds },
    },
    include: {
      items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
      customer: true,
      vehicle: true,
      workshop_order: true,
    },
  });

  if (!invoice) {
    throw new NotFoundException('Invoice not found');
  }

  assertInvoiceEligibleForIssue(invoice);
  assertInvoicePayerMatchesOrder(invoice);
  await assertDraftMatchesOrder(tx, tenantId, invoice, lockedOrder);
  assertOrderCompletedForIssue(lockedOrder);
  await refreshDraftClaimLinks(
    tx,
    tenantId,
    invoice,
    lockedOrder,
    await isSplitInvoicingEnabled(tx, tenantId),
  );
  // AUT-4343: after the staleness check, so a draft with an outdated rate is told to regenerate first.
  const allowedRates = allowedInvoiceTaxRates(
    await resolveInvoiceTaxCountry(tx, tenantId, invoice),
  );
  invoice.items.forEach((item, index) =>
    assertInvoiceLineTaxRateAllowed(item.tax_rate, index, allowedRates),
  );
  // AUT-3871, AUT-3894: a decline, a send or a new limit leaves the lines unchanged, so issuing asks as well.
  await assertEstimateApprovedOrAcknowledged(tx, {
    tenantId,
    orderId: lockedOrder.id,
  });
  await assertNoLineMissingOnIssuedInvoices(tx, tenantId, lockedOrder);
  // AUT-4588: the payer's order number and approval, if the customer master asks for them.
  await assertPayerReferencesPresent(tx, {
    tenantId,
    orderId: lockedOrder.id,
    invoice,
    overrideReason: override?.payerReferenceOverrideReason,
    userId,
    role: userRole,
  });

  if (
    invoice.customer &&
    !(await isBlockExceptedForOrder(
      tx,
      tenantId,
      lockedOrder.id,
      invoice.customer,
      override,
    ))
  ) {
    await assertCustomerNotBlocked({
      customer: invoice.customer,
      action: 'INVOICING',
      override,
      userRole,
      userId,
      auditService,
      tx,
      targetEntityType: 'Invoice',
      targetEntityId: invoiceId,
    });
  }

  const downPayments = await applyDownPayments(tx, tenantId, {
    source: { workshop_order_id: lockedOrder.id },
    invoice,
    eInvoice: !!params.eInvoicePreflight,
  });
  const billed = downPayments
    ? { ...invoice, ...downPayments.totals, items: downPayments.items }
    : invoice;

  const prepared = await snapshotCommit.prepareV2Snapshot({
    tx,
    tenantId,
    invoice: billed,
    downPayments: downPayments?.deducted,
    invoiceNumber: invoice.invoice_number ?? '',
    lockInvoiceRow: false,
    commitmentContext,
  });

  const eInvoice = await openEInvoiceCommit(tx, {
    gate: {
      tenantId,
      legalEntityId: prepared.ownership.legalEntityId,
      customer: invoice.customer,
      invoiceId,
      supplyDate: prepared.supplyTo,
      taxMode: invoice.tax_mode,
    },
    sourceId: invoice.workshop_order_id!,
    draftUpdatedAt: invoice.updatedAt,
    invoice: billed,
    prepared,
    preflight: params.eInvoicePreflight ?? null,
  });

  const invoiceNumber =
    invoice.invoice_number ??
    (await generateInvoiceNumber(tx, tenantId, {
      siteId: prepared?.ownership?.siteId ?? invoice.site_id,
      legalEntityId:
        prepared?.ownership?.legalEntityId ?? invoice.legal_entity_id,
    }));

  await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
    id: invoiceId,
    tenantId,
    from: InvoiceStatus.DRAFT,
    to: InvoiceStatus.ISSUED,
    conflictMessage: 'Invoice was already transitioned by another request',
  });

  await tx.invoice.updateMany({
    where: { id: invoiceId, tenant_id: tenantId },
    data: {
      invoice_number: invoiceNumber,
    },
  });

  const snapshot = eInvoice.seal(invoiceNumber);
  await snapshotCommit.persistV2Snapshot(tx, tenantId, invoiceId, {
    ...prepared,
    snapshot,
  });
  await eInvoice.persist(tx, invoiceId);
  await markPaidWhenPrepaid(
    tx,
    { tenantId, invoiceId, from: InvoiceStatus.ISSUED },
    downPayments,
  );

  // AUT-640: the order is invoiced once every billable cost bearer has an issued invoice,
  // i.e. when no other draft invoice of the order is left (always true for a single invoice).
  const openSiblingDrafts = await tx.invoice.count({
    where: {
      tenant_id: tenantId,
      workshop_order_id: invoice.workshop_order_id,
      id: { not: invoiceId },
      status: InvoiceStatus.DRAFT,
    },
  });
  if (openSiblingDrafts === 0) {
    await guardedStatusUpdate(bindStatusUpdateMany(tx.workshopOrder), {
      id: invoice.workshop_order_id!,
      tenantId,
      from: WorkshopOrderStatus.COMPLETED,
      to: WorkshopOrderStatus.INVOICED,
      conflictMessage:
        'Workshop order was already invoiced or is no longer COMPLETED',
    });
    const orderSiteId = invoice.workshop_order?.site_id;
    if (orderSiteId) {
      await appendWorkshopOrderStatusChangedDomainEvent(tx, domainEventStore, {
        tenantId,
        siteId: orderSiteId,
        orderId: invoice.workshop_order_id!,
        fromStatus: WorkshopOrderStatus.COMPLETED,
        toStatus: WorkshopOrderStatus.INVOICED,
      });
    }
    // ADR-0025 §10: sent estimates of an invoiced order keep the longer retention period.
    await extendEstimateRetentionForInvoicedOrder(
      tx,
      tenantId,
      invoice.workshop_order_id!,
    );
  }

  return reloadInvoiceForResponse(tx, { id: invoiceId, tenant_id: tenantId });
}
