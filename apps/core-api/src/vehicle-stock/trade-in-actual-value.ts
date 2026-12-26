import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LegalEntityCountry,
  Prisma,
  VehicleLedgerEntryType,
  VehiclePurchaseStatus,
} from '@prisma/client';
import type { VehicleLedgerService } from './vehicle-ledger.service.js';

/**
 * AUT-4240: on a swap, AT takes what the old car is actually worth as its purchase price and as part of
 * the price of the sold car (§ 4 Abs. 6 UStG); DE takes the agreed amount. The customer pays and is billed
 * the same either way.
 */

export const TRADE_IN_ACTUAL_VALUE_INVALID =
  'VEHICLE_TRADE_IN_ACTUAL_VALUE_INVALID';
export const TRADE_IN_ACTUAL_VALUE_CAR_SOLD =
  'VEHICLE_TRADE_IN_ACTUAL_VALUE_CAR_SOLD';

type TradeInValues = {
  purchase_price: Prisma.Decimal;
  trade_in_actual_value?: Prisma.Decimal | null;
};

type Db = Pick<Prisma.TransactionClient, 'site' | 'vehiclePurchase'>;
type Ledger = Pick<VehicleLedgerService, 'append'>;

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
  tx: Prisma.TransactionClient,
  ledger: Ledger,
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
  if (!(await releaseActualValue(tx, ledger, scope.tenantId, tradeIn))) {
    throw new ConflictException({
      code: TRADE_IN_ACTUAL_VALUE_CAR_SOLD,
      message:
        'The traded-in car is already sold at its actual value. Invoice under the margin scheme.',
    });
  }
  return none;
}

type StoredTradeIn = TradeInValues & {
  id: string;
  status: VehiclePurchaseStatus;
  vehicle_id: string | null;
};

/**
 * Makes the agreed amount the whole purchase price again, when no sale price is reduced by the excess. False,
 * with nothing changed, once the received car was sold: its margin VAT is frozen on the split.
 */
export async function releaseActualValue(
  tx: Prisma.TransactionClient,
  ledger: Ledger,
  tenantId: string,
  tradeIn: StoredTradeIn,
): Promise<boolean> {
  if (!tradeIn.trade_in_actual_value) return true;
  if (tradeIn.status === VehiclePurchaseStatus.RECEIVED) {
    if (await isSoldSinceReceipt(tx, tenantId, tradeIn)) return false;
    await mergeExcessIntoPurchasePrice(tx, ledger, tenantId, tradeIn);
  }
  await tx.vehiclePurchase.updateMany({
    where: { id: tradeIn.id, tenant_id: tenantId },
    data: { trade_in_actual_value: null },
  });
  return true;
}

function findReceipt(
  tx: Pick<Prisma.TransactionClient, 'vehicleLedgerEntry'>,
  tenantId: string,
  purchaseId: string,
) {
  return tx.vehicleLedgerEntry.findFirst({
    where: {
      tenant_id: tenantId,
      vehicle_purchase_id: purchaseId,
      entry_type: VehicleLedgerEntryType.PURCHASE,
      reversal_of_id: null,
    },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true },
  });
}

export async function isSoldSinceReceipt(
  tx: Pick<Prisma.TransactionClient, 'vehicleLedgerEntry'>,
  tenantId: string,
  tradeIn: { id: string; vehicle_id: string | null },
): Promise<boolean> {
  const receipt = await findReceipt(tx, tenantId, tradeIn.id);
  if (!receipt || !tradeIn.vehicle_id) return false;
  const sold = await tx.vehicleLedgerEntry.findFirst({
    where: {
      tenant_id: tenantId,
      vehicle_id: tradeIn.vehicle_id,
      entry_type: VehicleLedgerEntryType.SALE,
      reversal_of_id: null,
      createdAt: { gte: receipt.createdAt },
    },
    select: { id: true },
  });
  return sold !== null;
}

/**
 * The receipt booked the excess apart from the purchase price. Both rows carry the time of the receipt, so the
 * positive one opens no new stock cycle, and the car's stock cost stays.
 */
async function mergeExcessIntoPurchasePrice(
  tx: Prisma.TransactionClient,
  ledger: Ledger,
  tenantId: string,
  tradeIn: StoredTradeIn,
): Promise<void> {
  const receipt = await findReceipt(tx, tenantId, tradeIn.id);
  const excess = tradeInExcess(tradeIn);
  if (!receipt || !tradeIn.vehicle_id || excess.isZero()) return;
  const rows = [
    [VehicleLedgerEntryType.PURCHASE, excess],
    [VehicleLedgerEntryType.ADJUSTMENT, excess.negated()],
  ] as const;
  for (const [entryType, amount] of rows) {
    await ledger.append(
      {
        vehicleId: tradeIn.vehicle_id,
        entryType,
        amount,
        vehiclePurchaseId: tradeIn.id,
        createdAt: receipt.createdAt,
        keepStockCost: true,
        notes: 'Trade-in actual value dropped (AUT-4240)',
      },
      tx,
    );
  }
}
