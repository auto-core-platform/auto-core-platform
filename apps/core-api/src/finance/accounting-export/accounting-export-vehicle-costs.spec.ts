import { describe, expect, it } from 'vitest';
import {
  Prisma,
  VehicleCostCategory,
  VehicleLedgerEntryType,
} from '@prisma/client';
import { DATEV_ALLOCATION_RULES } from './accounting-export-allocation-rules.js';
import {
  buildVehicleCostCandidate,
  type ExportVehicleLedgerEntry,
} from './accounting-export-vehicle-costs.js';

const RULES = {
  ...DATEV_ALLOCATION_RULES,
  vehiclePurchaseStockAccount: '3200',
  vehicleWorkAccount: '4980',
  vehicleExternalCostAccount: '4960',
  vehicleCostOfSaleAccount: '5200',
};
const CYCLE = { number: 'FA-1', siteId: 'site-1' };

function entry(
  type: VehicleLedgerEntryType,
  amount: number,
  extra: Partial<ExportVehicleLedgerEntry> = {},
): ExportVehicleLedgerEntry {
  return {
    id: 'entry-1',
    entry_type: type,
    amount: new Prisma.Decimal(amount),
    posting_date: new Date('2024-03-05T10:00:00.000Z'),
    createdAt: new Date('2024-03-05T10:00:00.000Z'),
    reversal_of_id: null,
    export_booked_at: null,
    vehicle_id: 'vehicle-1',
    vehicle: { vin: 'VIN1', site_id: 'site-1' },
    vehicle_sale: null,
    cost_category: null,
    ...extra,
  };
}

const sale = (basis: number | null) => ({
  vehicle_sale: {
    id: 'sale-1',
    sale_number: 'FV-1',
    site_id: 'site-1',
    cost_basis_snapshot: basis === null ? null : new Prisma.Decimal(basis),
  },
});

const booking = (candidate: ReturnType<typeof buildVehicleCostCandidate>) =>
  candidate.rows.map((row) => [
    row.polarity,
    row.gross,
    row.debtorAccount,
    row.revenueAccount,
    row.documentNumber,
  ]);

describe('buildVehicleCostCandidate (AUT-4528)', () => {
  it.each([
    ['a late cost (AUT-3589)', VehicleCostCategory.PAINT, 'Nachtrag'],
    ['a supplier bill', null, 'Abgleich'],
  ])('names the result correction of %s', (_case, category, word) => {
    const candidate = buildVehicleCostCandidate(
      entry(VehicleLedgerEntryType.COST_OF_SALE_CORRECTION, 250, {
        ...sale(1000),
        cost_category: category,
      }),
      CYCLE,
      RULES,
    );
    expect(candidate.rows[0].bookingText).toBe(`FZ FA-1 Verkauf FV-1 ${word}`);
  });

  it('debits the stock account for own work and external cost against their contra accounts', () => {
    expect(
      booking(
        buildVehicleCostCandidate(
          entry(VehicleLedgerEntryType.WORKSHOP_COST, 300),
          CYCLE,
          RULES,
        ),
      ),
    ).toEqual([['S', '300.00', '3200', '4980', 'FA-1']]);
    expect(
      booking(
        buildVehicleCostCandidate(
          entry(VehicleLedgerEntryType.ADJUSTMENT, 200),
          CYCLE,
          RULES,
        ),
      ),
    ).toEqual([['S', '200.00', '3200', '4960', 'FA-1']]);
  });

  it('books a cancelled cost on the opposite side', () => {
    const candidate = buildVehicleCostCandidate(
      entry(VehicleLedgerEntryType.ADJUSTMENT, -200, {
        reversal_of_id: 'entry-0',
      }),
      CYCLE,
      RULES,
    );
    expect(booking(candidate)).toEqual([
      ['H', '200.00', '3200', '4960', 'FA-1'],
    ]);
    expect(candidate.rows[0].bookingText).toBe('Storno FZ FA-1 Aufbereitung');
  });

  it('books the frozen cost basis at the sale and its counter entry at the take-back', () => {
    const sold = buildVehicleCostCandidate(
      entry(VehicleLedgerEntryType.SALE, -15000, sale(10500)),
      CYCLE,
      RULES,
    );
    expect(booking(sold)).toEqual([['S', '10500.00', '5200', '3200', 'FA-1']]);
    const takenBack = buildVehicleCostCandidate(
      entry(VehicleLedgerEntryType.SALE, 15000, {
        ...sale(10500),
        reversal_of_id: 'entry-0',
      }),
      CYCLE,
      RULES,
    );
    expect(booking(takenBack)).toEqual([
      ['H', '10500.00', '5200', '3200', 'FA-1'],
    ]);
  });

  it('names every missing account and writes no row', () => {
    const candidate = buildVehicleCostCandidate(
      entry(VehicleLedgerEntryType.SALE, -15000, sale(10500)),
      CYCLE,
      DATEV_ALLOCATION_RULES,
    );
    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers.map((blocker) => blocker.code)).toEqual([
      'VEHICLE_STOCK_ACCOUNT_MISSING',
      'VEHICLE_COST_OF_SALE_ACCOUNT_MISSING',
    ]);
  });

  it('blocks a sale without a frozen cost basis', () => {
    const candidate = buildVehicleCostCandidate(
      entry(VehicleLedgerEntryType.SALE, -15000, sale(null)),
      CYCLE,
      RULES,
    );
    expect(candidate.blockers.map((blocker) => blocker.code)).toEqual([
      'ACCOUNTING_MAPPING_INCOMPLETE',
    ]);
  });
});
