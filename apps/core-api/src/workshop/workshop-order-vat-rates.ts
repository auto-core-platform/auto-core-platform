import { NotFoundException } from '@nestjs/common';
import { WorkshopLineItemType } from '@prisma/client';
import {
  loadLineTaxContext,
  resolveLineTaxRate,
} from '../invoices/line-tax-rate.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  allowedInvoiceTaxRates,
  resolveInvoiceTaxCountry,
} from '../sales/helpers/invoice-item-validation.helpers.js';
import type { WorkshopOrderVatRatesResponseDto } from './dto/workshop-order-vat-rates.dto.js';

/** AUT-4343: the rates the checkout preview shows, the same the invoice draft of this order gets. */
export async function loadWorkshopOrderVatRates(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string },
  orderId: string,
): Promise<WorkshopOrderVatRatesResponseDto> {
  const order = await prisma.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: scope.tenantId, site_id: scope.siteId },
    select: { id: true },
  });
  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  const tax = await loadLineTaxContext(prisma, scope.tenantId, scope.siteId);
  const allowed = allowedInvoiceTaxRates(
    await resolveInvoiceTaxCountry(prisma, scope.tenantId, {
      site_id: scope.siteId,
    }),
  );
  // Like the database prefill of a new line: a group rate the country does not have is ignored.
  const rateOf = (type: WorkshopLineItemType) => {
    const rate = resolveLineTaxRate({ type }, tax);
    return (allowed.includes(rate.toNumber()) ? rate : tax.countryRate).toFixed(
      2,
    );
  };
  return {
    PART: rateOf(WorkshopLineItemType.PART),
    LABOR: rateOf(WorkshopLineItemType.LABOR),
    FEE: rateOf(WorkshopLineItemType.FEE),
  };
}
