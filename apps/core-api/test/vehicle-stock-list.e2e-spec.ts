import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createTestAuthToken,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { randomBytes } from 'node:crypto';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { mintListScopeContext } from './helpers/list-scope-context.js';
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

  describe('price sort and list filters (AUT-3603)', () => {
    const DAY_MS = 86_400_000;
    const make = `Preisfilter${randomBytes(3).toString('hex')}`;
    const ids: Record<'cheap' | 'dear' | 'old' | 'unpriced', string> = {
      cheap: '',
      dear: '',
      old: '',
      unpriced: '',
    };

    beforeAll(async () => {
      const cars = [
        { key: 'cheap', price: 9900, days: 5 },
        { key: 'dear', price: 31000, days: 40 },
        { key: 'old', price: 15000, days: 200 },
        { key: 'unpriced', price: null, days: 120 },
      ] as const;
      for (const car of cars) {
        const created = await createAndReceive({
          vin: vin(`PF-${car.key}`),
          sellerType: 'VENDOR',
        });
        ids[car.key] = created.received.vehicle_id;
        const vehicle = await prisma.vehicle.update({
          where: { id: ids[car.key] },
          data: {
            make,
            stock_received_at: new Date(Date.now() - car.days * DAY_MS),
          },
        });
        if (car.price === null) continue;
        await prisma.vehicleListing.create({
          data: {
            tenant_id: tenantId,
            site_id: vehicle.site_id as string,
            vehicle_id: vehicle.id,
            stock_purchase_id: created.purchase.id,
            listing_ref: `L${randomBytes(16).toString('hex')}`,
            content_sha256: randomBytes(32).toString('hex'),
            price_gross_eur: car.price,
          },
        });
      }
    });

    async function listIds(query: Record<string, string>, token = authToken) {
      const res = await request(app.getHttpServer())
        .get('/api/vehicle-stock')
        .query({ limit: '100', ...query })
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return (res.body.data as { id: string }[]).map((row) => row.id);
    }

    it('sorts by the asking price with unpriced cars last in both directions', async () => {
      const query = { make, sortField: 'listing_price' };
      expect(await listIds({ ...query, sortDirection: 'asc' })).toEqual([
        ids.cheap,
        ids.old,
        ids.dear,
        ids.unpriced,
      ]);
      expect(await listIds({ ...query, sortDirection: 'desc' })).toEqual([
        ids.dear,
        ids.old,
        ids.cheap,
        ids.unpriced,
      ]);
      // Pages cut the same order.
      expect(
        await listIds({
          ...query,
          sortDirection: 'asc',
          limit: '2',
          page: '2',
        }),
      ).toEqual([ids.dear, ids.unpriced]);
    });

    it('filters by price, make and standing days, alone and combined', async () => {
      const sorted = { sortField: 'listing_price', sortDirection: 'asc' };
      expect(
        await listIds({
          ...sorted,
          make: make.toUpperCase(),
          price_max: '15000',
        }),
      ).toEqual([ids.cheap, ids.old]);
      expect(
        await listIds({ ...sorted, make, standing_days_over: '90' }),
      ).toEqual([ids.old, ids.unpriced]);
      expect(
        await listIds({
          make,
          price_max: '15000',
          standing_days_over: '90',
          stock_status: 'IN_STOCK',
        }),
      ).toEqual([ids.old]);
      // "Over 40" starts at day 41, like the Standtage column counts.
      expect(await listIds({ make, standing_days_over: '40' })).not.toContain(
        ids.dear,
      );
      expect(await listIds({ make, standing_days_over: '39' })).toContain(
        ids.dear,
      );
      expect(await listIds({ make, price_max: '100' })).toEqual([]);
    });

    it('applies the filters to the cursor list and its count', async () => {
      const { scopeContext } = await mintListScopeContext(app, authToken);
      const query = {
        stock_status: 'IN_STOCK',
        make,
        price_max: '15000',
      };
      const get = (path: string, extra: Record<string, string>) =>
        request(app.getHttpServer())
          .get(path)
          .query({ ...query, ...extra })
          .set('Authorization', `Bearer ${authToken}`)
          .set(SCOPE_CONTEXT_HEADER, scopeContext)
          .expect(200);

      const first = await get('/api/vehicle-stock', {
        pagination: 'cursor',
        limit: '1',
      });
      const second = await get('/api/vehicle-stock', {
        pagination: 'cursor',
        limit: '1',
        cursor: first.body.meta.nextCursor,
      });
      expect(
        [...first.body.data, ...second.body.data]
          .map((row: { id: string }) => row.id)
          .sort(),
      ).toEqual([ids.cheap, ids.old].sort());
      const count = await get('/api/vehicle-stock/capped-count', {});
      expect(count.body.count).toBe(2);
    });

    it('finds an accented make without accents and takes % and _ literally', async () => {
      const created = await createAndReceive({
        vin: vin('PF-ACCENT'),
        sellerType: 'VENDOR',
      });
      const accentedId = created.received.vehicle_id;
      await prisma.vehicle.update({
        where: { id: accentedId },
        data: { make: 'Škoda' },
      });
      const draft = await request(app.getHttpServer())
        .post('/api/vehicle-purchases')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          seller_type: 'VENDOR',
          vendor_id: created.purchase.vendor_id,
          vin: vin('PF-DRAFT'),
          make: 'Škoda',
          model: 'Fabia',
          year: 2019,
          purchase_price: 5000,
        })
        .expect(201);

      expect(await listIds({ make: 'skoda' })).toEqual([accentedId]);
      expect(
        await listIds({ make: 'skoda', stock_status: 'PURCHASE_DRAFT' }),
      ).toEqual([draft.body.id]);
      for (const wildcard of ['%', '_']) {
        expect(await listIds({ make: wildcard })).toEqual([]);
      }

      const { scopeContext } = await mintListScopeContext(app, authToken);
      const get = (path: string, query: Record<string, string>) =>
        request(app.getHttpServer())
          .get(path)
          .query({ stock_status: 'IN_STOCK', ...query })
          .set('Authorization', `Bearer ${authToken}`)
          .set(SCOPE_CONTEXT_HEADER, scopeContext)
          .expect(200);
      const cursor = await get('/api/vehicle-stock', {
        make: 'skoda',
        pagination: 'cursor',
      });
      expect(cursor.body.data.map((row: { id: string }) => row.id)).toEqual([
        accentedId,
      ]);
      const count = await get('/api/vehicle-stock/capped-count', {
        make: 'skoda',
      });
      expect(count.body.count).toBe(1);
    });

    it("never returns another tenant's cars", async () => {
      expect(
        await listIds(
          { make, price_max: '50000', sortField: 'listing_price' },
          otherAuthToken,
        ),
      ).toEqual([]);
    });

    it('rejects a price or day bound that is not a number with 400', async () => {
      for (const query of [
        { price_max: 'abc' },
        { standing_days_over: '-1' },
      ]) {
        const res = await request(app.getHttpServer())
          .get('/api/vehicle-stock')
          .query(query)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(400);
        expect(res.body.code).toBe('VEHICLE_STOCK_FILTER_INVALID');
      }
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
      further_phones: [],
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
