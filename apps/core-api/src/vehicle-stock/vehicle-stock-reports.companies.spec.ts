import { Prisma } from '@prisma/client';
import { omitVehicleCost } from './vehicle-cost-visibility.js';
import {
  ageTotalsByCompany,
  creditCompanyId,
  loadReportCompanies,
} from './vehicle-stock-reports.companies.js';
import type { MarginCreditEntry } from './vehicle-stock-reports.credits.js';

const TENANT = 'tenant-a';

function companiesOf(
  entities: Array<{ id: string; name: string; sites: string[] }>,
  authorized: string[],
) {
  const findMany = jest.fn().mockResolvedValue(
    entities.map((entity) => ({
      ...entity,
      sites: entity.sites.map((id) => ({ id })),
    })),
  );
  const listSites = jest.fn().mockResolvedValue(authorized);
  const load = loadReportCompanies(
    { legalEntity: { findMany } } as never,
    TENANT,
    listSites,
  );
  return { findMany, listSites, load };
}

const TWO = [
  { id: 'a', name: 'Auto GmbH', sites: ['wien', 'linz'] },
  { id: 'b', name: 'Graz GmbH', sites: ['graz'] },
];

describe('vehicle stock report companies', () => {
  it('asks only for the companies of the tenant', async () => {
    const { findMany, load } = companiesOf(TWO, ['wien']);
    await load;
    expect(findMany.mock.calls[0][0].where).toEqual({ tenant_id: TENANT });
  });

  it('tells nothing apart for a business with one company', async () => {
    const { load, listSites } = companiesOf([TWO[0]], ['wien']);
    const companies = await load;
    expect(companies.list(['a'])).toEqual([]);
    expect(companies.nameOf('a')).toBeUndefined();
    expect(listSites).not.toHaveBeenCalled();
  });

  it('names no other company to a caller with sites of one company only', async () => {
    const companies = await companiesOf(TWO, ['wien', 'linz']).load;
    expect(companies.list([])).toEqual([]);
  });

  it('adds the company of a row whose site has moved since', async () => {
    const companies = await companiesOf(TWO, ['wien']).load;
    expect(companies.list(['b'])).toEqual([
      { id: 'a', name: 'Auto GmbH' },
      { id: 'b', name: 'Graz GmbH' },
    ]);
  });

  it('keeps a credit with the company of its invoice, else of its site', async () => {
    const companies = await companiesOf(TWO, ['wien', 'graz']).load;
    const entry = (legal_entity_id: string | null) =>
      ({
        note: { original_invoice: { legal_entity_id } },
        sale: { site_id: 'graz' },
      }) as unknown as MarginCreditEntry;
    expect(creditCompanyId(companies, entry('a'))).toBe('a');
    expect(creditCompanyId(companies, entry(null))).toBe('b');
  });

  it('totals each company and hides its cost without the cost right', async () => {
    const companies = await companiesOf(TWO, ['wien', 'graz']).load;
    const row = (site_id: string, cost: string, received: string) => ({
      site_id,
      stock_cost_basis: new Prisma.Decimal(cost),
      stock_received_at: new Date(received),
    });
    const totals = ageTotalsByCompany(
      companies,
      companies.list([]),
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
