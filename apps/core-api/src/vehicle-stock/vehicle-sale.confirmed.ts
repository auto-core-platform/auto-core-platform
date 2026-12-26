import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ConfirmedVehicleSaleDto } from './dto/finalize-vehicle-sale.dto.js';
import { findSaleLines } from './lines/vehicle-sale-line.store.js';
import { extraLines, type SaleLine } from './lines/vehicle-sale-line.rules.js';

export const VEHICLE_SALE_DRAFT_CHANGED = 'VEHICLE_SALE_DRAFT_CHANGED';

type DraftSale = {
  id: string;
  sale_price: Prisma.Decimal;
  customer_id: string;
  trade_in_purchase_id: string | null;
};

type StoredTradeIn = { vin: string | null; purchase_price: Prisma.Decimal };

function isSameTradeIn(
  stored: StoredTradeIn | null,
  confirmed: ConfirmedVehicleSaleDto['trade_in'],
): boolean {
  if (!stored || !confirmed) return !stored && !confirmed;
  return (
    stored.vin?.toUpperCase() === confirmed.vin.trim().toUpperCase() &&
    stored.purchase_price.equals(confirmed.allowance)
  );
}

/** AUT-4545: the further positions, compared like the price; an old page sends none. */
function isSameLines(
  stored: readonly SaleLine[],
  confirmed: NonNullable<ConfirmedVehicleSaleDto['lines']>,
): boolean {
  if (stored.length !== confirmed.length) return false;
  const byId = new Map(confirmed.map((line) => [line.id, line]));
  return stored.every((line) => {
    const seen = byId.get(line.id);
    return (
      seen !== undefined &&
      seen.description === line.description &&
      line.quantity.equals(seen.quantity) &&
      line.total_gross.equals(seen.total_gross)
    );
  });
}

/**
 * AUT-4398: refuses to invoice a draft that no longer holds the price, buyer or trade-in the user confirmed.
 * The caller must hold the sale row lock, so the draft cannot change after this check.
 */
export async function assertDraftAsConfirmed(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string },
  sale: DraftSale,
  confirmed: ConfirmedVehicleSaleDto | undefined,
): Promise<void> {
  if (!confirmed) return;
  const extras = extraLines(await findSaleLines(tx, scope.tenantId, sale.id));
  const tradeIn = sale.trade_in_purchase_id
    ? await tx.vehiclePurchase.findFirst({
        where: {
          id: sale.trade_in_purchase_id,
          tenant_id: scope.tenantId,
          site_id: scope.siteId,
        },
      })
    : null;
  if (
    !sale.sale_price.equals(confirmed.sale_price) ||
    sale.customer_id !== confirmed.customer_id ||
    !isSameTradeIn(tradeIn, confirmed.trade_in) ||
    !isSameLines(extras, confirmed.lines ?? [])
  ) {
    throw new ConflictException({
      code: VEHICLE_SALE_DRAFT_CHANGED,
      message: 'The sale was changed. Check the values and confirm again.',
    });
  }
}
