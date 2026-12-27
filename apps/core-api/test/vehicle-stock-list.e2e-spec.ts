import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createTestAuthToken,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';

describe('Vehicle stock trading (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let authToken: string;
  let otherAuthToken: string;
  let createAndReceive: VehicleStockSuite['createAndReceive'];

  beforeAll(async () => {
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
      authToken,
      otherAuthToken,
      createAndReceive,
    } = await createVehicleStockSuite());
  });

  afterAll(async () => {
    await disposeVehicleStockSuite({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
    });
  });

  it('sorts stock vehicles by year when sortField=year', async () => {
    const older = await createAndReceive({
      vin: vin('YRASC1'),
      sellerType: 'VENDOR',
    });
    const newer = await createAndReceive({
      vin: vin('YRASC2'),
      sellerType: 'VENDOR',
    });

    await prisma.vehicle.update({
      where: { id: older.received.vehicle_id },
      data: { year: 2010 },
    });
    await prisma.vehicle.update({
      where: { id: newer.received.vehicle_id },
      data: { year: 2020 },
    });

    const listRes = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({ sortField: 'year', sortDirection: 'asc', limit: '100' })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const years = listRes.body.data
      .filter((item: { id: string }) =>
        [older.received.vehicle_id, newer.received.vehicle_id].includes(
          item.id,
        ),
      )
      .map((item: { year: number }) => item.year);

    expect(years).toEqual([2010, 2020]);
  });

  describe('open recalls on stock vehicles', () => {
    let flaggedId: string;
    let cleanId: string;
    let warningOnlyId: string;

    beforeAll(async () => {
      const flagged = await createAndReceive({
        vin: vin('NTC001'),
        sellerType: 'VENDOR',
      });
      const clean = await createAndReceive({
        vin: vin('NTC002'),
        sellerType: 'VENDOR',
      });
      const warningOnly = await createAndReceive({
        vin: vin('NTC003'),
        sellerType: 'VENDOR',
      });
      flaggedId = flagged.received.vehicle_id;
      cleanId = clean.received.vehicle_id;
      warningOnlyId = warningOnly.received.vehicle_id;
      await prisma.vehicleNotice.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: flaggedId,
          type: 'RECALL',
          title: 'Recall belt tensioner',
          external_ref: 'LIST-RC-1',
        },
      });
      await prisma.vehicleNotice.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: warningOnlyId,
          type: 'WARNING',
          title: 'Hand-written warning',
        },
      });
    });

    async function tokenFor(role: 'SALES' | 'ADMIN') {
      if (role === 'ADMIN') return authToken;
      const firebaseUid = `sales-notice-${tenantId}`;
      const user = await basePrisma.user.upsert({
        where: { firebaseUid },
        update: {},
        create: { firebaseUid, email: `${firebaseUid}@example.com` },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: user.id,
        role,
      });
      const site = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'MAIN' },
        select: { id: true },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: site.id,
          is_active: true,
        },
      });
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: site.id },
      });
      return createTestAuthToken(app.get(AuthService), {
        tenantId,
        firebaseUid,
        email: user.email,
        role,
      });
    }

    it.each(['ADMIN', 'SALES'] as const)(
      '%s: the list counts open recalls only and the notices are readable (200)',
      async (role) => {
        const token = await tokenFor(role);
        const listRes = await request(app.getHttpServer())
          .get('/api/vehicle-stock')
          .query({ limit: '100' })
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        const count = (id: string) =>
          listRes.body.data.find((item: { id: string }) => item.id === id)
            .open_notice_count;
        expect(count(flaggedId)).toBe(1);
        expect(count(cleanId)).toBe(0);
        expect(count(warningOnlyId)).toBe(0);

        const noticesRes = await request(app.getHttpServer())
          .get(`/api/vehicles/${flaggedId}/notices`)
          .query({ status: 'OPEN' })
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(noticesRes.body.open_count).toBe(1);
        expect(noticesRes.body.data[0].external_ref).toBe('LIST-RC-1');
      },
    );

    it('another tenant neither counts nor reads the notice', async () => {
      await request(app.getHttpServer())
        .get(`/api/vehicles/${flaggedId}/notices`)
        .set('Authorization', `Bearer ${otherAuthToken}`)
        .expect(404);
      const listRes = await request(app.getHttpServer())
        .get('/api/vehicle-stock')
        .query({ limit: '100' })
        .set('Authorization', `Bearer ${otherAuthToken}`)
        .expect(200);
      expect(
        listRes.body.data.some((item: { id: string }) => item.id === flaggedId),
      ).toBe(false);
    });
  });

  it('rejects an invalid stock_status filter with 400', async () => {
    await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({ stock_status: 'NOT_A_STATUS' })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);
  });

  it('exposes paginated reports only to the active tenant and site', async () => {
    const created = await createAndReceive({
      vin: vin('AGE-REPORT'),
      sellerType: 'VENDOR',
      price: 14500,
    });
    const vehicleId = created.received.vehicle_id;
    const ageResponse = await request(app.getHttpServer())
      .get('/api/vehicle-stock/reports/stock-age?page=1&limit=100')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(ageResponse.body.meta).toMatchObject({ page: 1, limit: 100 });
    expect(ageResponse.body.data).toContainEqual(
      expect.objectContaining({
        id: vehicleId,
        days_in_stock: expect.any(Number),
        asking_price: null,
        asking_price_source: null,
        calculated_profit: null,
      }),
    );
    expect(ageResponse.body.summary).toEqual({
      over_90_count: expect.any(Number),
      over_90_cost_basis: expect.any(String),
      page_calculated_profit_total: expect.any(String),
      bucket_counts: {
        '0_30': expect.any(Number),
        '31_60': expect.any(Number),
        '61_90': expect.any(Number),
        '91_180': expect.any(Number),
        over_180: expect.any(Number),
        missing_date: expect.any(Number),
      },
      totals: {
        count: expect.any(Number),
        cost_basis: expect.any(String),
        missing_cost_count: expect.any(Number),
        average_days_in_stock: expect.any(Number),
        over_90_count: expect.any(Number),
        over_90_cost_basis: expect.any(String),
        over_90_share_percent: expect.any(Number),
      },
    });
    expect(ageResponse.body.summary.totals.count).toBeGreaterThanOrEqual(1);

    const otherTenantResponse = await request(app.getHttpServer())
      .get('/api/vehicle-stock/reports/stock-age')
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(200);
    expect(otherTenantResponse.body.data).not.toContainEqual(
      expect.objectContaining({ id: vehicleId }),
    );

    const marginResponse = await request(app.getHttpServer())
      .get(
        '/api/vehicle-stock/reports/margin?from=2026-01-01&to=2026-12-31&page=1&limit=10',
      )
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(marginResponse.body).toMatchObject({
      data: expect.any(Array),
      meta: { page: 1, limit: 10 },
      totals: {
        count: expect.any(Number),
        by_inventory_role: expect.any(Object),
      },
    });
  });

  it('tells a missing cost basis from 0 and lists the missing ones (AUT-3620)', async () => {
    const missing = await createAndReceive({
      vin: vin('NOCOST'),
      sellerType: 'VENDOR',
    });
    const free = await createAndReceive({
      vin: vin('FREE00'),
      sellerType: 'VENDOR',
    });
    const missingId = missing.received.vehicle_id;
    const freeId = free.received.vehicle_id;
    await prisma.vehicle.update({
      where: { id: missingId },
      data: { stock_cost_basis: null },
    });
    await prisma.vehicle.update({
      where: { id: freeId },
      data: { stock_cost_basis: 0 },
    });
    const report = async (query: string, token = authToken) =>
      (
        await request(app.getHttpServer())
          .get(`/api/vehicle-stock/reports/stock-age?limit=100${query}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body;

    const all = await report('&sort=cost_basis:asc');
    const rows: { id: string; cost_basis: string | null }[] = all.data;
    const costOf = (id: string) =>
      rows.find((row) => row.id === id)?.cost_basis;
    expect(costOf(missingId)).toBeNull();
    expect(costOf(freeId)).toBe('0.00');
    expect(rows.at(-1)?.cost_basis).toBeNull();
    expect(all.summary.totals.missing_cost_count).toBeGreaterThanOrEqual(1);

    const only = await report('&missing_cost=true');
    const ids = only.data.map((row: { id: string }) => row.id);
    expect(ids).toContain(missingId);
    expect(ids).not.toContain(freeId);
    expect(only.summary.totals.missing_cost_count).toBe(only.meta.total);

    const other = await report('&missing_cost=true', otherAuthToken);
    expect(other.data).not.toContainEqual(
      expect.objectContaining({ id: missingId }),
    );
  });

  describe('open actions urgency order', () => {
    const day = 24 * 60 * 60 * 1000;
    // external_ref is globally unique, so every run (and retry) needs its own prefix.
    const refPrefix = `URG${Date.now().toString(36)}`;
    const dueIn = (days: number) => new Date(Date.now() + days * day);

    it('lists recalls and overdue actions first and pages consistently', async () => {
      const a = await createAndReceive({
        vin: vin('URG001'),
        sellerType: 'VENDOR',
      });
      const b = await createAndReceive({
        vin: vin('URG002'),
        sellerType: 'VENDOR',
      });
      await prisma.vehicle.update({
        where: { id: a.received.vehicle_id },
        data: { plate: 'URG-A' },
      });
      await prisma.vehicle.update({
        where: { id: b.received.vehicle_id },
        data: { plate: 'URG-B' },
      });
      const rows = [
        ['CAMPAIGN', 'URG-1-campaign-overdue', a, -10],
        ['RECALL', 'URG-2-recall-no-date', a, null],
        ['RECALL', 'URG-3-recall-overdue-b', b, -5],
        ['RECALL', 'URG-4-recall-overdue-a', a, -5],
        ['RECALL', 'URG-5-recall-future', a, 30],
      ] as const;
      for (const [type, title, vehicle, days] of rows) {
        await prisma.vehicleNotice.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: vehicle.received.vehicle_id,
            type,
            title,
            external_ref: `${refPrefix}-${title}`,
            due_date: days === null ? null : dueIn(days),
          },
        });
      }
      const fetchPage = async (page: number) => {
        const res = await request(app.getHttpServer())
          .get('/api/vehicle-notices/open')
          .query({
            external_ref: refPrefix,
            page: String(page),
            limit: '2',
          })
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);
        return (res.body.data as { title: string }[]).map((n) => n.title);
      };

      const pages = [
        await fetchPage(1),
        await fetchPage(2),
        await fetchPage(3),
      ];

      expect(pages.flat()).toEqual([
        'URG-4-recall-overdue-a',
        'URG-3-recall-overdue-b',
        'URG-5-recall-future',
        'URG-2-recall-no-date',
        'URG-1-campaign-overdue',
      ]);
    });
  });

  it('adds the customer contact to open actions, only for the own tenant (AUT-3661)', async () => {
    const ref = `CONTACT${Date.now().toString(36)}`;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Erika',
        last_name: 'Muster',
        phone: '+43 660 1234567',
        email: 'erika@example.test',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'Skoda',
        model: 'Octavia',
        year: 2020,
        vin: vin('CON001'),
      },
    });
    for (const type of ['RECALL', 'CAMPAIGN'] as const) {
      await prisma.vehicleNotice.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: vehicle.id,
          type,
          title: `${ref}-${type}`,
          external_ref: `${ref}-${type}`,
        },
      });
    }
    const list = (token: string) =>
      request(app.getHttpServer())
        .get('/api/vehicle-notices/open')
        .query({ external_ref: ref })
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

    const own = await list(authToken);
    const contact = {
      id: customer.id,
      name: 'Erika Muster',
      phone: '+43 660 1234567',
      email: 'erika@example.test',
    };
    // Without any consent entry: the recall may be called, the campaign may not.
    expect(
      own.body.data.map((row: { customer: unknown }) => row.customer),
    ).toEqual([
      { ...contact, phone_consent_allowed: true },
      { ...contact, phone_consent_allowed: false },
    ]);

    expect((await list(otherAuthToken)).body.data).toEqual([]);
  });
});
