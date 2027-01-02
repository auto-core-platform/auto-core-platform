import { describe, expect, it, vi } from 'vitest';
import { computeGewaehrleistung } from '../../vehicle-stock/gewaehrleistung/compute-gewaehrleistung.js';
import { addIsoDays } from '../../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  DEMO_GEWAHRLEISTUNG_CASES,
  demoGewaehrleistungDates,
} from './gewaehrleistung-demo.constants.js';
import { seedDemoGewaehrleistungSales } from './gewaehrleistung-demo.fixture.js';
import { invoiceNumberTableMocks } from '../../finance/legal-entity-finance-settings.spec.support.js';

describe('seedDemoGewaehrleistungSales', () => {
  it('seeds relative-date consumer, negotiated, second-site, cancelled and B2B sale facts', async () => {
    const prisma = {
      customer: {
        create: vi
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: `customer-${data.email}`, ...data }),
          ),
      },
      vehicle: {
        create: vi
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: `vehicle-${data.vin}`, ...data }),
          ),
        update: vi.fn().mockResolvedValue({}),
      },
      vehicleSale: {
        create: vi
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: `sale-${data.sale_number}`, ...data }),
          ),
        update: vi.fn().mockResolvedValue({}),
      },
      ...invoiceNumberTableMocks(),
      site: { findFirst: vi.fn().mockResolvedValue(null) },
      financeSettings: { updateMany: vi.fn() },
      invoiceSequence: {
        upsert: vi
          .fn()
          .mockImplementation(({ create }) => Promise.resolve(create)),
      },
      invoice: {
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockImplementation(({ data }) =>
          Promise.resolve({
            id: `invoice-${data.vehicle_sale_id}`,
            ...data,
            customer: { type: 'PRIVATE' },
            vehicle: { make: 'Demo', model: 'Vehicle', year: 2020 },
            items: [
              { id: `item-${data.vehicle_sale_id}`, ...data.items.create },
            ],
          }),
        ),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      invoiceItem: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      vehicleLedgerEntry: {
        create: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn((work) => work(prisma)),
    } as any;
    const foundation = {
      defaultTenant: { id: 'tenant-1' },
      defaultLegalEntity: { id: 'legal-entity-1' },
      mainSite: { id: 'site-main' },
      grzSite: { id: 'site-grz' },
    } as any;
    const showroom = { id: 'showroom-1' } as any;
    const snapshotCommit = {
      commitV2Snapshot: vi.fn().mockResolvedValue({}),
    } as any;

    await seedDemoGewaehrleistungSales(
      prisma,
      foundation,
      showroom,
      { id: 'vendor-1' },
      snapshotCommit,
      new Date('2026-12-12T10:00:00.000Z'),
    );

    expect(prisma.vehicleSale.create).toHaveBeenCalledTimes(8);
    const sales = prisma.vehicleSale.create.mock.calls.map(
      ([{ data }]: [{ data: Record<string, any> }]) => data,
    );
    const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
    const byNumber = (n: string) =>
      sales.find((sale: Record<string, any>) => sale.sale_number === n)!;
    // today = 2026-12-12 (Vienna)
    const endsOn: Record<string, string | null> = {
      'DEMO-GW-TODAY': '2026-12-12',
      'DEMO-GW-YDAY': '2026-12-11',
      'DEMO-GW-1Y': '2026-12-22',
      'DEMO-GW-GRZ': '2027-01-01',
      'DEMO-GW-2Y': '2027-01-26',
      'DEMO-GW-80': '2027-03-02',
      'DEMO-GW-CANC': '2026-12-27',
      'DEMO-GW-B2B': null,
    };
    for (const [number, end] of Object.entries(endsOn)) {
      expect(day(byNumber(number).gewaehrleistung_ends_on)).toBe(end);
    }
    expect(byNumber('DEMO-GW-1Y')).toMatchObject({
      gewaehrleistung_shortened_negotiated: true,
      presumption_ends_on: byNumber('DEMO-GW-1Y').gewaehrleistung_ends_on,
    });
    expect(byNumber('DEMO-GW-B2B')).toMatchObject({
      buyer_is_consumer: false,
      presumption_ends_on: null,
    });
    expect(byNumber('DEMO-GW-CANC').status).toBe('CANCELLED');
    expect(byNumber('DEMO-GW-TODAY').status).toBe('DRAFT');
    expect(byNumber('DEMO-GW-GRZ').site_id).toBe('site-grz');
    expect(byNumber('DEMO-GW-2Y').site_id).toBe('site-main');
    // The cancelled sale gets no invoice, ledger sale entry or vehicle hand-over.
    expect(prisma.invoice.create).toHaveBeenCalledTimes(7);
    expect(snapshotCommit.commitV2Snapshot).toHaveBeenCalledTimes(7);
    expect(prisma.vehicleLedgerEntry.create).toHaveBeenCalledTimes(7);
    expect(prisma.vehicle.update).toHaveBeenCalledTimes(7);
    for (const [{ data }] of prisma.vehicleSale.update.mock.calls) {
      expect(data).toMatchObject({
        status: 'INVOICED',
        cost_basis_snapshot: expect.anything(),
        margin_vat_snapshot: expect.anything(),
        days_to_sell_snapshot: expect.any(Number),
        inventory_role_snapshot: 'USED',
      });
    }
    for (const [{ data }] of prisma.vehicle.create.mock.calls) {
      expect(data.inventory_role).toBe('USED');
      expect(data.stock_status).toBe('IN_STOCK');
      expect(data.stock_cost_basis).toBeDefined();
      expect(data.plate_normalized).toBe(
        data.plate.replace(/[\s.-]+/g, '').toUpperCase(),
      );
      expect(data.purchases.create.status).toBe('RECEIVED');
      expect(data.tenant_id).toBe('tenant-1');
      expect(data.purchases.create).not.toHaveProperty('tenant_id');
      expect(data.ledger_entries.create.entry_type).toBe('PURCHASE');
      expect(data.ledger_entries.create).not.toHaveProperty('tenant_id');
      expect(data.ledger_entries.create.amount).toBe(data.stock_cost_basis);
      expect(data.site_id === 'site-grz').toBe(data.plate === 'DEMO-GW-GRZ');
      expect(data.location_id).toBe(
        data.plate === 'DEMO-GW-GRZ' ? null : 'showroom-1',
      );
    }
    for (const [{ data }] of prisma.invoice.create.mock.calls) {
      expect(data.status).toBe('FINALIZED');
      expect(data.tax_mode).toBe('MARGIN_SCHEME');
      expect(data.items.create).toMatchObject({
        revenue_group_name: 'Vehicle used (margin)',
      });
      expect(data.items.create.quantity.toString()).toBe('1');
      expect(data.items.create.tax_rate.toString()).toBe('20');
    }
    for (const [{ data }] of prisma.vehicleLedgerEntry.create.mock.calls) {
      expect(data.entry_type).toBe('SALE');
      expect(data.amount.toNumber()).toBeLessThan(0);
      expect(data.vehicle_sale_id).toMatch(/^sale-/);
    }
    for (const [{ data }] of prisma.vehicle.update.mock.calls) {
      expect(data).toMatchObject({
        inventory_role: 'CUSTOMER',
        stock_status: null,
        stock_cost_basis: null,
        stock_received_at: null,
        reserved_for_customer_id: null,
      });
    }
    const createdCustomers = prisma.customer.create.mock.calls.map(
      ([{ data }]: [{ data: Record<string, any> }]) => data,
    );
    expect(createdCustomers).toHaveLength(8);
    expect(
      createdCustomers.filter((c: Record<string, any>) => c.type === 'COMPANY'),
    ).toHaveLength(1);
    for (const customer of createdCustomers) {
      expect(customer).toMatchObject({
        tenant_id: 'tenant-1',
        email: expect.stringContaining('@example.at'),
        phone: expect.stringMatching(/^\+43/),
        address_street: expect.any(String),
        address_zip: expect.any(String),
        address_city: expect.any(String),
        address_country: expect.any(String),
      });
    }
    expect(byNumber('DEMO-GW-2Y').customer_id).toBe(
      'customer-demo.gewaehrleistung.2y@example.at',
    );
    expect(
      sales.filter((sale: Record<string, any>) => sale.buyer_is_consumer),
    ).toHaveLength(7);
    for (const sale of sales) {
      expect(sale.contract_concluded_at).not.toEqual(sale.handed_over_at);
    }
  });

  it('keeps the 30/60/90 day windows filled for any seed date', async () => {
    for (const today of [
      '2026-12-12',
      '2027-03-31',
      '2028-03-02',
      '2029-12-31',
    ]) {
      const ends = DEMO_GEWAHRLEISTUNG_CASES.filter(
        (c) => c.endsInDays !== null && c.site === 'main' && !c.cancelled,
      ).map((c) => {
        const d = demoGewaehrleistungDates(today, c);
        const r = computeGewaehrleistung({
          ...d,
          buyerIsConsumer: true,
          shortenedNegotiated: c.shortened,
        });
        expect(r.error).toBeUndefined();
        return r.baseEndsOn!.toISOString().slice(0, 10);
      });
      const within = (a: number, b: number) =>
        ends.some(
          (e) => e >= addIsoDays(today, a) && e <= addIsoDays(today, b),
        );
      expect(within(0, 0)).toBe(true);
      expect(within(-1, -1)).toBe(true);
      expect(within(0, 30)).toBe(true);
      expect(within(31, 60)).toBe(true);
      expect(within(61, 90)).toBe(true);
    }
  });
});
