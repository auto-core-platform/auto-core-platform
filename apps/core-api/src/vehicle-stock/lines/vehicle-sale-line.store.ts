import {
  Prisma,
  VehicleSaleLineTaxRule,
  VehicleSaleLineType,
} from '@prisma/client';
import { loadSiteVatRate } from '../vehicle-sale-vat.js';
import { INTERNAL_ORDER_LINK_INCLUDE } from './vehicle-sale-internal-order.js';

export type LineSaleRef = {
  tenantId: string;
  saleId: string;
  siteId: string;
};

export function findSaleLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  saleId: string,
) {
  return tx.vehicleSaleLine.findMany({
    include: INTERNAL_ORDER_LINK_INCLUDE,
    where: { tenant_id: tenantId, vehicle_sale_id: saleId },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
}

/** Writes the car's own line with `price`; a draft gets it with its next save. */
export async function writeVehicleLine(
  tx: Prisma.TransactionClient,
  ref: LineSaleRef,
  price: Prisma.Decimal,
): Promise<void> {
  const updated = await tx.vehicleSaleLine.updateMany({
    where: {
      tenant_id: ref.tenantId,
      vehicle_sale_id: ref.saleId,
      line_type: VehicleSaleLineType.VEHICLE,
    },
    data: { unit_price_gross: price, total_gross: price },
  });
  if (updated.count > 0) return;
  await tx.vehicleSaleLine.create({
    data: {
      tenant_id: ref.tenantId,
      site_id: ref.siteId,
      vehicle_sale_id: ref.saleId,
      line_type: VehicleSaleLineType.VEHICLE,
      position: 0,
      description: '',
      quantity: new Prisma.Decimal(1),
      unit_price_gross: price,
      total_gross: price,
      tax_rate: await loadSiteVatRate(tx, ref.tenantId, ref.siteId),
    },
  });
}

/** A moved draft takes its lines along, with the VAT rate of the new site's country. */
export async function moveSaleLines(
  tx: Prisma.TransactionClient,
  ref: LineSaleRef,
): Promise<void> {
  const where = { tenant_id: ref.tenantId, vehicle_sale_id: ref.saleId };
  await tx.vehicleSaleLine.updateMany({
    where,
    data: { site_id: ref.siteId },
  });
  // Money paid for the customer keeps its rate of 0.
  await tx.vehicleSaleLine.updateMany({
    where: { ...where, tax_rule: VehicleSaleLineTaxRule.STANDARD },
    data: { tax_rate: await loadSiteVatRate(tx, ref.tenantId, ref.siteId) },
  });
}
