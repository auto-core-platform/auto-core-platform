import type { INestApplication } from '@nestjs/common';
import {
  CreditNoteStatus,
  ImportEntityType,
  LegacyDocumentOrigin,
  LegacyDocumentType,
  LocationType,
  PartsReservationKind,
  PartsReservationStatus,
  TenantMemberRole,
  TransactionType,
  WorkshopLineItemType,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { grossProfitPeriods } from '../src/finance/gross-profit/gross-profit.period.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const PATH = '/api/finance/gross-profit';

type Figures = Record<string, string | null>;
type Report = {
  rows: Array<{ row: string; current: Figures; previous: Figures }>;
  total: { current: Figures; previous: Figures };
  imported: { current: number; previous: number };
  documents?: Array<Record<string, string | null>>;
};

describe('Gross profit API (e2e, AUT-4519)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let admin: string;
  let accounting: string;
  let sales: string;
  let tech: string;
  let siteId: string;
  let otherSiteId: string;
  let secondSiteId: string;
  const today = viennaToday();
  const month = today.slice(0, 7);

  const get = (
    path: string,
    query: Record<string, string> = {},
    auth = admin,
  ) =>
    request(app.getHttpServer())
      .get(path)
      .query(query)
      .set('Authorization', auth);
  const report = async (query: Record<string, string> = {}) =>
    (await get(PATH, { month, site_id: siteId, ...query }).expect(200))
      .body as Report;
  const revenueNet = async (site: string) =>
    Number(
      (
        await get('/api/finance/revenue-report', {
          from: `${month}-01`,
          to: today,
          site_id: site,
        }).expect(200)
      ).body.totals.net,
    );
  // A finished year, so month and year to date differ on every day of the run.
  const pastYear = Number(today.slice(0, 4)) - 2;
  const current = (body: Report, row: string) =>
    body.rows.find((entry) => entry.row === row)!.current;

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'aut4519-gp');
    const other = await createTestTenant(base, 'aut4519-other');
    const tenantId = tenant.tenantId;
    const prisma = createTenantAwarePrisma(base, tenantId);
    const fixture = await bankFixture(prisma, tenantId);
    siteId = fixture.site.id;
    otherSiteId = (
      await createTenantAwarePrisma(base, other.tenantId).site.findFirstOrThrow(
        { where: { tenant_id: other.tenantId } },
      )
    ).id;
    const customerId = (await prisma.customer.findFirstOrThrow()).id;
    // Noon keeps every document inside its day in any time zone of the run.
    const noon = (day: string) => new Date(`${day}T10:00:00.000Z`);

    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'GP-1',
        name: 'Regal',
        type: LocationType.bin,
      },
    });
    const article = (sku: string) =>
      prisma.catalogItem.create({
        data: { tenant_id: tenantId, sku, name: sku, retail_price: 30 },
      });
    const brake = await article('GP-BRAKE');
    const filter = await article('GP-FILTER');
    const rare = await article('GP-RARE');
    const stock = (data: {
      item_id: string;
      quantity: number;
      type: TransactionType;
      cost_basis?: number;
      reference_id?: string;
      parts_reservation_id?: string;
    }) =>
      prisma.inventoryTransaction.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          location_id: location.id,
          ...data,
        },
      });

    const invoice = async (
      number: string,
      items: Array<{
        quantity: number;
        unit_price: number;
        catalog_item_id?: string;
        workshop_task_line_item_id?: string;
      }>,
      extra: Record<string, unknown> = {},
      day = today,
    ) => {
      const net = items.reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
      return prisma.invoice.create({
        data: {
          ...fixture.ownership,
          customer_id: customerId,
          invoice_number: number,
          status: 'FINALIZED',
          date: noon(day),
          due_date: noon(day),
          site_id: siteId,
          total_net: net,
          total_tax: net * 0.2,
          total_gross: net * 1.2,
          items: {
            create: items.map((item) => ({
              tenant_id: tenantId,
              description: number,
              tax_rate: 20,
              line_total: item.quantity * item.unit_price,
              ...item,
            })),
          },
          ...extra,
        },
        include: { items: true },
      });
    };

    const vehicle = async (vin: string) =>
      prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          vin,
        },
      });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: 'WO-4519',
        vehicle_id: (await vehicle('WVWZZZ1KZAW000001')).id,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Service',
      },
    });
    const line = (
      type: WorkshopLineItemType,
      quantity: number,
      price: number,
      catalogItemId?: string,
    ) =>
      prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type,
          item_no: type,
          description: type,
          quantity,
          unit_price: price,
          catalog_item_id: catalogItemId,
          part_execution_status:
            type === WorkshopLineItemType.PART ? 'CONSUMED' : null,
        },
      });
    const labour = await line(WorkshopLineItemType.LABOR, 2, 100);
    const part = await line(WorkshopLineItemType.PART, 2, 50, brake.id);
    const fee = await line(WorkshopLineItemType.FEE, 1, 10);
    const reservation = await prisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: part.id,
        quantity: 2,
        quantity_consumed: 2,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.FULFILLED,
      },
    });
    await stock({
      item_id: brake.id,
      quantity: -2,
      type: TransactionType.WORKSHOP_CONSUMPTION,
      cost_basis: 20,
      parts_reservation_id: reservation.id,
    });
    await invoice(
      'RE-WORKSHOP',
      [
        { quantity: 2, unit_price: 100, workshop_task_line_item_id: labour.id },
        {
          quantity: 2,
          unit_price: 50,
          workshop_task_line_item_id: part.id,
          catalog_item_id: brake.id,
        },
        { quantity: 1, unit_price: 10, workshop_task_line_item_id: fee.id },
      ],
      { workshop_order_id: order.id },
    );

    const counter = await invoice('RE-COUNTER', [
      { quantity: 4, unit_price: 30, catalog_item_id: filter.id },
    ]);
    await stock({
      item_id: filter.id,
      quantity: -4,
      type: TransactionType.SALE_ISSUE,
      cost_basis: 10,
      reference_id: 'RE-COUNTER',
    });
    await invoice('RE-NOCOST', [
      { quantity: 1, unit_price: 25, catalog_item_id: rare.id },
    ]);
    await prisma.creditNote.create({
      data: {
        ...fixture.ownership,
        site_id: siteId,
        original_invoice_id: counter.id,
        status: CreditNoteStatus.FINALIZED,
        credit_number: 'GS-4519',
        date: new Date(`${today}T00:00:00.000Z`),
        reason: 'Return',
        total_net: 30,
        total_tax: 6,
        total_gross: 36,
        items: {
          create: {
            tenant_id: tenantId,
            original_invoice_item_id: counter.items[0].id,
            quantity: 1,
            snapshot: { net: '30.00', tax: '6.00', gross: '36.00' },
          },
        },
      },
    });

    const carSale = async (
      number: string,
      price: number,
      costBasis: number | null,
      site = siteId,
    ) => {
      const sale = await prisma.vehicleSale.create({
        data: {
          tenant_id: tenantId,
          site_id: site,
          sale_number: number,
          status: 'INVOICED',
          vehicle_id: (await vehicle(`WVWZZZ1KZAW0${number}`)).id,
          customer_id: customerId,
          sale_price: price,
          cost_basis_snapshot: costBasis,
        },
      });
      await invoice(`RE-${number}`, [{ quantity: 1, unit_price: price }], {
        vehicle_sale_id: sale.id,
        site_id: site,
      });
    };
    await carSale('CAR1', 10000, 8000);
    await carSale('CAR2', 5000, null);

    const second = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: fixture.ownership.legal_entity_id,
        code: 'GRZ',
        name: 'Graz',
      },
    });
    secondSiteId = second.id;
    const adminUser = await base.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: adminUser.id,
        site_id: second.id,
        is_active: true,
      },
    });
    await invoice('RE-SECOND', [{ quantity: 1, unit_price: 300 }], {
      site_id: second.id,
    });
    await carSale('CAR3', 1000, 600, second.id);
    for (const [number, price, monthOfYear] of [
      ['RE-JAN', 60, '01'],
      ['RE-MAR', 40, '03'],
    ] as const) {
      await invoice(
        number,
        [{ quantity: 1, unit_price: price }],
        {},
        `${pastYear}-${monthOfYear}-15`,
      );
    }

    const lastYear = grossProfitPeriods(month, 'month', today).previous.to;
    await invoice(
      'RE-LASTYEAR',
      [{ quantity: 1, unit_price: 77 }],
      {},
      lastYear,
    );

    const job = await prisma.importJob.create({
      data: {
        tenant_id: tenantId,
        entity_type: ImportEntityType.LEGACY_INVOICE,
        source_system: 'alt',
        file_name: 'alt.csv',
        file_sha256: randomUUID(),
        mapping_json: {},
        options_json: {},
        totals_json: {},
      },
    });
    await prisma.legacyDocument.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        source_system: 'alt',
        external_id: 'A-1',
        doc_type: LegacyDocumentType.INVOICE,
        origin: LegacyDocumentOrigin.PRIOR_SYSTEM,
        doc_no: 'A-1',
        doc_date: new Date(`${today}T00:00:00.000Z`),
        currency: 'EUR',
        net_total: 500,
        vat_total: 100,
        gross_total: 600,
        payload_json: {},
        payload_sha256: '0'.repeat(64),
        retain_until: new Date(`${today}T00:00:00.000Z`),
        import_job_id: job.id,
      },
    });

    const auth = app.get(AuthService);
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    const member = async (role: TenantMemberRole) =>
      `Bearer ${await createRoleBearer(app, base, tenant, siteId, role)}`;
    accounting = await member(TenantMemberRole.ACCOUNTING);
    sales = await member(TenantMemberRole.SALES);
    tech = await member(TenantMemberRole.TECH);
  });

  afterAll(async () => teardownTestApp(app, base));

  it('splits revenue, cost and gross profit by area and keeps unknown cost out', async () => {
    const body = await report();

    expect(current(body, 'labour')).toMatchObject({
      revenue: '200.00',
      cost: null,
      gross_profit: '200.00',
      percent: null,
      sold_hours: '2.00',
    });
    expect(current(body, 'parts_workshop')).toMatchObject({
      revenue: '100.00',
      cost: '40.00',
      gross_profit: '60.00',
      percent: '60.0',
      revenue_without_cost: '0.00',
    });
    // 120 - 30 credited, 30 cost; the 25 without a stock issue has no cost.
    expect(current(body, 'parts_counter')).toMatchObject({
      revenue: '115.00',
      cost: '30.00',
      gross_profit: '60.00',
      percent: '66.7',
      revenue_without_cost: '25.00',
    });
    expect(current(body, 'external')).toMatchObject({ revenue: '0.00' });
    expect(current(body, 'cars')).toMatchObject({
      revenue: '15000.00',
      cost: '8000.00',
      gross_profit: '2000.00',
      percent: '20.0',
      revenue_without_cost: '5000.00',
    });
    expect(current(body, 'other')).toMatchObject({
      revenue: '10.00',
      revenue_without_cost: '10.00',
    });
  });

  it('has the net revenue of the revenue report and the gross profit of the margin report', async () => {
    const body = await report();
    const revenue = await get('/api/finance/revenue-report', {
      from: `${month}-01`,
      to: today,
      site_id: siteId,
    }).expect(200);
    const margin = await get('/api/vehicle-stock/reports/margin', {
      from: `${month}-01`,
      to: today,
    }).expect(200);

    expect(body.total.current.revenue).toBe(revenue.body.totals.net);
    expect(current(body, 'cars').gross_profit).toBe(
      margin.body.totals.gross_margin_total,
    );
  });

  it('lists the documents behind a row', async () => {
    const body = await report({ row: 'parts_counter' });

    expect(body.documents?.map((d) => [d.number, d.revenue, d.cost])).toEqual([
      ['GS-4519', '-30.00', '-10.00'],
      ['RE-COUNTER', '120.00', '40.00'],
      ['RE-NOCOST', '25.00', null],
    ]);
  });

  it('compares with last year and counts imported documents apart', async () => {
    const body = await report();
    const other = body.rows.find((entry) => entry.row === 'other')!;

    expect(other.previous.revenue).toBe('77.00');
    expect(body.imported).toEqual({ current: 1, previous: 0 });
  });

  it('adds the earlier months in year to date', async () => {
    const march = `${pastYear}-03`;

    expect((await report({ month: march })).total.current.revenue).toBe(
      '40.00',
    );
    expect(
      (await report({ month: march, range: 'ytd' })).total.current.revenue,
    ).toBe('100.00');
  });

  it('adds up all sites of the user', async () => {
    const body = await report({ site_id: 'ALL' });
    const margin = await get('/api/vehicle-stock/reports/margin', {
      from: `${month}-01`,
      to: today,
      siteId: 'ALL',
    }).expect(200);

    expect(body.total.current.revenue).toBe(
      ((await revenueNet(siteId)) + (await revenueNet(secondSiteId))).toFixed(
        2,
      ),
    );
    expect(current(body, 'other').revenue).toBe('310.00');
    expect(current(body, 'cars')).toMatchObject({
      revenue: '16000.00',
      gross_profit: '2400.00',
    });
    expect(current(body, 'cars').gross_profit).toBe(
      margin.body.totals.gross_margin_total,
    );
  });

  it('keeps a site without membership out of all sites', async () => {
    const own = await get(PATH, { month, site_id: siteId }, accounting).expect(
      200,
    );
    const all = await get(PATH, { month, site_id: 'all' }, accounting).expect(
      200,
    );

    expect((all.body as Report).total).toEqual((own.body as Report).total);
    await get(PATH, { site_id: secondSiteId }, accounting).expect(404);
  });

  it('allows ACCOUNTING and refuses SALES, TECH and a foreign site', async () => {
    await get(PATH, { site_id: siteId }, accounting).expect(200);
    await get(PATH, { site_id: siteId }, sales).expect(403);
    await get(PATH, { site_id: siteId }, tech).expect(403);
    await get(PATH, { site_id: otherSiteId }).expect(404);
    await get(PATH, { month: `${month.slice(0, 4)}-13` }).expect(400);
  });

  it('shows zeros for a month without documents', async () => {
    const body = await report({ month: `${Number(month.slice(0, 4)) - 5}-01` });

    expect(body.total.current).toMatchObject({
      revenue: '0.00',
      gross_profit: '0.00',
      percent: null,
    });
  });
});
