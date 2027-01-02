import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  costBasisAt,
  snapshotAt,
  stockSince,
  type AsOfLedgerRow,
  type AsOfPurchase,
} from './vehicle-stock-as-of.js';

const at = (day: string) => new Date(`${day}T12:00:00.000Z`);

function purchase(extra: Partial<AsOfPurchase> = {}): AsOfPurchase {
  return {
    id: 'p1',
    status: 'RECEIVED',
    acquisition_kind: 'DIRECT',
    received_at: at('2025-11-01'),
    payable_cancelled_at: null,
    updatedAt: at('2025-11-01'),
    ...extra,
  };
}

function row(
  entry_type: AsOfLedgerRow['entry_type'],
  amount: number,
  day: string,
  extra: Partial<AsOfLedgerRow> = {},
): AsOfLedgerRow {
  return {
    entry_type,
    amount: new Prisma.Decimal(amount),
    posting_date: at(day),
    createdAt: at(day),
    reversal_of_id: null,
    vehicle_purchase_id: null,
    ...extra,
  };
}

const CUTOFF = new Date('2025-12-31T23:00:00.000Z');
const basis = (purchases: AsOfPurchase[], ledger: AsOfLedgerRow[]) =>
  costBasisAt(purchases, ledger, CUTOFF).toFixed(2);

describe('vehicle stock at a past day', () => {
  it('has the car until it is sold and again after a take-back', () => {
    const sale = row('SALE', -15000, '2025-12-01');
    const takeBack = row('SALE', 15000, '2025-12-10', { reversal_of_id: 's' });
    expect(stockSince([purchase()], [], CUTOFF)).toEqual(at('2025-11-01'));
    expect(stockSince([purchase()], [sale], CUTOFF)).toBeNull();
    expect(stockSince([purchase()], [sale, takeBack], CUTOFF)).toEqual(
      at('2025-12-10'),
    );
    expect(
      stockSince([purchase()], [row('SALE', -1, '2026-01-02')], CUTOFF),
    ).toEqual(at('2025-11-01'));
  });

  it('drops a cancelled intake from the day of its cancellation', () => {
    const cancelled = purchase({
      status: 'CANCELLED',
      payable_cancelled_at: at('2025-12-05'),
    });
    expect(stockSince([cancelled], [], CUTOFF)).toBeNull();
    expect(
      stockSince(
        [{ ...cancelled, payable_cancelled_at: at('2026-01-05') }],
        [],
        CUTOFF,
      ),
    ).toEqual(at('2025-11-01'));
  });

  it('counts costs up to the day and not the later ones', () => {
    expect(
      basis(
        [purchase()],
        [
          row('PURCHASE', 10000, '2025-11-01'),
          row('ADJUSTMENT', 500, '2025-12-31'),
          row('ADJUSTMENT', 700, '2026-01-02'),
        ],
      ),
    ).toBe('10500.00');
  });

  it('keeps each cycle apart when the car was bought back', () => {
    const ledger = [
      row('PURCHASE', 10000, '2025-10-01'),
      row('SALE', -12000, '2025-11-01'),
      row('PURCHASE', 9000, '2025-12-01'),
    ];
    expect(basis([], ledger)).toBe('9000.00');
    expect(costBasisAt([], ledger, at('2025-10-15')).toFixed(2)).toBe(
      '10000.00',
    );
  });

  describe('an imported car that was cancelled', () => {
    const opening = (id: string, extra: Partial<AsOfPurchase> = {}) =>
      purchase({ id, acquisition_kind: 'OPENING_BALANCE', ...extra });
    const first = opening('p1', {
      status: 'CANCELLED',
      payable_cancelled_at: at('2025-12-10'),
    });
    /** Imported on `importedOn`, dated back to the receipt of 1 November. */
    const imported = (
      id: string,
      entry_type: AsOfLedgerRow['entry_type'],
      amount: number,
      importedOn: string,
      extra: Partial<AsOfLedgerRow> = {},
    ) =>
      row(entry_type, amount, '2025-11-01', {
        createdAt: at(importedOn),
        vehicle_purchase_id: id,
        ...extra,
      });
    const firstRows = [
      imported('p1', 'PURCHASE', 8000, '2025-12-01'),
      imported('p1', 'ADJUSTMENT', 300, '2025-12-01'),
    ];
    const counterRows = (day: string) => [
      imported('p1', 'PURCHASE', -8000, '2025-12-01', {
        posting_date: at(day),
        reversal_of_id: 'r1',
      }),
      imported('p1', 'ADJUSTMENT', -300, '2025-12-01', {
        posting_date: at(day),
        reversal_of_id: 'r2',
      }),
    ];

    it('is in stock with the values of the second import', () => {
      const purchases = [first, opening('p2')];
      const ledger = [
        ...firstRows,
        ...counterRows('2025-12-10'),
        imported('p2', 'PURCHASE', 9000, '2025-12-10'),
      ];
      expect(stockSince(purchases, ledger, CUTOFF)).toEqual(at('2025-11-01'));
      expect(basis(purchases, ledger)).toBe('9000.00');
    });

    it('does not add the replaced costs when the second import has no price yet', () => {
      const ledger = [
        ...firstRows,
        ...counterRows('2025-12-10'),
        imported('p2', 'ADJUSTMENT', 450, '2025-12-10'),
      ];
      const purchases = [first, opening('p2')];
      expect(basis(purchases, ledger)).toBe('450.00');
      // Asked for a day before the cancellation, the replaced import is gone as well.
      expect(costBasisAt(purchases, ledger, at('2025-12-05')).toFixed(2)).toBe(
        '450.00',
      );
    });

    it('keeps its cost on a day before the cancellation', () => {
      const cancelledLater = opening('p1', {
        status: 'CANCELLED',
        payable_cancelled_at: at('2026-01-05'),
      });
      const ledger = [...firstRows, ...counterRows('2026-01-05')];
      expect(stockSince([cancelledLater], ledger, CUTOFF)).not.toBeNull();
      expect(basis([cancelledLater], ledger)).toBe('8300.00');
    });
  });

  it('keeps the cost when the trade-in excess is merged into the price later', () => {
    const received = { createdAt: at('2025-12-20'), vehicle_purchase_id: 'p1' };
    const ledger = [
      row('PURCHASE', 9000, '2025-12-20', received),
      row('ADJUSTMENT', 1000, '2025-12-20', received),
      row('PURCHASE', 1000, '2026-01-05', received),
      row('ADJUSTMENT', -1000, '2026-01-05', received),
    ];
    expect(basis([purchase()], ledger)).toBe('10000.00');
  });

  it('dates the later added price of an imported car back to its receipt', () => {
    const opening = purchase({ acquisition_kind: 'OPENING_BALANCE' });
    const price = row('PURCHASE', 8000, '2026-01-03', {
      createdAt: at('2025-11-01'),
      vehicle_purchase_id: 'p1',
    });
    expect(basis([opening], [price])).toBe('8000.00');
    expect(basis([purchase()], [price])).toBe('0.00');
  });

  it('reads lot and status from the first change that started in stock', () => {
    const now = {
      site_id: 'site-2',
      location_id: null,
      inventory_role: 'CUSTOMER' as const,
      stock_status: null,
    };
    const then = {
      site_id: 'site-1',
      location_id: 'lot-1',
      inventory_role: 'USED',
      stock_status: 'IN_STOCK',
    };
    expect(snapshotAt(now, [{ stock_status: null }, then])).toEqual(then);
    expect(snapshotAt(now, [null, { stock_status: null }])).toBe(now);
  });
});
