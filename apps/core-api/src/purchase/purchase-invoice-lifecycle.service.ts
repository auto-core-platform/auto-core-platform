import { claimDraftRevision } from './purchase-invoice-draft-conflict.js';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  applyBilledCosts,
  markCostsEstimatedAgain,
} from './direct-receipt/direct-receipt.bill-cost.js';
import {
  Prisma,
  PurchaseInvoiceStatus,
  type PurchaseInvoiceLine,
} from '@prisma/client';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import {
  assertPurchaseInvoiceTotalPositive,
  billTransaction,
  normalizeVendorInvoiceNumber,
  sumLineTotals,
} from './purchase-invoice.helpers.js';
import {
  BILLED_LINES_SELECT,
  resolveDifferenceChoices,
  type DifferenceChoice,
} from './purchase-billed-goods.helpers.js';
import {
  addRoundingLine,
  checkDocumentTotal,
  checkEInvoiceTotal,
  eInvoiceTotalDifference,
  type TotalSettlement,
} from './purchase-invoice-rounding.js';
import {
  lockPurchaseOrderItems,
  lockSingleTenantTableRow,
} from './purchase-lock.helpers.js';
import { assertStoredLinesOfBillCompany } from './purchase-invoice-company.js';
import { allocatePurchaseInvoiceNumber } from './purchase-invoice-number.util.js';
import { resolvePostingDate } from './purchase-posting-date.js';
import { revalueStockForBill } from './purchase-invoice-revaluation.js';
import { reverseBillRevaluation } from '../inventory/inventory-revaluation.js';
import { recordPurchaseCreateAudit } from './purchase-order-audit.helpers.js';
import {
  assertBillPeriodOpen,
  lockBillFiscalLock,
} from './purchase-invoice-period.js';
import { VehicleBillLineService } from '../vehicle-stock/bills/vehicle-bill-line.service.js';
import { assertNotSettledVehiclePurchase } from '../vehicle-stock/payables/vehicle-payable-bill-guard.js';
import {
  assertBillInScope,
  purchaseLegalEntityWhere,
} from './purchase-legal-entity-scope.js';

export const PURCHASE_INVOICE_CANCEL_ERROR_CODES = {
  NOT_CANCELLABLE: 'PURCHASE_INVOICE_NOT_CANCELLABLE',
  HAS_PAYMENTS: 'PURCHASE_INVOICE_HAS_PAYMENTS',
  REASON_REQUIRED: 'PURCHASE_INVOICE_CANCEL_REASON_REQUIRED',
  NOT_COPYABLE: 'PURCHASE_INVOICE_NOT_COPYABLE',
  NOT_REVERSIBLE: 'PURCHASE_INVOICE_NOT_REVERSIBLE',
  ALREADY_REVERSED: 'PURCHASE_INVOICE_ALREADY_REVERSED',
  COUNTER_ENTRY_DATE_INVALID: 'PURCHASE_INVOICE_COUNTER_ENTRY_DATE_INVALID',
} as const;

function fail(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

/** Touch-lock the bill in one of the statuses; concurrent payments/cancels serialize here. */
async function lockBillOrFail(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
  statuses: PurchaseInvoiceStatus[],
  code: string,
  message: string,
  now: Date,
  authorizedLegalEntityIds?: readonly string[],
): Promise<void> {
  const legalEntityScope = authorizedLegalEntityIds
    ? purchaseLegalEntityWhere(authorizedLegalEntityIds)
    : {};
  const locked = await tx.purchaseInvoice.updateMany({
    where: {
      id,
      tenant_id: tenantId,
      status: { in: statuses },
      ...legalEntityScope,
    },
    data: { updatedAt: now },
  });
  if (locked.count > 0) return;
  const exists = await tx.purchaseInvoice.findFirst({
    where: { id, tenant_id: tenantId, ...legalEntityScope },
    select: { id: true },
  });
  if (!exists) throw new NotFoundException('Invoice not found');
  fail(code, message);
}

/** Gives the invoiced quantities of the bill lines back to their order items. */
async function releaseOrderQuantities(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lines: Array<{
    purchase_order_item_id: string | null;
    quantity: Prisma.Decimal;
    released_quantity?: Prisma.Decimal;
  }>,
): Promise<void> {
  await lockPurchaseOrderItems(
    tx,
    tenantId,
    lines.flatMap((line) => line.purchase_order_item_id ?? []),
  );
  await chunkedPromiseAll(
    lines.filter((l) => l.purchase_order_item_id),
    async (line) =>
      tx.purchaseOrderItem.updateMany({
        where: {
          id: line.purchase_order_item_id as string,
          tenant_id: tenantId,
        },
        data: {
          // Released complaint pieces are back on the order line already.
          quantity_invoiced: {
            decrement: line.released_quantity
              ? line.quantity.minus(line.released_quantity)
              : line.quantity,
          },
        },
      }),
  );
}

/** AUT-4302: a bill with an e-invoice is posted only with all lines assigned and its total settled against the file. */
async function settleEInvoiceBill(
  tx: Prisma.TransactionClient,
  tenantId: string,
  bill: { id: string; total_amount: Prisma.Decimal },
  receiptId: string,
  roundToDocumentTotal: boolean,
  differenceReason: string | undefined,
): Promise<TotalSettlement> {
  const lines = await tx.purchaseInvoiceLine.findMany({
    where: { purchase_invoice_id: bill.id, tenant_id: tenantId },
  });
  if (lines.some((line) => line.assignment_open)) {
    throw new ConflictException({
      code: 'PURCHASE_INVOICE_LINE_ASSIGNMENT_OPEN',
      message: 'Choose an order line, or none, for every open line first.',
    });
  }
  const receipt = await tx.supplierEInvoiceReceipt.findFirstOrThrow({
    where: { id: receiptId, tenant_id: tenantId },
    select: { grand_total: true, content: true },
  });
  return checkEInvoiceTotal(
    eInvoiceTotalDifference(bill, lines, receipt),
    roundToDocumentTotal,
    differenceReason,
  );
}

/** AUT-3270: who posted the bill and when. */
function postedStamp(userId: string | undefined, now: Date) {
  return { posted_at: now, posted_by_user_id: userId ?? null };
}

/** AUT-4594: stores per bill line what is missing or too expensive and what was chosen for it. */
async function storeDifferenceChoices(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  choices: readonly DifferenceChoice[],
): Promise<void> {
  const lines = await tx.purchaseInvoiceLine.findMany({
    where: { purchase_invoice_id: invoiceId, tenant_id: tenantId },
    orderBy: { createdAt: 'asc' },
  });
  const itemIds = lines.flatMap((l) => l.purchase_order_item_id ?? []);
  if (itemIds.length === 0) return;
  await lockPurchaseOrderItems(tx, tenantId, itemIds);
  const items = await tx.purchaseOrderItem.findMany({
    where: { id: { in: itemIds }, tenant_id: tenantId },
    include: {
      purchase_order: { select: { status: true } },
      purchase_invoice_lines: BILLED_LINES_SELECT,
    },
  });
  const updates = resolveDifferenceChoices(
    lines,
    new Map(items.map((item) => [item.id, item])),
    choices,
  );
  await chunkedPromiseAll(updates, async ({ lineId, data }) =>
    tx.purchaseInvoiceLine.updateMany({
      where: { id: lineId, tenant_id: tenantId },
      data,
    }),
  );
}

/** AUT-4881: the counter-entry splits a car line between stock and complaint like the bill did. */
function reversedVehicleLine(line: PurchaseInvoiceLine) {
  return line.vehicle_purchase_id
    ? {
        vehicle_purchase_id: line.vehicle_purchase_id,
        price_choice: line.price_choice,
      }
    : {};
}

@Injectable()
export class PurchaseInvoiceLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vehicleLines: VehicleBillLineService,
  ) {}

  async post(
    tenantId: string,
    id: string,
    acknowledgeTotalDifference = false,
    choices: readonly DifferenceChoice[] = [],
    roundToDocumentTotal = false,
    userId?: string,
    now: Date = new Date(),
    totalDifferenceReason?: string,
    authorizedLegalEntityIds?: readonly string[],
  ): Promise<{ success: boolean }> {
    const legalEntityScope = authorizedLegalEntityIds
      ? purchaseLegalEntityWhere(authorizedLegalEntityIds)
      : {};
    return billTransaction(this.prisma, async (tx) => {
      // Before the first read: an e-invoice attached in parallel is then visible, or waits (AUT-4302).
      await lockSingleTenantTableRow(tx, 'purchase_invoices', tenantId, id);
      // 1. Check if invoice exists and is DRAFT
      const invoice = await tx.purchaseInvoice.findFirst({
        where: { id, tenant_id: tenantId, ...legalEntityScope },
      });

      if (!invoice) throw new NotFoundException('Invoice not found');
      if (invoice.status !== PurchaseInvoiceStatus.DRAFT) {
        throw new BadRequestException('Only DRAFT invoices can be posted');
      }

      const { rounding, reason }: TotalSettlement =
        invoice.supplier_e_invoice_receipt_id
          ? await settleEInvoiceBill(
              tx,
              tenantId,
              invoice,
              invoice.supplier_e_invoice_receipt_id,
              roundToDocumentTotal,
              totalDifferenceReason,
            )
          : {
              rounding: checkDocumentTotal(
                invoice,
                acknowledgeTotalDifference,
                roundToDocumentTotal,
              ),
              reason: null,
            };

      const vehiclePurchaseIds = await this.vehicleLines.lock(tx, tenantId, id);
      const postingDate = resolvePostingDate(
        invoice.invoice_date,
        invoice.posting_date,
        await lockBillFiscalLock(tx, tenantId, id),
      );
      // After the finance settings lock, which the accounting export takes too.
      await assertNotSettledVehiclePurchase(
        tx,
        tenantId,
        invoice,
        vehiclePurchaseIds,
      );

      // 2. Count lines atomically
      const lineCount = await tx.purchaseInvoiceLine.count({
        where: { purchase_invoice_id: id },
      });

      if (lineCount === 0) {
        throw new BadRequestException('Cannot post an invoice without lines');
      }
      assertPurchaseInvoiceTotalPositive(invoice.total_amount);
      await assertStoredLinesOfBillCompany(
        tx,
        tenantId,
        id,
        invoice.legal_entity_id,
      );
      await storeDifferenceChoices(tx, tenantId, id, choices);
      await this.vehicleLines.book(tx, tenantId, invoice, postingDate, choices);
      if (rounding) {
        await addRoundingLine(tx, tenantId, id, invoice.total_amount, rounding);
      }

      // 3. Atomic update with status check; internal number is allocated in the same transaction
      const invoiceNumber =
        invoice.invoice_number ??
        (await allocatePurchaseInvoiceNumber(tx, tenantId));
      const updateResult = await tx.purchaseInvoice.updateMany({
        where: { id, tenant_id: tenantId, status: PurchaseInvoiceStatus.DRAFT },
        data: {
          status: PurchaseInvoiceStatus.POSTED,
          invoice_number: invoiceNumber,
          posting_date: postingDate,
          ...(reason ? { total_difference_reason: reason } : {}),
          ...postedStamp(userId, now),
        },
      });

      if (updateResult.count === 0) {
        throw new BadRequestException(
          'Failed to post: Invoice is no longer in DRAFT status',
        );
      }

      await revalueStockForBill(tx, tenantId, id, invoice.legal_entity_id);
      await applyBilledCosts(tx, tenantId, id);
      return { success: true };
    });
  }

  /**
   * Reverses a posted bill without active payments (AUT-1539): status CANCELLED with who/when/why, and the
   * invoiced quantities of its order items are released so the receipts can be billed again.
   */
  async cancel(
    tenantId: string,
    userId: string | undefined,
    id: string,
    reason: string,
    now: Date = new Date(),
    authorizedLegalEntityIds?: readonly string[],
  ): Promise<void> {
    const trimmed = reason.trim();
    if (!trimmed) {
      fail(
        PURCHASE_INVOICE_CANCEL_ERROR_CODES.REASON_REQUIRED,
        'A reason is required to cancel a bill.',
      );
    }
    await billTransaction(this.prisma, async (tx) => {
      await lockBillOrFail(
        tx,
        tenantId,
        id,
        [PurchaseInvoiceStatus.POSTED],
        PURCHASE_INVOICE_CANCEL_ERROR_CODES.NOT_CANCELLABLE,
        'Only posted, unpaid bills can be cancelled.',
        now,
        authorizedLegalEntityIds,
      );

      const bill = await tx.purchaseInvoice.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
        select: {
          id: true,
          vendor_invoice_number: true,
          invoice_date: true,
          posting_date: true,
          reverses_invoice_id: true,
        },
      });
      const postingDate = bill.posting_date ?? bill.invoice_date;
      if (bill.reverses_invoice_id) {
        fail(
          PURCHASE_INVOICE_CANCEL_ERROR_CODES.NOT_CANCELLABLE,
          'A counter-entry cannot be cancelled.',
        );
      }
      const activeReversal = await tx.purchaseInvoice.findFirst({
        where: {
          tenant_id: tenantId,
          reverses_invoice_id: id,
          status: { not: PurchaseInvoiceStatus.CANCELLED },
        },
        select: { id: true },
      });
      if (activeReversal) {
        fail(
          PURCHASE_INVOICE_CANCEL_ERROR_CODES.ALREADY_REVERSED,
          'The bill has a counter-entry and cannot be cancelled.',
        );
      }
      await this.vehicleLines.lock(tx, tenantId, id, { takeBack: true });
      await assertBillPeriodOpen(tx, tenantId, id, postingDate);

      const activePayments = await tx.purchaseInvoicePayment.count({
        where: {
          purchase_invoice_id: id,
          tenant_id: tenantId,
          cancelled_at: null,
        },
      });
      if (activePayments > 0) {
        fail(
          PURCHASE_INVOICE_CANCEL_ERROR_CODES.HAS_PAYMENTS,
          'Cancel the payments first, then the bill.',
        );
      }

      const lines = await tx.purchaseInvoiceLine.findMany({
        where: { purchase_invoice_id: id, tenant_id: tenantId },
      });
      await releaseOrderQuantities(tx, tenantId, lines);
      await markCostsEstimatedAgain(tx, tenantId, id);
      await reverseBillRevaluation(tx, tenantId, id);
      await this.vehicleLines.takeBack(tx, tenantId, bill, postingDate);

      const result = await tx.purchaseInvoice.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: PurchaseInvoiceStatus.POSTED,
        },
        data: {
          status: PurchaseInvoiceStatus.CANCELLED,
          cancelled_at: now,
          cancelled_by_user_id: userId ?? null,
          cancel_reason: trimmed,
        },
      });
      if (result.count === 0) {
        fail(
          PURCHASE_INVOICE_CANCEL_ERROR_CODES.NOT_CANCELLABLE,
          'Only posted, unpaid bills can be cancelled.',
        );
      }
    });
  }

  /**
   * AUT-4594 "Falsche Rechnung": the draft is not posted and goes back to the supplier with a reason. It stays as a
   * cancelled bill without an internal number; its order quantities are free for the corrected bill.
   */
  async returnToVendor(
    tenantId: string,
    userId: string | undefined,
    id: string,
    reason: string,
    now: Date = new Date(),
    authorizedLegalEntityIds?: readonly string[],
  ): Promise<void> {
    const trimmed = reason.trim();
    if (!trimmed) {
      fail(
        PURCHASE_INVOICE_CANCEL_ERROR_CODES.REASON_REQUIRED,
        'A reason is required to return a bill.',
      );
    }
    await billTransaction(this.prisma, async (tx) => {
      await lockBillOrFail(
        tx,
        tenantId,
        id,
        [PurchaseInvoiceStatus.DRAFT],
        PURCHASE_INVOICE_CANCEL_ERROR_CODES.NOT_CANCELLABLE,
        'Only a draft can be returned to the supplier.',
        now,
        authorizedLegalEntityIds,
      );
      const lines = await tx.purchaseInvoiceLine.findMany({
        where: { purchase_invoice_id: id, tenant_id: tenantId },
      });
      await releaseOrderQuantities(tx, tenantId, lines);
      await tx.purchaseInvoice.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: PurchaseInvoiceStatus.DRAFT,
        },
        data: {
          status: PurchaseInvoiceStatus.CANCELLED,
          cancelled_at: now,
          cancelled_by_user_id: userId ?? null,
          cancel_reason: trimmed,
        },
      });
    });
  }

  /**
   * AUT-2878: creates a posted counter-entry (Gegenbuchung) dated in an open fiscal period
   * for a posted or paid bill (typically one whose original period is locked).
   * Negates quantities and totals, links via reverses_invoice_id, and releases PO item invoiced quantities.
   */
  async createCounterEntry(
    tenantId: string,
    id: string,
    invoiceDateRaw: string,
    reason: string,
    now: Date = new Date(),
    userId?: string,
    authorizedLegalEntityIds?: readonly string[],
  ): Promise<{ id: string }> {
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      fail(
        PURCHASE_INVOICE_CANCEL_ERROR_CODES.REASON_REQUIRED,
        'A reason is required to create a counter-entry.',
      );
    }
    const day = invoiceDateRaw.trim().slice(0, 10);
    const invoiceDate = new Date(`${day}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      Number.isNaN(invoiceDate.getTime()) ||
      invoiceDate.toISOString().slice(0, 10) !== day
    ) {
      fail(
        PURCHASE_INVOICE_CANCEL_ERROR_CODES.COUNTER_ENTRY_DATE_INVALID,
        'A valid counter-entry date (YYYY-MM-DD) is required.',
      );
    }

    return billTransaction(this.prisma, async (tx) => {
      await lockBillOrFail(
        tx,
        tenantId,
        id,
        [PurchaseInvoiceStatus.POSTED, PurchaseInvoiceStatus.PAID],
        PURCHASE_INVOICE_CANCEL_ERROR_CODES.NOT_REVERSIBLE,
        'Only posted or paid bills can be reversed with a counter-entry.',
        now,
        authorizedLegalEntityIds,
      );

      const original = await tx.purchaseInvoice.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
        include: { lines: true },
      });
      if (original.reverses_invoice_id) {
        fail(
          PURCHASE_INVOICE_CANCEL_ERROR_CODES.NOT_REVERSIBLE,
          'A counter-entry cannot be reversed again.',
        );
      }

      const existingReversal = await tx.purchaseInvoice.findFirst({
        where: {
          tenant_id: tenantId,
          reverses_invoice_id: id,
          status: { not: PurchaseInvoiceStatus.CANCELLED },
        },
        select: { id: true },
      });
      if (existingReversal) {
        fail(
          PURCHASE_INVOICE_CANCEL_ERROR_CODES.ALREADY_REVERSED,
          'A counter-entry already exists for this bill.',
        );
      }

      const activePayments = await tx.purchaseInvoicePayment.count({
        where: {
          purchase_invoice_id: id,
          tenant_id: tenantId,
          cancelled_at: null,
        },
      });
      if (activePayments > 0) {
        fail(
          PURCHASE_INVOICE_CANCEL_ERROR_CODES.HAS_PAYMENTS,
          'Cancel the payments first, then reverse the bill.',
        );
      }

      await this.vehicleLines.lock(tx, tenantId, id, { takeBack: true });
      // Check that the target booking date is in an open fiscal period for the bill's legal entity/entities.
      await assertBillPeriodOpen(tx, tenantId, id, invoiceDate);

      const invoiceNumber = await allocatePurchaseInvoiceNumber(tx, tenantId);
      const vendorInvoiceNumber = `STORNO-${original.vendor_invoice_number}`;

      const created = await tx.purchaseInvoice.create({
        data: {
          tenant_id: tenantId,
          vendor_id: original.vendor_id,
          invoice_number: invoiceNumber,
          vendor_invoice_number: vendorInvoiceNumber,
          vendor_invoice_number_normalized:
            normalizeVendorInvoiceNumber(vendorInvoiceNumber),
          status: PurchaseInvoiceStatus.POSTED,
          invoice_date: invoiceDate,
          due_date: invoiceDate,
          total_amount: new Prisma.Decimal(original.total_amount).neg(),
          legal_entity_id: original.legal_entity_id,
          reverses_invoice_id: original.id,
          cancel_reason: trimmedReason,
          // A counter-entry is created and posted in one step: same time, so the history lists creation first.
          createdAt: now,
          created_by_user_id: userId ?? null,
          ...postedStamp(userId, now),
          lines: {
            create: original.lines.map((line) => ({
              tenant_id: tenantId,
              purchase_order_item_id: line.purchase_order_item_id,
              description: line.description,
              quantity: new Prisma.Decimal(line.quantity).neg(),
              unit_price: line.unit_price,
              tax_rate: line.tax_rate,
              tax_code: line.tax_code,
              export_tax_rate: line.export_tax_rate,
              cost_type: line.cost_type,
              ...reversedVehicleLine(line),
              is_rounding: line.is_rounding,
              line_total: new Prisma.Decimal(line.line_total).neg(),
            })),
          },
        },
      });
      await recordPurchaseCreateAudit(tx, 'PurchaseInvoice', [created]);

      await releaseOrderQuantities(tx, tenantId, original.lines);
      await markCostsEstimatedAgain(tx, tenantId, original.id);
      await reverseBillRevaluation(tx, tenantId, original.id);
      await this.vehicleLines.takeBack(tx, tenantId, original, invoiceDate);

      return created;
    });
  }

  async remove(
    tenantId: string,
    id: string,
    authorizedLegalEntityIds?: readonly string[],
  ): Promise<{ success: boolean }> {
    const legalEntityScope = authorizedLegalEntityIds
      ? purchaseLegalEntityWhere(authorizedLegalEntityIds)
      : {};
    await billTransaction(this.prisma, async (tx) => {
      // Atomic status enforcement: "touch" the invoice to ensure it's DRAFT and lock it
      const lockResult = await tx.purchaseInvoice.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: PurchaseInvoiceStatus.DRAFT,
          ...legalEntityScope,
        },
        data: { updatedAt: new Date() },
      });

      if (lockResult.count === 0) {
        throw new BadRequestException(
          'Invoice not found or no longer in DRAFT status',
        );
      }

      const invoice = await tx.purchaseInvoice.findFirst({
        where: { id, tenant_id: tenantId, ...legalEntityScope },
        include: { lines: true },
      });

      if (!invoice) throw new NotFoundException('Invoice not found');
      await releaseOrderQuantities(tx, tenantId, invoice.lines);

      // Atomic delete check
      const result = await tx.purchaseInvoice.deleteMany({
        where: {
          id,
          tenant_id: tenantId,
          status: PurchaseInvoiceStatus.DRAFT,
          ...legalEntityScope,
        },
      });

      if (result.count === 0) {
        throw new BadRequestException(
          'Failed to delete: Invoice is no longer in DRAFT status',
        );
      }
    });

    return { success: true };
  }

  async removeLine(
    tenantId: string,
    invoiceId: string,
    lineId: string,
    expectedRevision?: number,
    authorizedLegalEntityIds?: readonly string[],
  ): Promise<{ success: boolean; draft_revision: number }> {
    return this.prisma.$transaction(async (tx) => {
      await assertBillInScope(
        tx,
        tenantId,
        invoiceId,
        authorizedLegalEntityIds,
      );
      // 1. Only a DRAFT at the revision the caller loaded (AUT-3259)
      if (
        !(await claimDraftRevision(tx, tenantId, invoiceId, expectedRevision))
      ) {
        throw new BadRequestException(
          'Invoice not found or no longer in DRAFT status',
        );
      }

      const line = await tx.purchaseInvoiceLine.findFirst({
        where: { id: lineId },
      });

      if (!line || line.purchase_invoice_id !== invoiceId) {
        throw new NotFoundException('Line not found');
      }

      // 2. Unlink PO Item if applicable
      if (line.purchase_order_item_id) {
        const updateResult = await tx.purchaseOrderItem.updateMany({
          where: {
            id: line.purchase_order_item_id,
            tenant_id: tenantId,
          },
          data: {
            quantity_invoiced: {
              decrement: line.quantity,
            },
          },
        });

        if (updateResult.count === 0) {
          throw new NotFoundException('PO Item not found');
        }
      }

      // 3. Delete the line with invoice relation check
      const deleteLineResult = await tx.purchaseInvoiceLine.deleteMany({
        where: { id: lineId, purchase_invoice_id: invoiceId },
      });

      if (deleteLineResult.count === 0) {
        throw new NotFoundException('Line not found on this invoice');
      }

      // 4. Recalculate invoice total
      const remainingLines = await tx.purchaseInvoiceLine.findMany({
        where: { purchase_invoice_id: invoiceId },
      });

      const newTotal = sumLineTotals(remainingLines);

      const updateTotalResult = await tx.purchaseInvoice.updateMany({
        where: {
          id: invoiceId,
          tenant_id: tenantId,
          status: PurchaseInvoiceStatus.DRAFT,
        },
        data: { total_amount: newTotal },
      });

      if (updateTotalResult.count === 0) {
        throw new BadRequestException(
          'Failed to update total: Invoice is no longer in DRAFT status',
        );
      }

      const { draft_revision } = await tx.purchaseInvoice.findFirstOrThrow({
        where: { id: invoiceId, tenant_id: tenantId },
        select: { draft_revision: true },
      });
      return { success: true, draft_revision };
    });
  }
}
