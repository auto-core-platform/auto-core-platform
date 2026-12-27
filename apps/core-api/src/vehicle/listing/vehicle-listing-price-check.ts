import { Prisma, VehicleTaxScheme } from '@prisma/client';
import {
  costBasisOfCurrentCycle,
  taxPurchasePrice,
} from '../../vehicle-stock/vehicle-cost.js';
import {
  deductibleInputVat,
  vatInGross,
  vehicleTaxScheme,
} from '../../vehicle-stock/vehicle-tax.js';
import { loadSiteVatRate } from '../../vehicle-stock/vehicle-sale-vat.js';
import type { VehicleListingPriceWarning } from './dto/vehicle-listing-price.dto.js';

/** A change of more than this share of the saved price asks first. */
const MAX_CHANGE_RATIO = new Prisma.Decimal('0.2');

type PriceCheckClient = Pick<
  Prisma.TransactionClient,
  'site' | 'vehicleLedgerEntry' | 'vehiclePurchase'
>;

/** True when the price loses money against the Einstand of the current stock cycle, as the sale page counts it. */
async function isBelowCost(
  db: PriceCheckClient,
  input: {
    tenantId: string;
    siteId: string;
    stockPurchaseId: string;
    vehicle: Parameters<typeof vehicleTaxScheme>[0] & { id: string };
    price: Prisma.Decimal;
  },
): Promise<boolean> {
  const { tenantId, vehicle, price } = input;
  const [entries, purchase, rate] = await Promise.all([
    db.vehicleLedgerEntry.findMany({
      where: { tenant_id: tenantId, vehicle_id: vehicle.id },
    }),
    db.vehiclePurchase.findFirst({
      where: {
        tenant_id: tenantId,
        id: input.stockPurchaseId,
        vehicle: { tenant_id: tenantId, location: { site_id: input.siteId } },
      },
      select: { tax_basis: true },
    }),
    loadSiteVatRate(db as Prisma.TransactionClient, tenantId, input.siteId),
  ]);
  const inputVat = deductibleInputVat(
    taxPurchasePrice(entries),
    purchase?.tax_basis,
    rate,
  );
  const cost = costBasisOfCurrentCycle(entries).sub(inputVat);
  const standard = vehicleTaxScheme(vehicle) === VehicleTaxScheme.STANDARD;
  const revenue = standard ? price.sub(vatInGross(price, rate)) : price;
  return revenue.lt(cost);
}

/**
 * What a new asking price has to be confirmed for. Names the reason only, never an amount: without
 * `vehicle_stock.cost.read` it says "below the floor" instead of "below cost".
 */
export async function listingPriceWarnings(
  db: PriceCheckClient,
  input: Parameters<typeof isBelowCost>[1] & {
    savedPrice: Prisma.Decimal | null;
    canReadCost: boolean;
  },
): Promise<VehicleListingPriceWarning[]> {
  const { price, savedPrice } = input;
  if (savedPrice?.eq(price)) return [];
  const warnings: VehicleListingPriceWarning[] = [];
  if (savedPrice?.gt(0)) {
    const ratio = price.sub(savedPrice).abs().div(savedPrice);
    if (ratio.gt(MAX_CHANGE_RATIO)) warnings.push('LARGE_CHANGE');
  }
  if (await isBelowCost(db, input)) {
    warnings.push(input.canReadCost ? 'BELOW_COST' : 'BELOW_FLOOR');
  }
  return warnings;
}
