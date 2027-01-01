import {
  BadRequestException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InvoiceStatus,
  Prisma,
  type Invoice,
  type InvoiceItem,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { CustomerBlockOverrideDto } from '../common/dto/customer-block-override.dto.js';
import { invoiceNotDraft } from '../common/errors/invoice-state-errors.js';
import { withSpan } from '../common/observability/trace.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import { assertCustomerNotBlocked } from '../customer/customer-block.helpers.js';
import {
  applyDownPayments,
  markPaidWhenPrepaid,
} from '../invoices/down-payment-settlement.js';
import { AtpService } from '../inventory/atp.service.js';
import { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import {
  assertInvoiceHasSourceDocument,
  InvoiceSnapshotCommitService,
} from '../invoices/invoice-snapshot-commit.service.js';
import {
  type EInvoicePreflight,
  openEInvoiceCommit,
} from '../e-invoice/e-invoice-commit.js';
import { INVOICE_ITEM_LINE_ORDER } from './helpers/document-line-order.js';
import { assertInvoiceDatesIssuable } from './helpers/invoice-date-plausibility.js';
import { generateInvoiceNumber } from './helpers/invoice-number.helpers.js';
import { StockMoveService } from '../inventory/stock-move.service.js';
import { processSaleInventoryDeduction } from './helpers/invoice-inventory.helpers.js';
import { releaseReservationsForSale } from './helpers/sales-order-reservation.helpers.js';
import {
  assertUnbilledQuantityConfirmed,
  recordDroppedQuantity,
} from './helpers/invoice-unbilled-quantity.helpers.js';
import { assertOrderBatteriesAnswered } from './helpers/sales-core-lines.js';
import {
  assertSalesOrderNumbersPresent,
  salesOrderNumberFor,
} from '../invoices/invoice-payer-reference.helpers.js';
import { transitionLinkedSalesOrderToInvoiced } from './helpers/invoice-sales-order-transition.helpers.js';

type InvoiceWithItems = Invoice & { items: InvoiceItem[] };

export interface FinalizeBlockContext {
  override?: CustomerBlockOverrideDto;
  userRole?: string | null;
  userId?: string | null;
  /** AUT-4437: the user confirmed that ordered quantity the invoice does not bill is dropped. */
  dropUnbilledQuantity?: boolean;
  /** AUT-3328: the user confirmed unusual supply or due dates. */
  confirmUnusualDates?: boolean;
  /** AUT-4910: why owner or admin issue without the customer's order number. */
  payerReferenceOverrideReason?: string;
}

/** The request principal's internal user id (the ledger's `created_by_user_id`), or null without a user. */
async function resolveInternalUserId(
  tx: Prisma.TransactionClient,
  firebaseUid: string | null | undefined,
): Promise<string | null> {
  if (!firebaseUid) return null;
  const user = await tx.user.findFirst({
    where: { firebaseUid },
    select: { id: true },
  });
  return user?.id ?? null;
}

/** A 4xx business rejection (missing source, not found) is not a failure of the system. */
function finalizeOutcomeForError(error: unknown): 'rejected' | 'failed' {
  return error instanceof HttpException && error.getStatus() < 500
    ? 'rejected'
    : 'failed';
}

@Injectable()
export class InvoiceFinalizationService {
  constructor(
    private readonly atpService: AtpService,
    private readonly snapshotCommit: InvoiceSnapshotCommitService,
    private readonly inventoryValuationService: InventoryValuationService,
    private readonly stockMoveService: StockMoveService,
    private readonly auditService: AuditService,
  ) {}

  /** Source locks first, then the invoice row (the order of workshop issue); only the read after them counts. */
  private async lockDraftForFinalize(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoice: InvoiceWithItems,
  ) {
    const commitmentContext = await this.snapshotCommit.lockCommitmentContext(
      tx,
      tenantId,
      invoice,
      // AUT-3315: the invoice is dated on the day it is issued.
      null,
    );
    await this.snapshotCommit.lockInvoiceRow(tx, tenantId, invoice.id);

    const fullInvoice = await tx.invoice.findFirst({
      where: { id: invoice.id, tenant_id: tenantId },
      include: {
        items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
        customer: true,
        vehicle: true,
      },
    });
    if (!fullInvoice) {
      throw new NotFoundException('Invoice not found');
    }
    if (fullInvoice.status !== InvoiceStatus.DRAFT) {
      throw invoiceNotDraft();
    }
    return { commitmentContext, fullInvoice };
  }

  /**
   * Runs inside the caller's transaction. The span records the invoice id, the step reached and the
   * outcome only. AUT-3317: `invoice` only identifies the source; everything is built from the locked read.
   */
  async finalizeInTransaction(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoice: InvoiceWithItems,
    blockContext?: FinalizeBlockContext,
    /** AUT-4295: the validated e-invoice candidate; null for an ordinary issue. */
    eInvoicePreflight: EInvoicePreflight | null = null,
  ) {
    return withSpan(
      'Finalize invoice',
      'invoice.finalize',
      { invoiceId: invoice.id },
      async (span) => {
        try {
          span.setAttribute('step', 'validate_source');
          assertInvoiceHasSourceDocument(invoice);
          if (!invoice.sales_order_id) {
            throw new BadRequestException({
              code: 'SOURCE_DOCUMENT_REQUIRED',
              message:
                'Sales invoice finalization requires a linked sales order. Workshop and vehicle-sale invoices must use their own commit paths.',
            });
          }

          span.setAttribute('step', 'load_invoice');
          const { commitmentContext, fullInvoice } =
            await this.lockDraftForFinalize(tx, tenantId, invoice);

          await assertCustomerNotBlocked({
            customer: fullInvoice.customer,
            action: 'INVOICING',
            override: blockContext?.override,
            userRole: blockContext?.userRole,
            userId: blockContext?.userId,
            auditService: this.auditService,
            tx,
            targetEntityType: 'Invoice',
            targetEntityId: invoice.id,
          });

          const orders = await tx.salesOrder.findMany({
            where: {
              id: invoice.sales_order_id,
              tenant_id: tenantId,
              site_id: fullInvoice.site_id ?? undefined,
            },
            select: {
              id: true,
              customer_id: true,
              bill_to_customer_id: true,
              payer_order_number: true,
            },
          });
          await assertSalesOrderNumbersPresent(tx, {
            tenantId,
            recipient: fullInvoice.customer,
            orders: orders.map((order) => ({
              id: order.id,
              payer_order_number: salesOrderNumberFor(
                order,
                fullInvoice.customer_id,
              ),
            })),
            overrideReason: blockContext?.payerReferenceOverrideReason,
            userId: blockContext?.userId,
            role: blockContext?.userRole,
          });

          assertInvoiceDatesIssuable(fullInvoice, blockContext);
          // AUT-4908: a draft from before the battery question is not issued without its answer either.
          await assertOrderBatteriesAnswered(tx, {
            tenantId,
            orderId: invoice.sales_order_id,
            siteId: fullInvoice.site_id,
          });
          span.setAttribute('step', 'compare_quantities');
          const unbilledLines = await assertUnbilledQuantityConfirmed(tx, {
            tenantId,
            salesOrderId: invoice.sales_order_id,
            invoiceLines: fullInvoice.items,
            confirmed: blockContext?.dropUnbilledQuantity === true,
          });

          const downPayments = await applyDownPayments(tx, tenantId, {
            source: { sales_order_id: invoice.sales_order_id },
            invoice: fullInvoice,
            eInvoice: eInvoicePreflight !== null,
          });
          const billed = downPayments
            ? {
                ...fullInvoice,
                ...downPayments.totals,
                items: downPayments.items,
              }
            : fullInvoice;

          span.setAttribute('step', 'prepare_snapshot');
          const prepared = await this.snapshotCommit.prepareV2Snapshot({
            tx,
            tenantId,
            invoice: billed,
            downPayments: downPayments?.deducted,
            invoiceNumber: fullInvoice.invoice_number ?? '',
            commitmentContext,
            lockInvoiceRow: false,
          });

          const eInvoice = await openEInvoiceCommit(tx, {
            gate: {
              tenantId,
              legalEntityId: prepared.ownership.legalEntityId,
              customer: fullInvoice.customer,
              invoiceId: fullInvoice.id,
              supplyDate: prepared.supplyTo,
              taxMode: fullInvoice.tax_mode,
            },
            sourceId: invoice.sales_order_id,
            draftUpdatedAt: fullInvoice.updatedAt,
            invoice: billed,
            prepared,
            preflight: eInvoicePreflight,
          });

          span.setAttribute('step', 'allocate_number');
          const invoiceNumber = await generateInvoiceNumber(tx, tenantId, {
            siteId: prepared.ownership.siteId,
            legalEntityId: prepared.ownership.legalEntityId,
          });

          // Before stock moves: a drifted candidate rolls everything back.
          const snapshot = eInvoice.seal(invoiceNumber);

          span.setAttribute('step', 'deduct_inventory');
          const createdByUserId = await resolveInternalUserId(
            tx,
            blockContext?.userId,
          );
          // AUT-3363: the order's own reservation is free for this sale.
          await releaseReservationsForSale(
            tx,
            {
              tenantId,
              siteId: prepared.ownership.siteId,
              orderId: invoice.sales_order_id,
              invoiceItems: fullInvoice.items,
            },
            this.inventoryValuationService,
          );
          await processSaleInventoryDeduction({
            tx,
            tenantId,
            siteId: prepared.ownership.siteId,
            invoiceItems: fullInvoice.items,
            invoiceNumber,
            atpService: this.atpService,
            inventoryValuationService: this.inventoryValuationService,
            createdByUserId,
            salesOrderId: invoice.sales_order_id,
            stockMoveService: this.stockMoveService,
          });

          span.setAttribute('step', 'transition_invoice');
          await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
            id: invoice.id,
            tenantId,
            from: InvoiceStatus.DRAFT,
            to: InvoiceStatus.FINALIZED,
            extraData: { invoice_number: invoiceNumber },
            conflictMessage:
              'Invoice was already transitioned by another request',
          });

          span.setAttribute('step', 'persist_snapshot');
          await this.snapshotCommit.persistV2Snapshot(
            tx,
            tenantId,
            invoice.id,
            {
              ...prepared,
              snapshot,
            },
          );
          await eInvoice.persist(tx, invoice.id);
          await markPaidWhenPrepaid(
            tx,
            { tenantId, invoiceId: invoice.id, from: InvoiceStatus.FINALIZED },
            downPayments,
          );

          span.setAttribute('step', 'reload_invoice');
          const updatedInvoice = await tx.invoice.findFirst({
            where: { id: invoice.id, tenant_id: tenantId },
            include: {
              items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
              customer: true,
            },
          });

          if (!updatedInvoice) {
            throw new NotFoundException('Invoice not found after update');
          }

          span.setAttribute('step', 'transition_sales_order');
          await transitionLinkedSalesOrderToInvoiced(
            tx,
            tenantId,
            prepared.ownership.siteId,
            invoice.sales_order_id,
          );

          await recordDroppedQuantity(this.auditService, tx, {
            salesOrderId: invoice.sales_order_id,
            invoiceId: invoice.id,
            invoiceNumber,
            unbilledLines,
          });

          span.setAttribute('outcome', 'finalized');
          return updatedInvoice;
        } catch (error) {
          span.setAttribute('outcome', finalizeOutcomeForError(error));
          throw error;
        }
      },
    );
  }
}
