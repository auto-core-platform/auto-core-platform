import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';

/** AUT-3623: two legal entities in one business, each with its own balance sheet. */
describe('Vehicle stock reports: two companies (e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let companyA = '';
  let companyB = '';
  let nameA = '';

  const auth = () => `Bearer ${suite.authToken}`;
  const get = async (path: string, query: Record<string, string>) =>
    (
      await request(suite.app.getHttpServer())
        .get(`/api/vehicle-stock/reports/${path}`)
        .query(query)
        .set('Authorization', auth())
        .expect(200)
    ).body;
  // Around today, so the invoices of this run are always inside the period.
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const margin = (query: Record<string, string> = {}) =>
    get('margin', { from: day(-2), to: day(2), siteId: 'ALL', ...query });
  const stock = (query: Record<string, string> = {}) =>
    get('stock-age', { siteId: 'ALL', ...query });
  const sum = (rows: Array<Record<string, string>>, key: string) =>
    rows.reduce((total, row) => total + Number(row[key]), 0).toFixed(2);

  async function sell(tag: string, price: number, salePrice: number) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price,
    });
    const sale = await request(suite.app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', auth())
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: suite.buyerId,
        sale_price: salePrice,
      })
      .expect(201);
    await request(suite.app.getHttpServer())
      .post(`/api/vehicle-sales/${sale.body.id}/finalize`)
      .set('Authorization', auth())
      .expect(201);
  }

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    companyA = suite.legalEntityId;
    const entityA = await suite.prisma.legalEntity.findFirstOrThrow({
      where: { id: companyA },
    });
    nameA = entityA.name;
    await sell('A-3623-SOLD', 10000, 12000);
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  it('shows no company totals or company names with one company', async () => {
    const report = await margin();
    expect(report.totals.by_company).toBeUndefined();
    expect(report.data[0].company_name).toBeUndefined();
    expect((await stock()).summary.by_company).toBeUndefined();
  });

  describe('after Graz moved to a second company', () => {
    beforeAll(async () => {
      // Company A keeps a lot of its own; MAIN then moves to company B, after the first sale.
      const lotOfA = await suite.createAdditionalLotSite({
        code: 'FIRMA-A',
        grantMembership: true,
      });
      const inA = await suite.createAndReceive({
        vin: vin('A-3623-STOCK'),
        sellerType: 'VENDOR',
        price: 7000,
      });
      await suite.prisma.vehicle.update({
        where: { id: inA.received.vehicle_id },
        data: { site_id: lotOfA.site.id, location_id: lotOfA.lot.id },
      });

      const {
        id: _id,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        ...entityA
      } = await suite.prisma.legalEntity.findFirstOrThrow({
        where: { id: companyA },
      });
      const entityB = await suite.prisma.legalEntity.create({
        data: { ...entityA, name: 'Graz Zweite GmbH' } as never,
      });
      companyB = entityB.id;
      const profile =
        await suite.prisma.legalEntityAccountingProfile.findFirstOrThrow({
          where: { legal_entity_id: companyA },
        });
      const {
        id: _profileId,
        createdAt: _profileCreated,
        updatedAt: _profileUpdated,
        ...profileData
      } = profile;
      await suite.prisma.legalEntityAccountingProfile.create({
        data: { ...profileData, legal_entity_id: companyB } as never,
      });
      await suite.prisma.site.updateMany({
        where: { tenant_id: suite.tenantId, code: 'MAIN' },
        data: { legal_entity_id: companyB },
      });

      await sell('B-3623-SOLD', 8000, 11000);
      await suite.createAndReceive({
        vin: vin('B-3623-STOCK'),
        sellerType: 'VENDOR',
        price: 5000,
      });
    });

    it('splits the stock value by company, adding up to the total', async () => {
      const report = await stock();
      // Sorted by company name.
      expect(report.summary.by_company).toEqual([
        expect.objectContaining({
          legal_entity_id: companyA,
          name: nameA,
          count: 1,
          cost_basis: '7000.00',
        }),
        expect.objectContaining({
          legal_entity_id: companyB,
          name: 'Graz Zweite GmbH',
          count: 1,
          cost_basis: '5000.00',
        }),
      ]);
      expect(sum(report.summary.by_company, 'cost_basis')).toBe(
        report.summary.totals.cost_basis,
      );
      expect(
        report.data.map((row: { company_name: string }) => row.company_name),
      ).toEqual(expect.arrayContaining(['Graz Zweite GmbH', nameA]));
    });

    it('counts a sale for the company of its invoice after the site moved', async () => {
      const report = await margin();
      const byCompany = report.totals.by_company;
      expect(byCompany).toEqual([
        expect.objectContaining({ legal_entity_id: companyA, count: 1 }),
        expect.objectContaining({ legal_entity_id: companyB, count: 1 }),
      ]);
      for (const key of [
        'sale_price_total',
        'cost_basis_total',
        'gross_margin_total',
      ]) {
        expect(sum(byCompany, key)).toBe(report.totals[key]);
      }
      // Both were sold at MAIN, which company B holds today.
      expect(byCompany[0].cost_basis_total).toBe('10000.00');
    });

    it('narrows both reports to one company', async () => {
      const sold = await margin({ legalEntityId: companyA });
      expect(sold.totals).toMatchObject({
        count: 1,
        cost_basis_total: '10000.00',
      });
      expect(sold.data).toEqual([
        expect.objectContaining({ company_name: nameA }),
      ]);
      expect(sold.totals.by_company).toHaveLength(1);

      const held = await stock({ legalEntityId: companyB });
      expect(held.summary.totals).toMatchObject({
        count: 1,
        cost_basis: '5000.00',
      });
      expect(held.data).toHaveLength(1);
    });

    it('returns nothing for a company the tenant does not have', async () => {
      const foreign = '00000000-0000-4000-8000-000000000000';
      expect((await margin({ legalEntityId: foreign })).data).toEqual([]);
      expect((await stock({ legalEntityId: foreign })).data).toEqual([]);
    });
  });
});
