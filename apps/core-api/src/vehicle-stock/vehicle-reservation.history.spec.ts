import { Prisma } from '@prisma/client';
import {
  mapReservationHistory,
  reservationAuditParams,
  reservationHistoryCustomerIds,
  reservationSnapshot,
} from './vehicle-reservation.js';

const NOTE = 'Kunde zahlt bar, Finanzierung läuft';
const row = (before: Prisma.JsonValue, after: Prisma.JsonValue) => ({
  id: 'a-1',
  occurred_at: new Date('2026-12-01T10:00:00Z'),
  actor_email: 'seller@example.com',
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
