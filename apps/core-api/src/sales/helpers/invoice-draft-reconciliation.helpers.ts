import { INVOICE_ITEM_LINE_ORDER } from './document-line-order.js';
import { NotFoundException } from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import type { FormattedInvoiceItem } from './invoice-line-items.helpers.js';
import { draftUpdateRefusal } from './invoice-draft-staleness-check.helpers.js';

export async function reconcileDraftInvoiceItems(
  tx: Prisma.TransactionClient,
  params: {
    invoiceId: string;
    tenantId: string;
    headerData: {
      customer_id: string;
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
    include: { items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] } },
  });
  if (!updated) {
    throw new NotFoundException('Invoice not found');
  }

  return updated;
}
