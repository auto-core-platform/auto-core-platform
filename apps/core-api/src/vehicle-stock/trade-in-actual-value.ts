import { UnprocessableEntityException } from '@nestjs/common';
import { LegalEntityCountry, Prisma } from '@prisma/client';

/**
 * AUT-4240: on a swap, AT takes what the old car is actually worth as its purchase price and as part of
 * the price of the sold car (§ 4 Abs. 6 UStG); DE takes the agreed amount. The customer pays and is billed
 * the same either way.
 */

export const TRADE_IN_ACTUAL_VALUE_INVALID =
  'VEHICLE_TRADE_IN_ACTUAL_VALUE_INVALID';

type TradeInValues = {
  purchase_price: Prisma.Decimal;
  trade_in_actual_value?: Prisma.Decimal | null;
};

type Db = Pick<Prisma.TransactionClient, 'site' | 'vehiclePurchase'>;

export async function isActualValueCountry(
  db: Pick<Db, 'site'>,
  tenantId: string,
  siteId: string,
): Promise<boolean> {
  const site = await db.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { legal_entity: { select: { country_iso: true } } },
  });
  return site?.legal_entity.country_iso === LegalEntityCountry.AT;
}

/** The value to store: only one below the agreed amount says anything. */
export function actualValueToStore(
  actualValue: number | undefined,
  allowance: Prisma.Decimal,
): Prisma.Decimal | null {
  if (actualValue === undefined) return null;
  const value = new Prisma.Decimal(actualValue);
  if (value.gt(allowance)) {
    throw new UnprocessableEntityException({
      code: TRADE_IN_ACTUAL_VALUE_INVALID,
      message: 'The actual value cannot exceed the trade-in allowance.',
    });
  }
  return value.lt(allowance) ? value : null;
}

/**
 * The agreed amount split into the purchase price the margin VAT sees and the excess over it. Both together
 * stay the cost of the car.
 */
export function splitTradeInValue(
  agreed: Prisma.Decimal,
  actualValue: Prisma.Decimal | null | undefined,
): { taxPrice: Prisma.Decimal; excess: Prisma.Decimal } {
  if (!actualValue) return { taxPrice: agreed, excess: new Prisma.Decimal(0) };
  const taxPrice = Prisma.Decimal.min(agreed, actualValue);
  return { taxPrice, excess: agreed.sub(taxPrice) };
}

export function tradeInExcess(tradeIn: TradeInValues | null): Prisma.Decimal {
  return tradeIn
    ? splitTradeInValue(tradeIn.purchase_price, tradeIn.trade_in_actual_value)
        .excess
    : new Prisma.Decimal(0);
}

/**
 * The part of the sale price that is no consideration, frozen with the invoice. A sale with shown VAT keeps
 * its invoice as agreed, so the stored value is dropped there and in DE. The caller holds the site lock.
 */
export async function claimTradeInExcess(
  tx: Db,
  scope: { tenantId: string; siteId: string; standard: boolean },
  tradeInPurchaseId: string | null,
): Promise<Prisma.Decimal> {
  const none = new Prisma.Decimal(0);
  if (!tradeInPurchaseId) return none;
  const where = {
    id: tradeInPurchaseId,
    tenant_id: scope.tenantId,
    site_id: scope.siteId,
  };
  const tradeIn = await tx.vehiclePurchase.findFirst({ where });
  if (!tradeIn?.trade_in_actual_value) return none;
  if (
    !scope.standard &&
    (await isActualValueCountry(tx, scope.tenantId, scope.siteId))
  ) {
    return tradeInExcess(tradeIn);
  }
  await tx.vehiclePurchase.updateMany({
    where,
    data: { trade_in_actual_value: null },
  });
  return none;
}
