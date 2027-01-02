import { describe, expect, it } from 'vitest';
import { REVEAL_CUSTOMER_PHONES } from './customer-phones.js';
import { projectCustomerDetail } from './customer-detail.projection.js';

describe('projectCustomerDetail', () => {
  it('projects customer detail with history metadata and stripped vehicles', () => {
    const vehicle = {
      id: 'vehicle-1',
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: 'token-1',
    };

    const result = projectCustomerDetail(
      {
        id: 'customer-1',
        further_phones: [],
        vehicles: [vehicle],
        sales_orders: [],
        workshop_orders: [
          {
            id: 'order-1',
            scheduled_start_at: new Date('2026-12-01T07:00:00.000Z'),
            vehicle,
          },
        ],
        invoices: [],
      } as never,
      { page: 2, limit: 10, skip: 10 },
      { workshopOrders: 25, invoices: 5 },
      [],
    );

    expect(result.vehicles).toEqual([{ id: 'vehicle-1' }]);
    expect(result.workshop_orders).toEqual([
      {
        id: 'order-1',
        scheduled_start_at: new Date('2026-12-01T07:00:00.000Z'),
        vehicle: { id: 'vehicle-1' },
      },
    ]);
    expect(result.workshop_orders_meta).toEqual({
      page: 2,
      pageSize: 10,
      totalCount: 25,
      pageCount: 3,
      hasMore: true,
    });
    expect(result.invoices_meta).toEqual({
      page: 2,
      pageSize: 10,
      totalCount: 5,
      pageCount: 1,
      hasMore: false,
    });
  });

  it('keeps both order snapshots out of every order row (AUT-3915, AUT-4028)', () => {
    const row = {
      id: 'order-1',
      intake_snapshot: { order: {} },
      cancel_snapshot: { lines: [] },
    };

    const result = projectCustomerDetail(
      { id: 'customer-1', further_phones: [], workshop_orders: [row] } as never,
      { page: 1, limit: 10, skip: 0 },
      { workshopOrders: 1, invoices: 0 },
      [],
      { salesOrders: [], workshopOrders: [row] },
    );

    expect([
      ...(result.workshop_orders ?? []),
      ...(result.open_workshop_orders ?? []),
    ]).toEqual([{ id: 'order-1' }, { id: 'order-1' }]);
  });

  it('shows all numbers, the preferred one first, and hides their columns (AUT-4905)', () => {
    const result = projectCustomerDetail(
      {
        id: 'customer-1',
        phone: '0664 1234567',
        phone_kind: 'MOBILE',
        phone_note: null,
        further_phones: [{ note: 'Büro', kind: 'WORK', phone: '0316 555123' }],
        further_phone_digits: ' 0316555123 ',
        invoices: [],
      } as never,
      { page: 1, limit: 10, skip: 0 },
      { workshopOrders: 0, invoices: 0 },
      [],
    );

    expect(result.phone).toBe('0664 1234567');
    expect(result.phone_numbers).toEqual([
      { phone: '0664 1234567', kind: 'MOBILE', note: null },
      { phone: '0316 555123', kind: 'WORK', note: 'Büro' },
    ]);
    for (const column of Object.keys(REVEAL_CUSTOMER_PHONES)) {
      expect(result).not.toHaveProperty(column);
    }
  });

  it('projects vehicle parties with day strings and the active flag', () => {
    const result = projectCustomerDetail(
      {
        id: 'customer-1',
        further_phones: [],
        vehicles: [],
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
        vehicle_parties: [
          {
            id: 'party-1',
            vehicle_id: 'vehicle-1',
            role: 'OWNER',
            valid_from: new Date('2020-01-01T00:00:00.000Z'),
            valid_to: null,
            source: 'MANUAL',
            vehicle: {
              id: 'vehicle-1',
              make: 'Synthetic',
              model: 'Car',
              plate: null,
            },
          },
          {
            id: 'party-2',
            vehicle_id: 'vehicle-2',
            role: 'PREVIOUS_OWNER',
            valid_from: null,
            valid_to: new Date('2021-01-01T00:00:00.000Z'),
            source: 'LEGACY_IMPORT',
            vehicle: {
              id: 'vehicle-2',
              make: 'Synthetic',
              model: 'Van',
              plate: 'S-1',
              vin: 'WAUZZZF40JUA00003',
            },
          },
        ],
      } as never,
      { page: 1, limit: 10, skip: 0 },
      { workshopOrders: 0, invoices: 0 },
      [],
    );

    expect(result.vehicle_parties).toEqual([
      expect.objectContaining({
        id: 'party-1',
        role: 'OWNER',
        valid_from: '2020-01-01',
        valid_to: null,
        is_active: true,
      }),
      expect.objectContaining({
        id: 'party-2',
        role: 'PREVIOUS_OWNER',
        valid_from: null,
        valid_to: '2021-01-01',
        is_active: false,
        vehicle: expect.objectContaining({ vin: 'WAUZZZF40JUA00003' }),
      }),
    ]);
  });

  it('strips custom_fields from nested vehicles, reserved_for_customer, and workshop_orders.vehicle', () => {
    const reservedCustomer = {
      id: 'cust-reserved',
      first_name: 'Reserved',
      custom_fields: { flottennummer: 'RES-1' },
    };
    const vehicle = {
      id: 'vehicle-1',
      custom_fields: { stellplatz: 'B4' },
      reserved_for_customer: reservedCustomer,
    };

    const result = projectCustomerDetail(
      {
        id: 'customer-1',
        further_phones: [],
        custom_fields: { flottennummer: 'TOP-1' },
        vehicles: [vehicle],
        sales_orders: [],
        workshop_orders: [
          {
            id: 'order-1',
            vehicle: { id: 'vehicle-1', custom_fields: { stellplatz: 'B4' } },
          },
        ],
        invoices: [],
      } as never,
      { page: 1, limit: 10, skip: 0 },
      { workshopOrders: 1, invoices: 0 },
      [],
    );

    expect(result.vehicles?.[0]).not.toHaveProperty('custom_fields');
    expect(
      (result.vehicles?.[0] as Record<string, unknown>)?.reserved_for_customer,
    ).not.toHaveProperty('custom_fields');
    expect(result.workshop_orders?.[0]?.vehicle).not.toHaveProperty(
      'custom_fields',
    );
  });
});
