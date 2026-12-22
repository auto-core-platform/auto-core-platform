import { Prisma, VehicleSaleStatus } from '@prisma/client';
import {
  mapReservationHistory,
  reservationAuditParams,
  reservationHistoryCustomerIds,
  reservationSnapshot,
  saleReservationDeposit,
} from './vehicle-reservation.js';

const NOTE = 'Kunde zahlt bar, Finanzierung läuft';
const row = (before: Prisma.JsonValue, after: Prisma.JsonValue) => ({
  id: 'a-1',
  occurred_at: new Date('2026-12-01T10:00:00Z'),
  actor_user_id: 'u-seller',
  before,
  after,
  diff: { event: 'RESERVATION_CHANGED' },
});

describe('reservation journal without personal data (AUT-2667)', () => {
  it('stores IDs, deposit and until-date, never a name or the note text', () => {
    const snapshot = reservationSnapshot({
      reserved_for_customer_id: 'cust-1',
      reserved_until: new Date('2026-12-12T00:00:00Z'),
      reservation_note: NOTE,
      reservation_deposit: 500,
    });
    const params = reservationAuditParams(
      'veh-1',
      'RESERVED',
      reservationSnapshot({
        reserved_for_customer_id: null,
        reserved_until: null,
        reservation_note: null,
      }),
      snapshot,
      'user-1',
      true,
    );

    expect(snapshot).toEqual({
      customer_id: 'cust-1',
      reserved_until: '2026-12-12',
      note: '[OMITTED]',
      deposit: '500.00',
    });
    expect(params.diff).toEqual({ event: 'RESERVED', note_changed: true });
    expect(JSON.stringify(params)).not.toContain('Finanzierung');
    expect(Object.keys(snapshot)).not.toContain('customer_name');
  });

  it('resolves names at read time from customer_id', () => {
    const rows = [
      row(
        { customer_id: 'cust-0', reserved_until: null },
        { customer_id: 'cust-1', reserved_until: '2026-12-12' },
      ),
    ];
    expect(reservationHistoryCustomerIds(rows).sort()).toEqual([
      'cust-0',
      'cust-1',
    ]);
    const [entry] = mapReservationHistory(
      rows,
      new Map([
        ['cust-0', 'Max Muster'],
        ['cust-1', 'Susi Sorglos'],
      ]),
    );
    expect(entry.customer_name).toBe('Susi Sorglos');
    expect(entry.previous_customer_name).toBe('Max Muster');
    expect(entry.reserved_until).toBe('2026-12-12');
  });

  it('ignores names and note text that old audit rows still hold', () => {
    const [entry] = mapReservationHistory([
      row(
        { customer_id: 'cust-0', customer_name: 'Alt Name', note: NOTE },
        { customer_id: 'cust-1', customer_name: 'Neu Name', note: NOTE },
      ),
    ]);
    expect(entry.customer_name).toBeNull();
    expect(entry.previous_customer_name).toBeNull();
    expect(entry.note).toBeNull();
    expect(JSON.stringify(entry)).not.toMatch(/Alt Name|Neu Name|Finanzierung/);
  });
});

describe('reservation deposit (AUT-3575)', () => {
  const held = { customer_id: 'cust-1', deposit: '1000.00' };
  const free = { customer_id: null, deposit: null };

  it('names the amount in the history, for a release the amount that was held', () => {
    const entries = mapReservationHistory([
      row(free, held),
      { ...row(held, free), diff: { event: 'RESERVATION_RELEASED' } },
      row(held, { customer_id: 'cust-1', deposit: null }),
    ]);
    expect(entries.map((entry) => entry.deposit)).toEqual([
      '1000.00',
      '1000.00',
      null,
    ]);
  });

  const sale = {
    status: VehicleSaleStatus.DRAFT as VehicleSaleStatus,
    customer_id: 'cust-1',
    reservation_deposit_snapshot: null as Prisma.Decimal | null,
    vehicle: {
      reserved_for_customer_id: 'cust-1' as string | null,
      reservation_deposit: new Prisma.Decimal(1000) as Prisma.Decimal | null,
    },
  };

  it('reads the vehicle reservation of the buyer for a draft', () => {
    expect(saleReservationDeposit(sale)?.toFixed(2)).toBe('1000.00');
    expect(
      saleReservationDeposit({ ...sale, customer_id: 'cust-2' }),
    ).toBeNull();
    expect(
      saleReservationDeposit({
        ...sale,
        vehicle: { ...sale.vehicle, reservation_deposit: null },
      }),
    ).toBeNull();
  });

  it('reads the frozen amount once the sale left DRAFT', () => {
    const invoiced = {
      ...sale,
      status: VehicleSaleStatus.INVOICED,
      reservation_deposit_snapshot: new Prisma.Decimal(800),
      vehicle: { reserved_for_customer_id: null, reservation_deposit: null },
    };
    expect(saleReservationDeposit(invoiced)?.toFixed(2)).toBe('800.00');
  });
});
