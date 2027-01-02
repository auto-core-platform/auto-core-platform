import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { stockAgeAsOf } from './vehicle-stock-reports.as-of.js';
import {
  companySiteIds,
  loadReportCompanies,
} from './vehicle-stock-reports.companies.js';

const at = (day: string) => new Date(`${day}T12:00:00Z`);

function car(id: string, site_id: string, cost: number) {
  return {
    id,
    make: 'VW',
    model: 'Golf',
    year: 2020,
    vin: null,
    plate: null,
    site_id,
    location_id: null,
    inventory_role: 'USED',
    stock_status: 'AVAILABLE',
    purchases: [
      {
        id: `p-${id}`,
        status: 'RECEIVED',
        acquisition_kind: 'PURCHASE',
        purchase_price: new Prisma.Decimal(cost),
        received_at: at('2025-11-01'),
        payable_cancelled_at: null,
        updatedAt: at('2025-11-01'),
      },
    ],
    ledger_entries: [
      {
        entry_type: 'PURCHASE',
        amount: new Prisma.Decimal(cost),
        cost_category: null,
        reversal_of_id: null,
        vehicle_purchase_id: `p-${id}`,
        createdAt: at('2025-11-01'),
        posting_date: at('2025-11-01'),
      },
    ],
  };
}

async function report(
  legalEntityId?: string,
  cars = [car('1', 'wien', 8000), car('2', 'graz', 5000)],
  extra: { missing_cost?: 'true'; sort?: string } = {},
) {
  const prisma = {
    legalEntity: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'a', name: 'Auto Wien GmbH', sites: [{ id: 'wien' }] },
        { id: 'b', name: 'Auto Graz GmbH', sites: [{ id: 'graz' }] },
      ]),
    },
    vehicle: {
      findMany: vi.fn().mockResolvedValue(cars),
    },
    auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    storageLocation: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const companies = await loadReportCompanies(prisma as never, 'tenant-a');
  const reportSiteIds = ['wien', 'graz'];
  return stockAgeAsOf(prisma as never, {
    tenantId: 'tenant-a',
    companies,
    reportSiteIds,
    legalEntityId,
    siteIds: companySiteIds(companies, reportSiteIds, legalEntityId),
    authorizedSiteIds: reportSiteIds,
    asOf: '2025-12-31',
    dealerRoles: ['USED'],
    window: { page: 1, limit: 25, skip: 0 },
    ...extra,
  });
}

describe('vehicle stock at a past day: companies', () => {
  it('totals each company apart and names it on the row', async () => {
    const result = await report();
    expect(
      result.summary.by_company?.map((c) => [c.name, c.count, c.cost_basis]),
    ).toEqual([
      ['Auto Wien GmbH', 1, '8000.00'],
      ['Auto Graz GmbH', 1, '5000.00'],
    ]);
    expect(result.data.map((row) => row.company_name).sort()).toEqual([
      'Auto Graz GmbH',
      'Auto Wien GmbH',
    ]);
  });

  it('keeps only the chosen company', async () => {
    const result = await report('b');
    expect(result.data.map((row) => row.id)).toEqual(['2']);
    expect(result.summary.totals.cost_basis).toBe('5000.00');
    expect(result.summary.by_company?.map((c) => c.legal_entity_id)).toEqual([
      'b',
    ]);
  });
});

/** An imported car whose price nobody has entered yet (AUT-3620). */
function unpriced(id: string) {
  const base = car(id, 'wien', 0);
  return {
    ...base,
    purchases: [{ ...base.purchases[0], acquisition_kind: 'OPENING_BALANCE' }],
    ledger_entries: [],
  };
}

describe('vehicle stock at a past day: missing cost basis (AUT-3620)', () => {
  const cars = [
    unpriced('open'),
    car('free', 'wien', 0),
    car('paid', 'graz', 5000),
  ];

  it('reports the missing cost as null, keeps a recorded 0 and sorts missing last', async () => {
    for (const sort of ['cost_basis:asc', 'cost_basis:desc']) {
      const result = await report(undefined, cars, { sort });
      expect(result.data.at(-1)).toMatchObject({
        id: 'open',
        cost_basis: null,
      });
      expect(result.data.find((row) => row.id === 'free')?.cost_basis).toBe(
        '0.00',
      );
      expect(result.summary.totals).toMatchObject({
        count: 3,
        cost_basis: '5000.00',
        missing_cost_count: 1,
      });
    }
  });

  it('lists only the cars without a cost basis on request', async () => {
    const result = await report(undefined, cars, { missing_cost: 'true' });
    expect(result.data.map((row) => row.id)).toEqual(['open']);
    expect(result.total).toBe(1);
  });
});
