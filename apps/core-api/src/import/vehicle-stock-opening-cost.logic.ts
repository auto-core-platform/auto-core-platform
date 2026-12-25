import {
  ImportRowAction,
  Prisma,
  VehicleCostCategory,
  VehicleInventoryRole,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import { deductibleInputVat } from '../vehicle-stock/vehicle-tax.js';
import { errorRow, invalidIssue } from './canonical-csv-cell.util.js';
import {
  decidedByExternalId,
  OpeningRowReader,
} from './vehicle-stock-opening.cells.js';
import type { DryRunRowResult } from './import.types.js';

const CATEGORIES = Object.values(VehicleCostCategory);

/** An imported car that a cost row can belong to. */
export type CostTarget = {
  purchaseId: string;
  vehicleId: string;
  siteId: string;
  siteCode: string;
  inventoryRole: VehicleInventoryRole;
  taxBasis: VehiclePurchaseTaxBasis;
  receivedOn: string;
  purchasePrice: Prisma.Decimal;
  vatRate: Prisma.Decimal;
  /** Sum of the cost rows already booked for this purchase. */
  bookedCosts: Prisma.Decimal;
  /** The car is still unsold in the stock cycle of this purchase. */
  open: boolean;
};

export type CostPlanContext = {
  cutoverDate: string;
  targetByOpeningId: Map<string, CostTarget>;
  /** External ids of cost rows already booked on a purchase that still stands. */
  importedExternalIds: Set<string>;
  /** External ids still mapped to a row of a cancelled purchase; a new import replaces it. */
  cancelledByExternalId: Map<string, string>;
  externalIdSeenInFile: Map<string, number>;
  /** Cost rows of this file planned so far, per purchase. */
  plannedCosts: Map<string, Prisma.Decimal>;
};

export type CostPayload = {
  external_id: string;
  purchase_id: string;
  vehicle_id: string;
  site_id: string;
  posting_date: string;
  amount: string;
  category: VehicleCostCategory;
  notes: string | null;
  /** Figures of the car for the dry-run totals. */
  site_code: string;
  inventory_role: VehicleInventoryRole;
  tax_basis: VehiclePurchaseTaxBasis;
  purchase_price: string;
  net_value_before: string;
  replaces_entity_id?: string;
};

/** Net value of a car: the price without deductible VAT plus its cost rows. */
export function netBookValue(
  target: Pick<CostTarget, 'purchasePrice' | 'taxBasis' | 'vatRate'>,
  costs: Prisma.Decimal,
): Prisma.Decimal {
  return target.purchasePrice
    .sub(
      deductibleInputVat(target.purchasePrice, target.taxBasis, target.vatRate),
    )
    .add(costs);
}

function readTarget(
  reader: OpeningRowReader,
  ctx: CostPlanContext,
): CostTarget | undefined {
  const openingId = reader.required('opening_external_id');
  if (!openingId) return undefined;
  const target = ctx.targetByOpeningId.get(openingId);
  if (!target) {
    reader.errors.push({
      code: 'IMPORT_VEHICLE_STOCK_UNKNOWN_OPENING',
      field: 'opening_external_id',
      message: 'the car is not imported as opening stock',
    });
  } else if (!target.open) {
    reader.errors.push({
      code: 'IMPORT_VEHICLE_STOCK_CAR_CLOSED',
      field: 'opening_external_id',
      message: 'the car is no longer unsold in this stock',
    });
  }
  return target;
}

function readPostingDate(
  reader: OpeningRowReader,
  cutoverDate: string,
  target: CostTarget | undefined,
): string | null {
  const postingDate = reader.day('posting_date', cutoverDate);
  if (postingDate && target && postingDate < target.receivedOn) {
    reader.errors.push({
      code: 'IMPORT_VEHICLE_STOCK_COST_BEFORE_RECEIPT',
      field: 'posting_date',
      message: 'posting_date is before the receipt date of the car',
    });
  }
  return postingDate;
}

function readAmount(reader: OpeningRowReader): Prisma.Decimal | null {
  const amount = reader.amount('amount', true);
  if (amount?.isZero()) {
    reader.errors.push(invalidIssue('amount', 'amount must not be 0.00'));
  }
  return amount;
}

/** Without a price the rule is checked when the price is added. */
function belowZero(target: CostTarget, planned: Prisma.Decimal): boolean {
  if (target.purchasePrice.isZero()) return false;
  return netBookValue(target, target.bookedCosts.add(planned)).lt(0);
}

export function planOpeningCostRow(
  rowNo: number,
  record: Record<string, string>,
  mapping: Record<string, string>,
  ctx: CostPlanContext,
): DryRunRowResult {
  const reader = new OpeningRowReader(record, mapping);
  const externalId = reader.required('external_id');
  const decided = decidedByExternalId(rowNo, externalId, ctx);
  if (decided) return decided;
  const target = readTarget(reader, ctx);
  const postingDate = readPostingDate(reader, ctx.cutoverDate, target);
  const amount = readAmount(reader);
  const category = reader.choice('cost_category', CATEGORIES);
  const complete = target && postingDate && amount && category;
  if (reader.errors.length > 0 || !complete) {
    return errorRow(rowNo, externalId || null, reader.errors);
  }
  const planned = (
    ctx.plannedCosts.get(target.purchaseId) ?? new Prisma.Decimal(0)
  ).add(amount);
  if (belowZero(target, planned)) {
    return errorRow(rowNo, externalId, [
      {
        code: 'IMPORT_VEHICLE_STOCK_NEGATIVE_COST_BASIS',
        field: 'amount',
        message: 'the costs would bring the cost basis below 0.00',
      },
    ]);
  }
  ctx.plannedCosts.set(target.purchaseId, planned);
  const payload: CostPayload = {
    external_id: externalId,
    purchase_id: target.purchaseId,
    vehicle_id: target.vehicleId,
    site_id: target.siteId,
    posting_date: postingDate,
    amount: amount.toFixed(2),
    category,
    notes: reader.text('notes') || null,
    site_code: target.siteCode,
    inventory_role: target.inventoryRole,
    tax_basis: target.taxBasis,
    purchase_price: target.purchasePrice.toFixed(2),
    net_value_before: netBookValue(target, target.bookedCosts).toFixed(2),
    replaces_entity_id: ctx.cancelledByExternalId.get(externalId),
  };
  return {
    row_no: rowNo,
    external_id: externalId,
    action: ImportRowAction.CREATE,
    entity_id: null,
    errors: [],
    warnings: [],
    normalized: payload,
  };
}
