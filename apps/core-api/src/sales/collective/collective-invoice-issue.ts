import { randomUUID } from 'node:crypto';
import {
  AuditLogAction,
  InvoiceOrigin,
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  SalesOrderStatus,
} from '@prisma/client';
import type { AuditService } from '../../audit/audit.service.js';
import {
  type EInvoicePreflight,
  openEInvoiceCommit,
} from '../../e-invoice/e-invoice-commit.js';
import { lockFinanceSettingsAndAssertOpen } from '../../finance/fiscal-lock.helpers.js';
import { collectiveFactSource } from '../../invoices/collective/collective-invoice-e-invoice.js';
import { prepareCollectiveInvoice } from '../../invoices/collective/collective-invoice-snapshot.js';
import type {
  CollectiveInvoiceInput,
  CollectiveInvoiceLine,
} from '../../invoices/collective/collective-invoice.types.js';
import {
  lockLegalEntityAndAssertActive,
  lockSitesBeforeFinanceSettings,
} from '../../site/document-retarget.helpers.js';
import {
  assertCustomersNotBlocked,
  type BlockAuthUser,
} from '../delivery/sales-delivery-block.js';
import { openTotals } from '../delivery/sales-delivery-open.js';
import { generateInvoiceNumber } from '../helpers/invoice-number.helpers.js';
import { customersOf } from './collective-invoice-block.js';
import { collectivePreviewStale } from './collective-invoice-errors.js';
import { toCollectiveInput } from './collective-invoice-lines.js';
import { ISSUED_INVOICE_SELECT } from './collective-invoice-response.js';
import {
  loadCollectiveSource,
  requirePart,
  type CollectivePart,
  type CollectiveScope,
} from './collective-invoice-source.js';
import type { IssueCollectiveInvoiceDto } from './dto/issue-collective-invoice.dto.js';
import { assertSalesOrderNumbersPresent } from '../../invoices/invoice-payer-reference.helpers.js';

const INSERT_CHUNK = 1000;

type PreparedInvoice = Awaited<ReturnType<typeof prepareCollectiveInvoice>>;

/** Everything the request decides before the transaction opens. */
export interface CollectiveIssueRequest {
  scope: CollectiveScope;
  authorizedSiteIds: string[];
  idempotencyKey: string;
  dto: IssueCollectiveInvoiceDto;
  authUser: BlockAuthUser;
}

/** What the locks need, read before the transaction. */
export interface CollectiveClaim {
  legalEntityId: string;
  orderIds: string[];
  deliveryIds: string[];
}

export function claimOf(
  legalEntityId: string,
  part: CollectivePart,
): CollectiveClaim {
  return {
    legalEntityId,
    orderIds: part.deliveries.map((delivery) => delivery.sales_order_id),
    deliveryIds: part.deliveries.map((delivery) => delivery.id),
  };
}

/**
 * Lock order of ADR-0023: legal entity, site, finance settings, orders, deliveries. The orders are locked by their
 * status change. All other billing of the entity waits at the first step, so their order among each other is free.
 * Returns the issue instant, read under the finance lock.
 */
async function lockAndClaim(
  tx: Prisma.TransactionClient,
  { tenantId, siteId }: CollectiveScope,
  { legalEntityId, orderIds, deliveryIds }: CollectiveClaim,
): Promise<Date> {
  await lockLegalEntityAndAssertActive(tx, tenantId, legalEntityId);
  await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
  const issueDate = await lockFinanceSettingsAndAssertOpen(
    tx,
    tenantId,
    null,
    legalEntityId,
  );
  const { count } = await tx.salesOrder.updateMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      id: { in: orderIds },
      status: SalesOrderStatus.DELIVERED,
    },
    data: { status: SalesOrderStatus.INVOICED },
  });
  if (count !== orderIds.length) throw collectivePreviewStale();
  // Writing the value they already have takes the row locks: a customer merge that changes the recipient waits here.
  await tx.salesDelivery.updateMany({
    where: { tenant_id: tenantId, site_id: siteId, id: { in: deliveryIds } },
    data: { site_id: siteId },
  });
  return issueDate;
}

/** The snapshot and the deliveries must agree to the cent; a difference is a programming error. */
function assertSameTotals(
  { snapshot }: PreparedInvoice,
  part: CollectivePart,
): void {
  const open = openTotals(part.deliveries.flatMap((row) => row.lines));
  const same =
    open.net.eq(snapshot.total_net) &&
    open.tax.eq(snapshot.total_tax) &&
    open.gross.eq(snapshot.total_gross);
  if (!same) {
    throw new Error('The collective invoice differs from its deliveries.');
  }
}

async function createInvoice(
  tx: Prisma.TransactionClient,
  input: CollectiveInvoiceInput,
  prepared: PreparedInvoice,
  numbered: { invoiceNumber: string; idempotencyKey: string },
) {
  const { snapshot } = prepared;
  return tx.invoice.create({
    data: {
      id: input.invoiceId,
      tenant_id: input.tenantId,
      site_id: input.siteId,
      legal_entity_id: input.legalEntityId,
      customer_id: input.recipient.id,
      origin: InvoiceOrigin.COLLECTIVE_COUNTER,
      idempotency_key: numbered.idempotencyKey,
      status: InvoiceStatus.FINALIZED,
      invoice_number: numbered.invoiceNumber,
      // Never the issue instant: readers take the UTC day of this value.
      date: prepared.invoiceDate,
      due_date: prepared.dueDate,
      supply_date_from: prepared.supplyFrom,
      supply_date_to: prepared.supplyTo,
      currency: 'EUR',
      total_net: new Prisma.Decimal(snapshot.total_net),
      total_tax: new Prisma.Decimal(snapshot.total_tax),
      total_gross: new Prisma.Decimal(snapshot.total_gross),
      ...(input.recipient.show_parts_discount
        ? {}
        : { show_parts_discount: false }),
      snapshot,
    },
    select: ISSUED_INVOICE_SELECT,
  });
}

/** What the snapshot holds for a line; every line is in it. */
function ofLine<T>(values: ReadonlyMap<string, T>, itemId: string): T {
  const value = values.get(itemId);
  if (value === undefined) {
    throw new Error('A line is missing in the collective invoice.');
  }
  return value;
}

function invoiceItemRow(
  input: CollectiveInvoiceInput,
  { allocations }: PreparedInvoice,
  line: CollectiveInvoiceLine,
  position: number,
): Prisma.InvoiceItemCreateManyInput {
  return {
    id: line.itemId,
    tenant_id: input.tenantId,
    invoice_id: input.invoiceId,
    // Gross profit, the dashboard and the item number on the page decide by it.
    catalog_item_id: line.catalogItemId,
    ...(line.lineKind ? { line_kind: line.lineKind } : {}),
    ...(line.linkedItemId ? { linked_line_id: line.linkedItemId } : {}),
    position,
    description: line.description,
    quantity: line.quantity,
    unit_price: line.unitPrice,
    tax_rate: line.taxRate,
    line_discount_type: line.discountType,
    line_discount_value: line.discountValue,
    // Invoice lines keep the list value; the discount is carried in the line discount fields.
    line_total: line.quantity.mul(line.unitPrice),
    revenue_group_id: line.revenueGroupId,
    revenue_group_name: line.revenueGroupName,
    accounting_snapshot: ofLine(allocations, line.itemId),
  };
}

async function createLines(
  tx: Prisma.TransactionClient,
  input: CollectiveInvoiceInput,
  prepared: PreparedInvoice,
): Promise<void> {
  const positions = new Map(
    prepared.snapshot.items.map((item, index) => [item.id, index]),
  );
  for (let start = 0; start < input.lines.length; start += INSERT_CHUNK) {
    const lines = input.lines.slice(start, start + INSERT_CHUNK);
    await tx.invoiceItem.createMany({
      data: lines.map((line) =>
        invoiceItemRow(input, prepared, line, ofLine(positions, line.itemId)),
      ),
    });
    await tx.invoiceDeliveryLine.createMany({
      data: lines.map((line) => ({
        tenant_id: input.tenantId,
        invoice_id: input.invoiceId,
        invoice_item_id: line.itemId,
        delivery_line_id: line.deliveryLineId,
        quantity: line.quantity,
        net_amount: line.net,
      })),
    });
  }
}

async function keepLogo(
  tx: Prisma.TransactionClient,
  input: CollectiveInvoiceInput,
  assetId: string | null,
): Promise<void> {
  if (!assetId) return;
  await tx.invoiceBrandAssetReference.create({
    data: {
      tenant_id: input.tenantId,
      legal_entity_id: input.legalEntityId,
      invoice_id: input.invoiceId,
      asset_id: assetId,
    },
  });
}

/** Before a number is taken: an invoice that must be structured needs the preflight of exactly this invoice. */
function openEInvoice(
  tx: Prisma.TransactionClient,
  input: CollectiveInvoiceInput,
  prepared: PreparedInvoice,
  preflight: EInvoicePreflight | null,
) {
  const { tenantId, siteId, legalEntityId, recipient } = input;
  const { snapshot, invoiceDate, supplyTo } = prepared;
  return openEInvoiceCommit(tx, {
    gate: {
      tenantId,
      legalEntityId,
      customer: recipient,
      supplyDate: supplyTo,
      taxMode: InvoiceTaxMode.STANDARD,
      now: input.issueDate,
    },
    sourceId: input.sourceFingerprint,
    // There is no draft; the invoice day is what can change after the preflight.
    draftUpdatedAt: invoiceDate,
    invoice: collectiveFactSource(snapshot, recipient.id),
    prepared: { snapshot, ownership: { siteId } },
    preflight,
  });
}

/**
 * AUT-4537: issues one collective invoice in the caller's transaction: orders, invoice, links and number, or nothing at
 * all. The stock left at the handover, so nothing is booked. Every invoice issue of the tenant waits for the finance
 * lock, so the number of database calls must not grow with the orders or lines.
 */
export async function issueCollectiveInvoice(
  tx: Prisma.TransactionClient,
  audit: AuditService,
  request: CollectiveIssueRequest,
  claim: CollectiveClaim,
  preflight: EInvoicePreflight | null,
) {
  const { scope, dto, authUser } = request;
  const issueDate = await lockAndClaim(tx, scope, claim);
  // A new handover, a return, a merge or a changed recipient since the preview is found here.
  const source = await loadCollectiveSource(tx, scope, claim.orderIds);
  const part = requirePart(source, dto.fingerprint);

  const invoiceId = randomUUID();
  await assertCustomersNotBlocked(tx, {
    customers: customersOf(source.recipient, part.deliveries),
    override: dto,
    authUser,
    audit,
    target: { type: 'Invoice', id: invoiceId },
  });
  await assertSalesOrderNumbersPresent(tx, {
    tenantId: scope.tenantId,
    recipient: source.recipient,
    orders: part.deliveries.map((delivery) => ({
      id: delivery.sales_order_id,
      payer_order_number: delivery.sales_order.payer_order_number,
    })),
    overrideReason: dto.payerReferenceOverrideReason,
    userId: authUser.userId,
    role: authUser.role,
  });
  const input = toCollectiveInput(source, part, { id: invoiceId, issueDate });
  const prepared = await prepareCollectiveInvoice(tx, input);
  assertSameTotals(prepared, part);
  const eInvoice = await openEInvoice(tx, input, prepared, preflight);

  // Last, so a refused invoice never takes a number. Its year is the one of the invoice date.
  const invoiceNumber = await generateInvoiceNumber(tx, scope.tenantId, {
    siteId: input.siteId,
    legalEntityId: input.legalEntityId,
    now: issueDate,
  });
  // The hybrid PDF is made from the stored snapshot, so it must be the sealed one.
  const sealed = { ...prepared, snapshot: eInvoice.seal(invoiceNumber) };
  const invoice = await createInvoice(tx, input, sealed, {
    invoiceNumber,
    idempotencyKey: request.idempotencyKey,
  });
  await createLines(tx, input, sealed);
  await keepLogo(tx, input, sealed.logoAssetId);
  await eInvoice.persist(tx, invoiceId);
  await audit.recordTenantMutation(
    {
      entityType: 'Invoice',
      entityId: invoiceId,
      action: AuditLogAction.CREATE,
      source: 'collective_invoice_issue',
      after: {
        invoice_number: invoiceNumber,
        origin: InvoiceOrigin.COLLECTIVE_COUNTER,
        billing_month: scope.month,
        delivery_count: part.deliveries.length,
      },
    },
    tx,
  );
  return invoice;
}
