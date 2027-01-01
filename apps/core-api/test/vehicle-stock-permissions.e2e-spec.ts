import { readFileSync } from 'node:fs';
import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { GlobalExceptionFilter } from '../src/common/index.js';
import { calendarYearInTimeZone } from '../src/sales/helpers/invoice-number.helpers.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';
import { createMemberBearer } from './tenant-test-utils.js';

const STOCK = '/api/vehicle-stock';
const YEAR = new Date().getUTCFullYear();
const MARGIN = `${STOCK}/reports/margin?from=${YEAR}-01-01&to=${YEAR}-12-31`;

type Method = 'get' | 'post' | 'patch';
type Role = 'ACCOUNTING' | 'TECH' | 'SALES' | 'ADMIN';

const readJson = (
  file: string,
): { errors?: Record<string, string> } & Record<string, unknown> =>
  JSON.parse(
    readFileSync(new URL(`../../../locales/${file}`, import.meta.url), 'utf8'),
  ) as never;

/** AUT-1776: VehicleStockController enforces the operation table (PermissionGuard). */
describe('Vehicle stock permissions (AUT-1776 e2e)', () => {
  let suite: VehicleStockSuite;
  let app: INestApplication;
  let vehicleId: string;
  let moveTargets: Array<{ siteId: string; lotId: string }>;
  const bearers = {} as Record<Role, string>;

  const call = (method: Method, url: string, auth: string, body?: object) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Authorization', auth);
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    // Same exception filter as production (configureCoreHttpApp), so the 403 body carries `code`.
    suite = await createVehicleStockSuite({
      configureApp: (instance) =>
        instance.useGlobalFilters(new GlobalExceptionFilter()),
    });
    app = suite.app;
    const { basePrisma, prisma, tenantId } = suite;
    const owner = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${tenantId}` },
    });
    const targets = [
      await suite.createAdditionalLotSite({ code: 'PERM-A' }),
      await suite.createAdditionalLotSite({ code: 'PERM-B' }),
    ];
    moveTargets = targets.map((t) => ({ siteId: t.site.id, lotId: t.lot.id }));
    const tenant = {
      tenantId,
      firebaseUid: owner.firebaseUid ?? '',
      email: owner.email,
      role: TenantMemberRole.OWNER,
    };
    for (const role of ['ACCOUNTING', 'TECH', 'SALES', 'ADMIN'] as const) {
      bearers[role] = await createMemberBearer(
        basePrisma,
        app.get(AuthService),
        tenant,
        role,
      );
      // Members work on the owner's site and may use the move target, so only the guard can say 403.
      const member = await basePrisma.user.findFirstOrThrow({
        where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenantId}` },
      });
      await basePrisma.user.update({
        where: { id: member.id },
        data: { active_site_id: owner.active_site_id },
      });
      for (const siteId of [
        owner.active_site_id as string,
        ...moveTargets.map((t) => t.siteId),
      ]) {
        await prisma.siteMembership.create({
          data: {
            tenant_id: tenantId,
            user_id: member.id,
            site_id: siteId,
            is_active: true,
          },
        });
      }
    }
    const { received } = await suite.createAndReceive({
      vin: vin('PERM1'),
      sellerType: 'VENDOR',
    });
    vehicleId = received.vehicle_id as string;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  type Route = {
    name: string;
    method: Method;
    url: () => string;
    body?: () => object | Promise<object>;
    success: number;
  };
  const routes: Route[] = [
    { name: 'list', method: 'get', url: () => `${STOCK}?page=1`, success: 200 },
    {
      name: 'capped count',
      method: 'get',
      url: () => `${STOCK}/capped-count`,
      // Past the guard the route demands a scope-context header (428), which is not what is tested here.
      success: 428,
    },
    {
      name: 'stock age report',
      method: 'get',
      url: () => `${STOCK}/reports/stock-age`,
      success: 200,
    },
    { name: 'margin report', method: 'get', url: () => MARGIN, success: 200 },
    {
      name: 'margin VAT corrections',
      method: 'get',
      url: () => `${STOCK}/reports/margin-vat-corrections`,
      success: 200,
    },
    {
      name: 'gewaehrleistung due',
      method: 'get',
      url: () => `${STOCK}/gewaehrleistung-due?endsWithinDays=30`,
      success: 200,
    },
    {
      name: 'detail',
      method: 'get',
      url: () => `${STOCK}/${vehicleId}`,
      success: 200,
    },
    {
      name: 'move targets',
      method: 'get',
      url: () => `${STOCK}/${vehicleId}/move-targets`,
      success: 200,
    },
    {
      name: 'patch',
      method: 'patch',
      url: () => `${STOCK}/${vehicleId}`,
      body: () => ({ mileage: 4321 }),
      success: 200,
    },
  ];
  const moveRoute: Route = {
    name: 'move site',
    method: 'post',
    url: () => `${STOCK}/${vehicleId}/move-site`,
    // Moves to whichever lot the vehicle is not in, so every role can move it in turn.
    body: async () => {
      const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
        where: { id: vehicleId },
      });
      const target =
        moveTargets.find((t) => t.lotId !== vehicle.location_id) ??
        moveTargets[0];
      return {
        toSiteId: target.siteId,
        toLocationId: target.lotId,
        expectedLocationId: vehicle.location_id,
        // The vehicle has a sale draft, which moves along (AUT-3590).
        moveDraftSales: true,
      };
    },
    success: 201,
  };
  const allRoutes = [...routes, moveRoute];
  // Margin reports need vehicle_stock.report.margin (AUT-3609): OWNER, ADMIN and ACCOUNTING, not SALES.
  const costRoutes = routes.filter((route) =>
    ['margin report', 'margin VAT corrections'].includes(route.name),
  );
  const salesRoutes = routes.filter((route) => !costRoutes.includes(route));
  const reportRoutes = routes.filter(
    (route) => route.name === 'stock age report' || costRoutes.includes(route),
  );

  const expectRefused = async (role: Role, route: Route) => {
    const res = await call(
      route.method,
      route.url(),
      bearers[role],
      await route.body?.(),
    ).expect(403);
    expect(res.body).toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN_PERMISSION',
    });
  };

  describe('role TECH', () => {
    it.each(allRoutes)('refuses $name with 403 and a code', (route) =>
      expectRefused('TECH', route),
    );
  });

  describe('role ACCOUNTING (AUT-3609)', () => {
    it.each(allRoutes.filter((route) => !reportRoutes.includes(route)))(
      'refuses $name with 403 and a code',
      (route) => expectRefused('ACCOUNTING', route),
    );

    it.each(reportRoutes)('reads $name', async (route) => {
      await call(route.method, route.url(), bearers.ACCOUNTING).expect(200);
    });

    /** A margin sale of 12,000 on a purchase of 9,000, to its own buyer so other tests keep their counts. */
    async function sellOnMargin() {
      const { received } = await suite.createAndReceive({
        vin: vin('ACCMARGIN'),
        sellerType: 'CUSTOMER',
        price: 9000,
      });
      const buyer = await suite.prisma.customer.create({
        data: {
          tenant_id: suite.tenantId,
          type: 'PRIVATE',
          first_name: 'Synthetic',
          last_name: 'Margin Buyer',
          address_street: 'Beispielgasse 3',
          address_zip: '4020',
          address_city: 'Linz',
          address_country: 'AT',
        },
      });
      const sale = await call('post', '/api/vehicle-sales', bearers.ADMIN, {
        vehicle_id: received.vehicle_id as string,
        customer_id: buyer.id,
        sale_price: 12000,
      }).expect(201);
      const saleId = sale.body.id as string;
      const finalized = await call(
        'post',
        `/api/vehicle-sales/${saleId}/finalize`,
        bearers.ADMIN,
      ).expect(201);
      return { saleId, invoiceDate: finalized.body.invoice.date as string };
    }

    it('gets Einstand in all three reports, none of it for another tenant', async () => {
      const age = await call(
        'get',
        `${STOCK}/reports/stock-age?limit=100&sort=cost_basis:desc`,
        bearers.ACCOUNTING,
      ).expect(200);
      expect(age.body.summary.totals).toHaveProperty('cost_basis');
      expect(age.body.data).toContainEqual(
        expect.objectContaining({
          id: vehicleId,
          cost_basis: expect.any(String),
        }),
      );
      const { saleId, invoiceDate } = await sellOnMargin();
      // The Vienna year of the invoice itself, so a run over New Year still finds the sale.
      const year = calendarYearInTimeZone(new Date(invoiceDate));
      const marginUrl = `${STOCK}/reports/margin?from=${year}-01-01&to=${year}-12-31`;
      const margin = await call('get', marginUrl, bearers.ACCOUNTING).expect(
        200,
      );
      const marginRow = margin.body.data.find(
        (row: { id: string }) => row.id === saleId,
      );
      expect(Number(marginRow.cost_basis_snapshot)).toBe(9000);
      // 12,000 - 9,000 Einstand - 500 margin VAT
      expect(Number(marginRow.gross_margin_eur)).toBe(2500);

      // Stored like a sale from before the margin VAT fix, so the corrections list it.
      await suite.prisma.vehicleSale.update({
        where: { id: saleId },
        data: { purchase_price_snapshot: null, margin_vat_snapshot: 100 },
      });
      const correctionsUrl = `${STOCK}/reports/margin-vat-corrections`;
      const corrections = await call(
        'get',
        correctionsUrl,
        bearers.ACCOUNTING,
      ).expect(200);
      expect(corrections.body.data).toContainEqual(
        expect.objectContaining({
          sale_id: saleId,
          purchase_price: '9000.00',
          tax_old: '100.00',
        }),
      );

      const foreign = `Bearer ${suite.otherAuthToken}`;
      for (const url of [marginUrl, correctionsUrl]) {
        const res = await call('get', url, foreign).expect(200);
        expect(res.body.data).toEqual([]);
      }
    });
  });

  // Moving changes the vehicle's site, so it runs after every role has read and patched it.
  describe('role SALES without vehicle_stock.cost.read (AUT-1714)', () => {
    it.each(costRoutes)('refuses $name with 403', async (route) => {
      const res = await call(route.method, route.url(), bearers.SALES).expect(
        403,
      );
      expect(res.body).toMatchObject({
        statusCode: 403,
        code: 'FORBIDDEN_PERMISSION',
      });
    });

    it('serves detail, list and stock age without any cost or margin field', async () => {
      const bodies = await Promise.all(
        [
          `${STOCK}/${vehicleId}`,
          `${STOCK}?page=1`,
          `${STOCK}/reports/stock-age`,
        ].map(
          async (url) =>
            (await call('get', url, bearers.SALES).expect(200)).body,
        ),
      );
      const text = JSON.stringify(bodies);
      for (const key of [
        'stock_cost_basis',
        '"cost_basis"',
        'ledger_entries',
        'calculated_profit',
        'over_90_cost_basis',
        'purchase_price',
        'missing_cost_count',
      ]) {
        expect(text).not.toContain(key);
      }
    });

    it('ignores the missing-cost filter of the stock age for SALES', async () => {
      const url = `${STOCK}/reports/stock-age`;
      const all = await call('get', url, bearers.SALES).expect(200);
      const filtered = await call(
        'get',
        `${url}?missing_cost=true`,
        bearers.SALES,
      ).expect(200);
      expect(filtered.body.meta.total).toBe(all.body.meta.total);
      expect(all.body.meta.total).toBeGreaterThanOrEqual(1);
    });

    it('omits cost in the PATCH response for SALES and keeps it for ADMIN', async () => {
      const sales = await call(
        'patch',
        `${STOCK}/${vehicleId}`,
        bearers.SALES,
        { mileage: 4322 },
      ).expect(200);
      expect(sales.body.mileage).toBe(4322);
      for (const key of ['cost_basis', 'ledger_entries', 'stock_cost_basis']) {
        expect(sales.body).not.toHaveProperty(key);
      }
      const admin = await call(
        'patch',
        `${STOCK}/${vehicleId}`,
        bearers.ADMIN,
        { mileage: 4323 },
      ).expect(200);
      expect(admin.body).toHaveProperty('cost_basis');
    });

    it('omits cost snapshots and previews of a vehicle sale for SALES, keeps them for ADMIN', async () => {
      const owner = await suite.basePrisma.user.findFirstOrThrow({
        where: { firebaseUid: `e2e-user-${suite.tenantId}` },
      });
      const buyer = await suite.prisma.customer.create({
        data: {
          tenant_id: suite.tenantId,
          type: 'PRIVATE',
          first_name: 'Synthetic',
          last_name: 'Buyer',
          address_street: 'Beispielgasse 2',
          address_zip: '4020',
          address_city: 'Linz',
          address_country: 'AT',
        },
      });
      const sale = await suite.prisma.vehicleSale.create({
        data: {
          tenant_id: suite.tenantId,
          site_id: owner.active_site_id as string,
          sale_number: `VS-COST-${Date.now()}`,
          status: 'DRAFT',
          vehicle_id: vehicleId,
          customer_id: buyer.id,
          sale_price: 27900,
          cost_basis_snapshot: 23500,
          margin_vat_snapshot: 10,
        },
      });
      const url = `/api/vehicle-sales/${sale.id}`;
      const sales = await call('get', url, bearers.SALES).expect(200);
      const text = JSON.stringify(sales.body);
      for (const key of [
        'cost_basis_preview',
        'margin_vat_preview',
        'cost_basis_snapshot',
        'margin_vat_snapshot',
        'stock_cost_basis',
      ]) {
        expect(text).not.toContain(key);
      }
      const admin = await call('get', url, bearers.ADMIN).expect(200);
      expect(admin.body).toHaveProperty('cost_basis_preview');
      expect(admin.body).toHaveProperty('cost_basis_snapshot');
    });

    it('keeps cost fields in the detail for ADMIN', async () => {
      const res = await call(
        'get',
        `${STOCK}/${vehicleId}`,
        bearers.ADMIN,
      ).expect(200);
      expect(res.body).toHaveProperty('cost_basis');
      expect(res.body).toHaveProperty('ledger_entries');
    });
  });

  it.each(['TECH', 'ACCOUNTING'] as const)(
    'AUT-3579: refuses %s the tax case and the margin waiver',
    async (role) => {
      const id = '00000000-0000-4000-8000-000000000000';
      for (const [method, url, body] of [
        [
          'post',
          `/api/vehicle-purchases/${id}/tax-basis`,
          { tax_basis: 'DEALER_MARGIN' },
        ],
        ['put', `/api/vehicle-sales/${id}/margin-waiver`, { waived: true }],
      ] as const) {
        const res = await request(app.getHttpServer())
          [method](url)
          .set('Authorization', bearers[role])
          .send(body)
          .expect(403);
        expect(res.body.code).toBe('FORBIDDEN_PERMISSION');
      }
    },
  );

  describe('Einstand outside the stock routes (AUT-3578)', () => {
    const COST_TEXT = /stock_cost_basis|purchase_price/;

    const salesPurchase = (tag: string) =>
      call('post', '/api/vehicle-purchases', bearers.SALES, {
        seller_type: 'VENDOR',
        vendor_id: suite.vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: vin(tag),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        purchase_price: 9000,
      }).expect(201);

    it.each([
      ['GET /vehicles', () => '/api/vehicles?pageSize=50', 'stock_cost_basis'],
      [
        'GET /vehicles/:id',
        () => `/api/vehicles/${vehicleId}`,
        'purchase_price',
      ],
      [
        'GET /vehicle-purchases',
        () => '/api/vehicle-purchases?pageSize=50',
        'purchase_price',
      ],
    ])('%s omits it for SALES and keeps it for ADMIN', async (_n, url, key) => {
      const sales = await call('get', url(), bearers.SALES).expect(200);
      const text = JSON.stringify(sales.body);
      expect(text).toContain(vin('PERM1'));
      expect(text).not.toMatch(COST_TEXT);
      const admin = await call('get', url(), bearers.ADMIN).expect(200);
      expect(JSON.stringify(admin.body)).toContain(key);
    });

    it('GET /vehicle-purchases/:id of a received purchase omits the price for SALES only', async () => {
      const purchase = await suite.prisma.vehiclePurchase.findFirstOrThrow({
        where: { tenant_id: suite.tenantId, vehicle_id: vehicleId },
      });
      const url = `/api/vehicle-purchases/${purchase.id}`;
      const sales = await call('get', url, bearers.SALES).expect(200);
      expect(sales.body.id).toBe(purchase.id);
      expect(sales.body).not.toHaveProperty('purchase_price');
      const admin = await call('get', url, bearers.ADMIN).expect(200);
      expect(admin.body).toHaveProperty('purchase_price');
    });

    it('lets SALES record a purchase, see the draft price and lose it on receive', async () => {
      const created = await salesPurchase('SALESEK');
      expect(Number(created.body.purchase_price)).toBe(9000);
      const url = `/api/vehicle-purchases/${created.body.id}`;
      const patched = await call('patch', url, bearers.SALES, {
        purchase_price: 9500,
      }).expect(200);
      expect(Number(patched.body.purchase_price)).toBe(9500);
      const draft = await call('get', url, bearers.SALES).expect(200);
      expect(Number(draft.body.purchase_price)).toBe(9500);

      const received = await call(
        'post',
        `${url}/receive`,
        bearers.SALES,
      ).expect(201);
      expect(JSON.stringify(received.body)).not.toMatch(COST_TEXT);
      const after = await call('get', url, bearers.SALES).expect(200);
      expect(after.body).not.toHaveProperty('purchase_price');
    });

    it.each(['SALES', 'ADMIN'] as const)(
      'POST costs and reverse return the amount only with the permission (%s)',
      async (role) => {
        const { received } = await suite.createAndReceive({
          vin: vin(`CST${role}`),
          sellerType: 'VENDOR',
        });
        const url = `${STOCK}/${received.vehicle_id as string}/costs`;
        const created = await call('post', url, bearers[role], {
          category: 'TRANSPORT',
          amount: 250,
          notes: 'Synthetic transport',
        }).expect(201);
        const reversed = await call(
          'post',
          `${url}/${created.body.id as string}/reverse`,
          bearers[role],
        ).expect(201);
        for (const res of [created, reversed]) {
          if (role === 'ADMIN') {
            expect(res.body).toHaveProperty('amount');
          } else {
            expect(res.body).not.toHaveProperty('amount');
            expect(JSON.stringify(res.body)).not.toMatch(COST_TEXT);
          }
        }
      },
    );

    it('omits the margin snapshot of a sold vehicle on vehicle and customer detail', async () => {
      const { received } = await suite.createAndReceive({
        vin: vin('SOLDEK'),
        sellerType: 'CUSTOMER',
        price: 9000,
      });
      const soldId = received.vehicle_id as string;
      const sale = await call('post', '/api/vehicle-sales', bearers.ADMIN, {
        vehicle_id: soldId,
        customer_id: suite.buyerId,
        sale_price: 12000,
      }).expect(201);
      await call(
        'post',
        `/api/vehicle-sales/${sale.body.id as string}/finalize`,
        bearers.ADMIN,
      ).expect(201);
      const invoice = await suite.prisma.invoice.findFirstOrThrow({
        where: { tenant_id: suite.tenantId, vehicle_id: soldId },
      });
      expect(invoice.snapshot).toMatchObject({
        margin: { cost_basis: '9000.00' },
      });

      for (const url of [
        `/api/vehicles/${soldId}`,
        `/api/customers/${suite.buyerId}`,
      ]) {
        for (const role of ['SALES', 'ADMIN'] as const) {
          const res = await call('get', url, bearers[role]).expect(200);
          expect(res.body.invoices).toHaveLength(1);
          expect(res.body.invoices[0]).not.toHaveProperty('snapshot');
          if (role === 'SALES') {
            expect(JSON.stringify(res.body)).not.toMatch(
              /cost_basis|margin_tax|purchase_price/,
            );
          }
        }
      }
      const admin = await call(
        'get',
        `/api/vehicles/${soldId}`,
        bearers.ADMIN,
      ).expect(200);
      expect(Number(admin.body.sales[0].cost_basis_snapshot)).toBe(9000);
    });

    it('does not serve a purchase or vehicle of another tenant', async () => {
      const foreign = `Bearer ${suite.otherAuthToken}`;
      await call('get', `/api/vehicles/${vehicleId}`, foreign).expect(404);
      const list = await call('get', '/api/vehicle-purchases', foreign).expect(
        200,
      );
      expect(list.body.data).toEqual([]);
    });
  });

  describe('role SALES', () => {
    it.each(salesRoutes)('keeps access to $name', async (route) => {
      await call(
        route.method,
        route.url(),
        bearers.SALES,
        await route.body?.(),
      ).expect(route.success);
    });
  });

  describe('role ADMIN', () => {
    it.each(routes)('keeps access to $name', async (route) => {
      await call(
        route.method,
        route.url(),
        bearers.ADMIN,
        await route.body?.(),
      ).expect(route.success);
    });
  });

  describe.each(['SALES', 'ADMIN'] as const)('role %s moves', (role) => {
    it('keeps access to move site', async () => {
      await call(
        moveRoute.method,
        moveRoute.url(),
        bearers[role],
        await moveRoute.body?.(),
      ).expect(moveRoute.success);
    });
  });

  it('maps the 403 code to German and English texts', () => {
    for (const file of ['de/errors.json', 'en/errors.json']) {
      const texts = readJson(file) as Record<string, Record<string, string>>;
      const text = Object.values(texts)
        .map((section) => section?.HTTP_403)
        .find((value) => typeof value === 'string');
      expect(text).toEqual(expect.stringMatching(/\S/));
    }
  });
});
