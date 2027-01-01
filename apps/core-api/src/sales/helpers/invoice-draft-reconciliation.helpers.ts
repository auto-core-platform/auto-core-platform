import { INVOICE_ITEM_LINE_ORDER } from './document-line-order.js';
import { NotFoundException } from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { lockInvoiceRowForUpdate } from '../../invoices/invoice-snapshot-commit.service.js';
import type { FormattedInvoiceItem } from './invoice-line-items.helpers.js';
import { invoiceNotDraft } from '../../common/errors/invoice-state-errors.js';
import { draftUpdateRefusal } from './invoice-draft-staleness-check.helpers.js';

/**
 * AUT-3317: locks the invoice row until commit and reads it again. Everything a draft save is computed from comes
 * from this read, so a concurrent issue or draft change runs either before or after it, never in between.
 */
export async function lockDraftInvoice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
) {
  await lockInvoiceRowForUpdate(tx, tenantId, invoiceId);
  const draft = await tx.invoice.findFirst({
    where: { id: invoiceId, tenant_id: tenantId },
    include: { items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] } },
  });
  if (draft?.status !== InvoiceStatus.DRAFT) {
    throw invoiceNotDraft();
  }
  return draft;
}

/** AUT-3330: the tax case and its VIES check belong to one customer; another one starts domestic. */
export function taxCaseResetOnCustomerChange(
  draft: { customer_id: string },
  customerId: string | undefined,
) {
  return customerId && customerId !== draft.customer_id
    ? { tax_case: 'DOMESTIC' as const, tax_case_evidence: Prisma.DbNull }
    : {};
}

/** What the draft page reads of its sales order, from the detail read and from a save. */
export const DRAFT_SALES_ORDER_SELECT = {
  order_number: true,
  invoice_only: true,
  payer_order_number: true,
  customer_id: true,
  bill_to_customer_id: true,
  customer: {
    select: {
      id: true,
      type: true,
      company_name: true,
      first_name: true,
      last_name: true,
    },
  },
} satisfies Prisma.SalesOrderSelect;

export async function reconcileDraftInvoiceItems(
  tx: Prisma.TransactionClient,
  params: {
    invoiceId: string;
    tenantId: string;
    headerData: {
      customer_id: string;
      tax_case?: 'DOMESTIC';
      tax_case_evidence?: typeof Prisma.DbNull;
      vehicle_id?: string | null;
      notes?: string | null;
      internal_notes?: string | null;
      supply_date_from?: Date | null;
      supply_date_to?: Date | null;
      total_net: Prisma.Decimal | number;
      total_tax: Prisma.Decimal | number;
      total_gross: Prisma.Decimal | number;
    };
    formattedItems: FormattedInvoiceItem[];
    /** AUT-3323: `updatedAt` of the draft the caller edited; a newer draft is not overwritten. */
    expectedUpdatedAt?: string;
  },
) {
  const updateResult = await tx.invoice.updateMany({
    where: {
      id: params.invoiceId,
      tenant_id: params.tenantId,
      status: InvoiceStatus.DRAFT,
      ...(params.expectedUpdatedAt
        ? { updatedAt: new Date(params.expectedUpdatedAt) }
        : {}),
    },
    data: params.headerData,
  });
  if (updateResult.count === 0) {
    throw await draftUpdateRefusal(tx, params.tenantId, params.invoiceId);
  }

  await tx.invoiceItem.deleteMany({
    where: { invoice_id: params.invoiceId, tenant_id: params.tenantId },
  });
  await tx.invoiceItem.createMany({
    data: params.formattedItems.map((item) => ({
      ...item,
      invoice_id: params.invoiceId,
    })),
  });

  const updated = await tx.invoice.findFirst({
    where: { id: params.invoiceId, tenant_id: params.tenantId },
    include: {
      items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
      sales_order: { select: DRAFT_SALES_ORDER_SELECT },
    },
  });
  if (!updated) {
    throw new NotFoundException('Invoice not found');
  }

  return updated;
}
