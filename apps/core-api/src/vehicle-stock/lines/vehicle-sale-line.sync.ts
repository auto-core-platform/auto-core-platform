import { ConflictException } from '@nestjs/common';
import { Prisma, VehicleSaleLineType } from '@prisma/client';
import { moveSaleLines, writeVehicleLine } from './vehicle-sale-line.store.js';

export const VEHICLE_SALE_PRICE_FROM_LINES = 'VEHICLE_SALE_PRICE_FROM_LINES';

/**
 * Keeps the lines in step with a draft save. The caller has already written the sale in `tx`, so it holds the
 * row lock and no line can be added in between. With further lines a `sale_price` is refused (the whole save
 * rolls back): prices then change through the lines only.
 */
export async function syncLinesAfterDraftSave(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    authorizedSiteIds: string[];
    saleId: string;
    price: number | undefined;
    retargeted: boolean;
  },
): Promise<void> {
  const { tenantId, saleId } = input;
  const extras = await tx.vehicleSaleLine.count({
    where: {
      tenant_id: tenantId,
      vehicle_sale_id: saleId,
      line_type: { not: VehicleSaleLineType.VEHICLE },
    },
  });
  if (extras > 0 && input.price !== undefined) {
    throw new ConflictException({
      code: VEHICLE_SALE_PRICE_FROM_LINES,
      message: 'This sale has several positions. Reload the page.',
    });
  }
  if (extras > 0 && !input.retargeted) return;
  const sale = await tx.vehicleSale.findFirst({
    where: {
      id: saleId,
      tenant_id: tenantId,
      site_id: { in: input.authorizedSiteIds },
    },
    select: { site_id: true, sale_price: true },
  });
  // A sale from before sites has no lines.
  if (!sale?.site_id) return;
  const ref = { tenantId, saleId, siteId: sale.site_id };
  if (input.retargeted) await moveSaleLines(tx, ref);
  if (extras > 0) return;
  await writeVehicleLine(tx, ref, sale.sale_price);
  await tx.vehicleSale.updateMany({
    where: { id: saleId, tenant_id: tenantId },
    data: { total_gross: sale.sale_price },
  });
}
