import { describe, expect, it } from 'vitest';
import { mapWorkshopOrderListRow } from './workshop-intake-query.helpers.js';
import type { WorkshopOrderWithRelations } from './workshop-order.helpers.js';

function listRow(mechanic: { name: string } | null) {
  return {
    id: 'order-1',
    order_number: 'WO-1',
    mechanic_id: mechanic ? 'mech-1' : null,
    scheduled_start_at: new Date('2026-06-10T07:30:00.000Z'),
    mechanic,
    estimates: [],
    invoices: [],
    loaner_bookings: [],
    online_booking_request: null,
    customer: null,
    vehicle: null,
    tasks: [],
  } as unknown as WorkshopOrderWithRelations & {
    mechanic: { name: string } | null;
  };
}

describe('mapWorkshopOrderListRow mechanic', () => {
  it('exposes the assigned mechanic name without the relation object', () => {
    const row = mapWorkshopOrderListRow(listRow({ name: 'Max Mechaniker' }));
    expect(row.mechanic_name).toBe('Max Mechaniker');
    expect(row).not.toHaveProperty('mechanic');
    expect(row.mechanic_id).toBe('mech-1');
  });

  it('returns null when no mechanic is assigned', () => {
    expect(mapWorkshopOrderListRow(listRow(null)).mechanic_name).toBeNull();
  });
});

describe('mapWorkshopOrderListRow service adviser (AUT-4906)', () => {
  it.each([
    [{ name: 'Eva Berger', is_active: false }, 'Eva Berger', false],
    [null, null, null],
  ])('answers %j as name and state', (relation, name, active) => {
    const row = mapWorkshopOrderListRow({
      ...listRow(null),
      service_advisor: relation,
    });
    expect(row).toMatchObject({
      service_advisor_name: name,
      service_advisor_active: active,
    });
    expect(row).not.toHaveProperty('service_advisor');
  });

  it('leaves both keys out when the person was not loaded', () => {
    const row = mapWorkshopOrderListRow(listRow(null));
    expect(row).not.toHaveProperty('service_advisor_name');
    expect(row).not.toHaveProperty('service_advisor_active');
  });
});
