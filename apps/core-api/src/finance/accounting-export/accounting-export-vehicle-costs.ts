import { Prisma, VehicleLedgerEntryType } from '@prisma/client';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { ACCOUNT_NUMBER_PATTERN } from '../revenue-group.rules.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import { buildExportInstantFilter } from './accounting-export-period.js';
import {
  plainRow,
  toBlockers,
} from './accounting-export-vehicle-booking-row.js';
import type {
  AccountingExportBlockerCode,
  AccountingExportCandidate,
} from './accounting-export.types.js';

/**
 * AUT-4528: the vehicle ledger rows that move the car stock account after the purchase. Preparation cost
 * (own workshop and external) debits it against a contra account, so an external bill that is already
 * exported as a supplier bill is only reclassified and never owed twice. The sale credits it with the
 * frozen cost basis; a take-back books the counter entry. Each ledger row is written exactly once.
 * Rows of the opening import (they carry the purchase) belong to the opening balance, and the rows a
 * take-back carries into the new stock cycle (they carry the sale) are covered by its counter entry.
 */

const LEDGER_SELECT = {
  id: true,
  entry_type: true,
  amount: true,
  posting_date: true,
  createdAt: true,
  reversal_of_id: true,
  export_booked_at: true,
  cost_category: true,
  vehicle_id: true,
  vehicle: { select: { vin: true, site_id: true } },
  vehicle_sale: {
    select: {
      id: true,
      sale_number: true,
      site_id: true,
      cost_basis_snapshot: true,
    },
  },
} satisfies Prisma.VehicleLedgerEntrySelect;

export type ExportVehicleLedgerEntry = Prisma.VehicleLedgerEntryGetPayload<{
  select: typeof LEDGER_SELECT;
}>;

/** The purchase that brought the car into the stock cycle of a ledger row; its number names the car. */
export type ExportVehicleStockCycle = {
  number: string;
  siteId: string | null;
};

type AccountSetting = {
  account: string | undefined;
  code: AccountingExportBlockerCode;
  message: string;
};

function stockSetting(rules: AccountingExportAllocationRules): AccountSetting {
  return {
    account: rules.vehiclePurchaseStockAccount,
    code: 'VEHICLE_STOCK_ACCOUNT_MISSING',
    message: 'Vehicle stock account is missing in the export profile.',
  };
}

function contraSetting(
  entry: ExportVehicleLedgerEntry,
  rules: AccountingExportAllocationRules,
): AccountSetting {
  if (isCostOfSale(entry)) {
    return {
      account: rules.vehicleCostOfSaleAccount,
      code: 'VEHICLE_COST_OF_SALE_ACCOUNT_MISSING',
      message:
        'Cost of sale account for vehicles is missing in the export profile.',
    };
  }
  if (entry.entry_type === VehicleLedgerEntryType.WORKSHOP_COST) {
    return {
      account: rules.vehicleWorkAccount,
      code: 'VEHICLE_WORK_ACCOUNT_MISSING',
      message:
        'Contra account for own preparation work is missing in the export profile.',
    };
  }
  return {
    account: rules.vehicleExternalCostAccount,
    code: 'VEHICLE_EXTERNAL_COST_ACCOUNT_MISSING',
    message:
      'Contra account for external vehicle cost is missing in the export profile.',
  };
}

/** The cost of sale of a car: its sale, or a supplier bill entered after it (AUT-4605). */
function isCostOfSale(entry: ExportVehicleLedgerEntry): boolean {
  return (
    entry.entry_type === VehicleLedgerEntryType.SALE ||
    entry.entry_type === VehicleLedgerEntryType.COST_OF_SALE_CORRECTION
  );
}

/** A reversing row: the take-back of a sale books a positive SALE amount. */
function isSaleReversal(entry: ExportVehicleLedgerEntry): boolean {
  return entry.reversal_of_id !== null || entry.amount.gt(0);
}

/** Signed amount the stock account moves by (cost) or the cost of sale moves by (sale); null if unknown. */
function bookedAmount(entry: ExportVehicleLedgerEntry): Prisma.Decimal | null {
  if (entry.entry_type !== VehicleLedgerEntryType.SALE) return entry.amount;
  const basis = entry.vehicle_sale?.cost_basis_snapshot ?? null;
  return basis && isSaleReversal(entry) ? basis.neg() : basis;
}

function accountingIssues(
  entry: ExportVehicleLedgerEntry,
  settings: AccountSetting[],
  amount: Prisma.Decimal | null,
): { code: AccountingExportBlockerCode; message: string }[] {
  const issues = settings
    .filter(
      (setting) => !ACCOUNT_NUMBER_PATTERN.test(setting.account?.trim() ?? ''),
    )
    .map(({ code, message }) => ({ code, message }));
  if (amount === null) {
    issues.push({
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: `Sale ${saleNumber(entry)} has no frozen cost basis.`,
    });
  }
  return issues;
}

function saleNumber(entry: ExportVehicleLedgerEntry): string {
  return entry.vehicle_sale?.sale_number ?? '';
}

/** One row without tax: the amount's sign decides the side. */
function costRow(
  booking: Omit<Parameters<typeof plainRow>[0], 'amount' | 'text'> & {
    amount: Prisma.Decimal;
    text: string;
  },
) {
  const isCounter = booking.amount.isNegative();
  return {
    ...plainRow({
      ...booking,
      amount: booking.amount.abs(),
      text: isCounter ? `Storno ${booking.text}` : booking.text,
    }),
    polarity: isCounter ? ('H' as const) : ('S' as const),
  };
}

export function buildVehicleCostCandidate(
  entry: ExportVehicleLedgerEntry,
  cycle: ExportVehicleStockCycle,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const isSale = isCostOfSale(entry);
  const date = calendarDateInTimeZone(entry.posting_date);
  const amount = bookedAmount(entry);
  const stock = stockSetting(rules);
  const contra = contraSetting(entry, rules);
  const head = {
    id: entry.id,
    kind: isSale
      ? ('VEHICLE_COST_OF_SALE' as const)
      : ('VEHICLE_PREPARATION_COST' as const),
    number: cycle.number,
  };
  const blockers = toBlockers(
    accountingIssues(entry, [stock, contra], amount),
    head,
  );
  // The sale debits the cost of sale and credits the stock; preparation cost debits the stock.
  const [debit, credit] = isSale ? [contra, stock] : [stock, contra];
  const text = isSale
    ? `FZ ${cycle.number} Verkauf ${saleNumber(entry)}`
    : `FZ ${cycle.number} Aufbereitung`;
  // Says why the sale's cost of sale moves a second time: a late cost, else a supplier bill.
  const isCorrection =
    entry.entry_type === VehicleLedgerEntryType.COST_OF_SALE_CORRECTION;
  const correction = entry.cost_category ? 'Nachtrag' : 'Abgleich';
  return {
    ...head,
    date,
    siteId: cycle.siteId ?? '',
    linkedId: isSale ? entry.vehicle_sale?.id : entry.vehicle_id,
    snapshotHash: computeSnapshotHash({
      id: entry.id,
      date,
      total: amount?.toFixed(2),
      debit: debit.account,
      credit: credit.account,
    }),
    rows:
      blockers.length > 0
        ? []
        : [
            costRow({
              ...head,
              date,
              amount: amount!,
              account: debit.account!,
              counterAccount: credit.account!,
              text: isCorrection ? `${text} ${correction}` : text,
            }),
          ],
    blockers,
  };
}

/** The latest purchase received when the row was booked; a car without one is named by its VIN. */
function stockCycleOf(
  entry: ExportVehicleLedgerEntry,
  purchases: {
    vehicle_id: string | null;
    purchase_number: string;
    site_id: string | null;
    received_at: Date | null;
  }[],
): ExportVehicleStockCycle {
  // Newest first.
  const own = purchases.filter(
    (purchase) => purchase.vehicle_id === entry.vehicle_id,
  );
  const purchase =
    own.find((row) => row.received_at! <= entry.createdAt) ?? own.at(-1);
  return {
    number: purchase?.purchase_number ?? entry.vehicle.vin ?? entry.vehicle_id,
    // The sale's cost belongs to the company that invoiced it.
    siteId:
      entry.vehicle_sale?.site_id ?? purchase?.site_id ?? entry.vehicle.site_id,
  };
}

async function findExportLedgerRows(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
) {
  const sites = await prisma.site.findMany({
    where: { tenant_id: tenantId },
    select: { id: true, legal_entity_id: true },
  });
  const entitySiteIds = new Set(
    sites
      .filter((site) => site.legal_entity_id === legalEntityId)
      .map((site) => site.id),
  );
  const booked = {
    vehicle_purchase_id: null,
    vehicle_sale_id: null,
  };
  const entries = await prisma.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      posting_date: buildExportInstantFilter(dateFrom, dateTo),
      OR: [
        { ...booked, entry_type: VehicleLedgerEntryType.WORKSHOP_COST },
        {
          ...booked,
          entry_type: VehicleLedgerEntryType.ADJUSTMENT,
          cost_category: { not: null },
        },
        {
          entry_type: {
            in: [
              VehicleLedgerEntryType.SALE,
              VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
            ],
          },
          vehicle_sale_id: { not: null },
        },
      ],
    },
    select: LEDGER_SELECT,
    orderBy: [{ posting_date: 'asc' }, { id: 'asc' }],
  });
  if (entries.length === 0) return [];
  const purchases = await prisma.vehiclePurchase.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: sites.map((site) => site.id) },
      vehicle_id: { in: [...new Set(entries.map((row) => row.vehicle_id))] },
      received_at: { not: null },
    },
    select: {
      vehicle_id: true,
      purchase_number: true,
      site_id: true,
      received_at: true,
    },
    orderBy: [{ received_at: 'desc' }, { id: 'desc' }],
  });
  return entries
    .map((entry) => ({ entry, cycle: stockCycleOf(entry, purchases) }))
    .filter(
      ({ entry, cycle }) =>
        entitySiteIds.has(cycle.siteId ?? '') && !bookedAmount(entry)?.isZero(),
    );
}

export async function loadVehicleCostCandidates(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  rules: AccountingExportAllocationRules,
): Promise<AccountingExportCandidate[]> {
  const rows = await findExportLedgerRows(
    prisma,
    tenantId,
    legalEntityId,
    dateFrom,
    dateTo,
  );
  return rows.map(({ entry, cycle }) => {
    const candidate = buildVehicleCostCandidate(entry, cycle, rules);
    return entry.export_booked_at
      ? { ...candidate, alreadyExported: true }
      : candidate;
  });
}

/** Site ids of the entity's vehicle cost bookings in the period (export scope check). */
export async function listVehicleCostSiteIds(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<string[]> {
  const rows = await findExportLedgerRows(
    prisma,
    tenantId,
    legalEntityId,
    dateFrom,
    dateTo,
  );
  return rows.flatMap(({ cycle }) => (cycle.siteId ? [cycle.siteId] : []));
}
