import { mapReservationHistory } from './vehicle-reservation.js';

describe('mapReservationHistory (AUT-2669)', () => {
  const row = {
    id: 'a1',
    occurred_at: new Date('2026-12-01T09:00:00Z'),
    actor_user_id: 'u1',
    before: null,
    after: { customer_name: 'Pilot Kunde', reserved_until: null, note: null },
    diff: { event: 'RESERVED' },
  };

  it('names the actor from the id resolved at read time, not from the row', () => {
    const [line] = mapReservationHistory(
      [row],
      new Map(),
      new Map([['u1', 'Anna Huber']]),
    );
    expect(line.actor_name).toBe('Anna Huber');
    expect(line).not.toHaveProperty('actor_email');
  });

  it('has no actor name for an unknown id or a row without actor', () => {
    const lines = mapReservationHistory([
      row,
      { ...row, id: 'a2', actor_user_id: null },
    ]);
    expect(lines.map((l) => l.actor_name)).toEqual([null, null]);
  });
});
