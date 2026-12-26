/**
 * AUT-4681: finds cars whose booked preparation cost counted an undone part issue as a second
 * issue. Reads only.
 */
import {
  Prisma,
  PrismaClient,
  TransactionType,
  VehicleLedgerEntryType,
  WorkshopLineItemType,
  WorkshopOrderPurpose,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  stockPrepLaborCost,
  stockPrepPartsCost,
} from '../src/vehicle-stock/stock-prep-cost.js';
import { withoutReversed } from '../src/vehicle-stock/vehicle-ledger-reversed.js';

const BATCH_SIZE = 500;

export type WrongPrepCost = {
  tenantId: string;
  vehicleId: string;
  vin: string | null;
  orderNumber: string | null;
  ledgerEntryId: string;
  bookedAmount: string;
  partsCost: string;
  laborCost: string;
  overstatedBy: string;
};

type Store = Pick<PrismaClient, 'vehicleLedgerEntry' | 'inventoryTransaction'>;

const ENTRY_SELECT = {
  id: true,
  tenant_id: true,
  vehicle_id: true,
  workshop_order_id: true,
  amount: true,
  createdAt: true,
  vehicle: { select: { vin: true } },
  workshop_order: {
    select: {
      order_number: true,
      tasks: { select: { line_items: true } },
    },
  },
} satisfies Prisma.VehicleLedgerEntrySelect;

type Entry = Prisma.VehicleLedgerEntryGetPayload<{
  select: typeof ENTRY_SELECT;
}>;

type LaborLine = NonNullable<
  Entry['workshop_order']
>['tasks'][number]['line_items'][number];

function isWorkedLaborLine(line: LaborLine): boolean {
  return (
    line.type === WorkshopLineItemType.LABOR &&
    line.part_execution_status !== WorkshopPartLineExecutionStatus.CANCELLED
  );
}

function laborCostOf(entry: Entry): Prisma.Decimal {
  const lines = (entry.workshop_order?.tasks ?? [])
    .flatMap((task) => task.line_items)
    .filter(isWorkedLaborLine)
    .map((line) => ({
      ...line,
      internal_cost_rate: line.internal_cost_rate ?? new Prisma.Decimal(0),
    }));
  return stockPrepLaborCost(lines);
}

function consumptionOf(store: Store, entry: Entry) {
  return store.inventoryTransaction.findMany({
    where: {
      tenant_id: entry.tenant_id,
      type: TransactionType.WORKSHOP_CONSUMPTION,
      // Rows booked later are not part of this amount.
      createdAt: { lte: entry.createdAt },
      parts_reservation: {
        workshop_task_line_item: {
          workshop_task: { workshop_order_id: entry.workshop_order_id! },
        },
      },
    },
    select: { quantity: true, cost_basis: true },
  });
}

async function checkEntry(
  store: Store,
  entry: Entry,
): Promise<WrongPrepCost | null> {
  const rows = await consumptionOf(store, entry);
  const undone = rows.filter((row) => row.quantity.gt(0));
  if (undone.length === 0) return null;

  const partsCost = stockPrepPartsCost(rows);
  const laborCost = laborCostOf(entry);
  if (entry.amount.equals(partsCost.add(laborCost).toDecimalPlaces(2))) {
    return null;
  }
  const open = await withoutReversed(store, entry.tenant_id, [entry]);
  return open.length === 0
    ? null
    : toWrongPrepCost(entry, partsCost, laborCost, stockPrepPartsCost(undone));
}

function toWrongPrepCost(
  entry: Entry,
  partsCost: Prisma.Decimal,
  laborCost: Prisma.Decimal,
  undoneCost: Prisma.Decimal,
): WrongPrepCost {
  return {
    tenantId: entry.tenant_id,
    vehicleId: entry.vehicle_id,
    vin: entry.vehicle.vin,
    orderNumber: entry.workshop_order?.order_number ?? null,
    ledgerEntryId: entry.id,
    bookedAmount: entry.amount.toFixed(2),
    partsCost: partsCost.toFixed(2),
    laborCost: laborCost.toFixed(2),
    // The old sum added the undo rows instead of subtracting them: each counts twice.
    overstatedBy: undoneCost.mul(-2).toFixed(2),
  };
}

/** Preparation cost rows in id order, one page after the other. */
function preparationCostsAfter(
  store: Store,
  tenantId: string | undefined,
  cursor: string | undefined,
): Promise<Entry[]> {
  return store.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      id: cursor ? { gt: cursor } : undefined,
      entry_type: VehicleLedgerEntryType.WORKSHOP_COST,
      reversal_of_id: null,
      workshop_order: { is: { purpose: WorkshopOrderPurpose.STOCK_PREP } },
    },
    orderBy: { id: 'asc' },
    take: BATCH_SIZE,
    select: ENTRY_SELECT,
  });
}

export async function reportWrongPrepCosts(
  store: Store,
  tenantId?: string,
): Promise<WrongPrepCost[]> {
  const wrong: WrongPrepCost[] = [];
  let batch = await preparationCostsAfter(store, tenantId, undefined);

  while (batch.length > 0) {
    for (const entry of batch) {
      const found = await checkEntry(store, entry);
      if (found) wrong.push(found);
    }
    batch = await preparationCostsAfter(store, tenantId, batch.at(-1)!.id);
  }

  return wrong;
}
