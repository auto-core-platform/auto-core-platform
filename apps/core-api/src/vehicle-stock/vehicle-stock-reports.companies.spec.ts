import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { VehicleStockReportsService } from './vehicle-stock-reports.service.js';
import { omitVehicleCost } from './vehicle-cost-visibility.js';
import {
  ageTotalsByCompany,
  companyName,
  creditCompanyId,
  loadReportCompanies,
} from './vehicle-stock-reports.companies.js';
import type { MarginCreditEntry } from './vehicle-stock-reports.credits.js';

const TENANT = 'tenant-a';

type Entity = { id: string; name: string; sites: string[] };

const entityRows = (entities: Entity[]) =>
  entities.map((entity) => ({
    ...entity,
    sites: entity.sites.map((id) => ({ id })),
  }));

function companiesOf(entities: Entity[]) {
  const findMany = vi.fn().mockResolvedValue(entityRows(entities));
  const load = loadReportCompanies(
    { legalEntity: { findMany } } as never,
    TENANT,
  );
  return { findMany, load };
}

const TWO = [
  { id: 'a', name: 'Auto GmbH', sites: ['wien', 'linz'] },
  { id: 'b', name: 'Graz GmbH', sites: ['graz'] },
];
const BOTH = [
  { id: 'a', name: 'Auto GmbH' },
  { id: 'b', name: 'Graz GmbH' },
];

describe('vehicle stock report companies', () => {
  it('asks only for the companies of the tenant', async () => {
    const { findMany, load } = companiesOf(TWO);
    await load;
    expect(findMany.mock.calls[0][0].where).toEqual({ tenant_id: TENANT });
  });

  it('tells nothing apart for a business with one company', async () => {
    const companies = await companiesOf([TWO[0]]).load;
    expect(companies.list(['wien'], ['a'])).toEqual([]);
  });

  it('lists only the companies of the report sites and its rows', async () => {
    const companies = await companiesOf(TWO).load;
    expect(companies.list(['wien', 'linz'])).toEqual([]);
    expect(companies.list(['graz'])).toEqual([]);
    expect(companies.list(['wien', 'graz'])).toEqual(BOTH);
    expect(companies.list(['graz'], ['a'])).toEqual(BOTH);
  });

  it('names a company of a row that has no site left', async () => {
    const companies = await companiesOf([
      { id: 'a', name: 'Auto GmbH', sites: [] },
      { id: 'b', name: 'Graz GmbH', sites: ['graz'] },
    ]).load;
    expect(companyName(companies.list(['graz'], ['a']), 'a')).toBe('Auto GmbH');
  });

  it('keeps a credit with the company of its invoice, else of its site', async () => {
    const companies = await companiesOf(TWO).load;
    const entry = (legal_entity_id: string | null) =>
      ({
        note: { original_invoice: { legal_entity_id } },
        sale: { site_id: 'graz' },
      }) as unknown as MarginCreditEntry;
    expect(creditCompanyId(companies, entry('a'))).toBe('a');
    expect(creditCompanyId(companies, entry(null))).toBe('b');
  });

  it('totals each company and hides its cost without the cost right', async () => {
    const companies = await companiesOf(TWO).load;
    const row = (site_id: string, cost: string, received: string) => ({
      site_id,
      stock_cost_basis: new Prisma.Decimal(cost),
      stock_received_at: new Date(received),
    });
    const totals = ageTotalsByCompany(
      companies,
      companies.list(['wien', 'graz']),
      [
        row('wien', '100.10', '2020-01-01'),
        row('linz', '200.20', '2020-03-01'),
        row('graz', '50.00', '2020-03-01'),
      ],
      new Date('2020-02-01'),
    );
    expect(totals).toEqual([
      {
        legal_entity_id: 'a',
        name: 'Auto GmbH',
        count: 2,
        cost_basis: '300.30',
        over_90_count: 1,
        over_90_cost_basis: '100.10',
      },
      {
        legal_entity_id: 'b',
        name: 'Graz GmbH',
        count: 1,
        cost_basis: '50.00',
        over_90_count: 0,
        over_90_cost_basis: '0.00',
      },
    ]);
    expect(omitVehicleCost(totals)[0]).toEqual({
      legal_entity_id: 'a',
      name: 'Auto GmbH',
      count: 2,
      over_90_count: 1,
    });
  });
});

/** MAIN (in Graz) holds company B today; company A sold there before and has no site left. */
describe('vehicle stock reports: companies of the selected scope', () => {
  const invoice = (legal_entity_id: string) => ({
    id: 'inv-1',
    invoice_number: 'RE-1',
    date: new Date('2026-10-05T00:00:00Z'),
    total_net: new Prisma.Decimal('12000'),
    non_revenue_total: new Prisma.Decimal('0'),
    tax_mode: 'MARGIN_SCHEME',
    legal_entity_id,
  });
  const sale = {
    id: 'sale-1',
    sale_number: 'VS-1',
    vehicle_id: 'v-1',
    site_id: 'graz',
    seller_employee_id: null,
    seller_employee: null,
    inventory_role_snapshot: 'USED',
    cost_basis_snapshot: new Prisma.Decimal('10000'),
    days_to_sell_snapshot: 3,
    vehicle: { id: 'v-1', make: 'VW', model: 'Golf', year: 2020 },
    customer: { company_name: null, first_name: 'Max', last_name: 'Muster' },
  };
  const bill = {
    id: 'bill-1',
    amount: new Prisma.Decimal('100'),
    cost_category: null,
    posting_date: new Date('2026-10-06T00:00:00Z'),
    vehicle_sale: { ...sale, invoice: invoice('a') },
  };

  function service(entities: Entity[], invoiceCompany: string) {
    const empty = { _sum: {}, _count: { id: 0, _all: 0 } };
    const prisma = {
      legalEntity: {
        findMany: vi.fn().mockResolvedValue(entityRows(entities)),
      },
      vehicle: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        aggregate: vi.fn().mockResolvedValue(empty),
      },
      vehicleSale: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ ...sale, invoice: invoice(invoiceCompany) }]),
        count: vi.fn().mockResolvedValue(1),
        aggregate: vi.fn().mockResolvedValue(empty),
      },
      invoice: {
        aggregate: vi.fn().mockResolvedValue(empty),
        groupBy: vi
          .fn()
          .mockResolvedValue([
            { legal_entity_id: invoiceCompany, site_id: 'graz' },
          ]),
      },
      creditNote: { findMany: vi.fn().mockResolvedValue([]) },
      vehicleLedgerEntry: {
        findMany: vi
          .fn()
          .mockResolvedValue(invoiceCompany === 'a' ? [bill] : []),
      },
      site: { findMany: vi.fn().mockResolvedValue([]) },
    };
    return new VehicleStockReportsService(
      prisma as never,
      { getTenantId: vi.fn().mockResolvedValue(TENANT) } as never,
      {
        getSiteId: vi.fn().mockResolvedValue('graz'),
        listAuthorizedSiteIds: vi.fn().mockResolvedValue(['wien', 'graz']),
      } as never,
    );
  }
  const period = { from: '2026-10-01', to: '2026-10-31' };

  it('shows no line for another company when one site is selected', async () => {
    const reports = service(TWO, 'b');

    for (const siteId of [undefined, 'graz']) {
      const stock = await reports.stockAge({ siteId });
      const margin = await reports.margin({ ...period, siteId });

      expect(stock.summary).not.toHaveProperty('by_company');
      expect(margin.totals).not.toHaveProperty('by_company');
      expect(margin.data[0].company_name).toBeUndefined();
    }
    const all = await reports.stockAge({ siteId: 'ALL' });
    expect(all.summary.by_company).toHaveLength(2);
  });

  it('names the company without a site on its sale row and its minus row', async () => {
    const reports = service(
      [
        { id: 'a', name: 'Auto GmbH', sites: [] },
        { id: 'b', name: 'Graz GmbH', sites: ['wien', 'graz'] },
      ],
      'a',
    );

    const margin = await reports.margin({ ...period, siteId: 'ALL' });

    expect(margin.totals.by_company?.map((row) => row.name)).toEqual([
      'Auto GmbH',
      'Graz GmbH',
    ]);
    // The minus row of the late supplier bill first (newer), then the sale itself.
    expect(
      margin.data.map((row) => [
        'supplier_bill_correction' in row,
        row.company_name,
      ]),
    ).toEqual([
      [true, 'Auto GmbH'],
      [false, 'Auto GmbH'],
    ]);
  });
});
