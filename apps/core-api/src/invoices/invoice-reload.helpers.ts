import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import { DISCOUNT_SOURCE_INCLUDE } from './invoice-discount-takeover.js';
import { omitInvoiceSnapshot } from './invoice-response.mapper.js';

/** Reloads an invoice with ordered lines for the HTTP response (snapshot and vehicle internals removed). */
export async function reloadInvoiceForResponse(
  tx: Prisma.TransactionClient,
  where: Prisma.InvoiceWhereInput,
) {
  const updated = await tx.invoice.findFirst({
    where,
    include: {
      items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
      customer: true,
      vehicle: true,
      workshop_order: true,
      ...DISCOUNT_SOURCE_INCLUDE,
    },
  });
  if (!updated) {
    throw new NotFoundException('Invoice not found');
  }
  return omitInvoiceSnapshot({
    ...updated,
    vehicle: updated.vehicle
      ? stripVehicleIdentityResolutionState(updated.vehicle)
      : updated.vehicle,
  });
}
