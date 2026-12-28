import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { grantDemoSignIn } from './helpers/demo-sign-in-grant.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { computePickerlDue } from '../src/vehicle/pickerl/compute-pickerl-due.js';
import {
  dueSoonWithinWindow,
  pickerlDueFixturesForToday,
  pickerlWindowEndDate,
} from '../src/vehicle/pickerl/pickerl-due-window-fixtures.js';
import { toViennaDayString } from '../src/vehicle/pickerl/pickerl-date.util.js';
import { VehiclePickerlQueryBuilder } from '../src/vehicle/vehicle-pickerl-query.builder.js';
import { teardownTestApp } from './test-lifecycle.js';

const FIXTURE_FIRST_REGISTRATION = new Date('2019-06-01T00:00:00.000Z');

/** First day of the month 3 years and 1 month before `today` (no inspection record). */
function firstPickerlRegistration(today: Date): Date {
  return new Date(
    Date.UTC(today.getUTCFullYear() - 3, today.getUTCMonth() - 1, 1),
  );
}

function expectedPickerlWindowPlates(window: 30 | 60 | 90): string[] {
  const today = new Date();
  const fixtures = pickerlDueFixturesForToday(today);
  const plates = ['W-OVERDUE'];
  if (dueSoonWithinWindow(fixtures.due30, today, window)) {
    plates.push('W-DUE30');
  }
  if (dueSoonWithinWindow(fixtures.due60, today, window)) {
    plates.push('W-DUE60');
  }
  if (dueSoonWithinWindow(fixtures.due90, today, window)) {
    plates.push('W-DUE90');
  }
  const firstPickerl = computePickerlDue(
    { first_registration_date: firstPickerlRegistration(today) },
    [],
    today,
  );
  if (
    firstPickerl.due_month &&
    VehiclePickerlQueryBuilder.isWithinWindow(
      firstPickerl,
      { window },
      pickerlWindowEndDate(today, window),
    )
  ) {
    plates.push('W-NEU1');
  }
  return plates.sort();
}

describe('Pickerl Due (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let adminFirebaseUid: string;
  let adminToken: string;
  // A phone consent given in the dialog is stored with its encrypted number (AUT-4700).
  const previousKey = process.env.SECRET_ENCRYPTION_KEY;
  let otherTenantToken: string;
  let techToken: string;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    app = await createE2eApp();

    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'aut-380-fix');
    tenantId = testTenant.tenantId;
    adminFirebaseUid = testTenant.firebaseUid;

    const authService = app.get(AuthService);
    adminToken = createTestAuthToken(authService, testTenant);

    await runWithTenantContext(tenantId, async () => {
      const techFirebaseUid = `e2e-tech-pickerl-due-${Date.now()}`;
      const techUser = await basePrisma.user.create({
        data: {
          firebaseUid: techFirebaseUid,
          email: `e2e-tech-pickerl-due-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: techUser.id,
        role: 'TECH',
      });
      techToken = authService.createTestToken({
        sub: techFirebaseUid,
        email: techUser.email,
        tenantId,
        role: 'TECH',
      });
    });

    // Seed AUT-380 fixtures
    await runWithTenantContext(tenantId, async () => {
      const customer = await basePrisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'PRIVATE',
          first_name: 'John',
          last_name: 'Doe',
          phone: '+4312345678',
          email: '=injection@test.com',
        },
      });

      const today = new Date();
      const todayYear = today.getUTCFullYear();
      const pickerlWindows = pickerlDueFixturesForToday(today);

      // 1. OVERDUE
      const v1 = await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId, customer_id: customer.id,
          make: 'VW', model: 'Overdue', year: 2020, plate: 'W-OVERDUE', inventory_role: 'CUSTOMER',
          first_registration_date: FIXTURE_FIRST_REGISTRATION,
        },
      });
      await basePrisma.vehicleInspectionRecord.create({
        data: {
          tenant_id: tenantId, vehicle_id: v1.id, inspection_type: 'PICKERL_57A', inspected_on: new Date('2020-01-01'),
          plaketten_valid_until_year: todayYear - 1, plaketten_valid_until_month: 1,
        },
      });

      // 2. DUE_SOON inside the 30-day window (month-end rule)
      const future30 = pickerlWindows.due30;
      const v2 = await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId, customer_id: customer.id,
          make: 'VW', model: 'Due30', year: 2020, plate: 'W-DUE30', inventory_role: 'CUSTOMER',
          first_registration_date: FIXTURE_FIRST_REGISTRATION,
        },
      });
      await basePrisma.vehicleInspectionRecord.create({
        data: {
          tenant_id: tenantId, vehicle_id: v2.id, inspection_type: 'PICKERL_57A', inspected_on: new Date('2020-01-01'),
          plaketten_valid_until_year: future30.year,
          plaketten_valid_until_month: future30.month,
        },
      });

      // 3. due inside 60d but outside 30d
      const future60 = pickerlWindows.due60;
      const v3 = await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId, customer_id: customer.id,
          make: 'VW', model: 'Due60', year: 2020, plate: 'W-DUE60', inventory_role: 'CUSTOMER',
          first_registration_date: FIXTURE_FIRST_REGISTRATION,
        },
      });
      await basePrisma.vehicleInspectionRecord.create({
        data: {
          tenant_id: tenantId, vehicle_id: v3.id, inspection_type: 'PICKERL_57A', inspected_on: new Date('2020-01-01'),
          plaketten_valid_until_year: future60.year,
          plaketten_valid_until_month: future60.month,
        },
      });

      // 4. due inside 90d but outside 60d
      const future90 = pickerlWindows.due90;
      const v4 = await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId, customer_id: customer.id,
          make: 'VW', model: 'Due90', year: 2020, plate: 'W-DUE90', inventory_role: 'CUSTOMER',
          first_registration_date: FIXTURE_FIRST_REGISTRATION,
        },
      });
      await basePrisma.vehicleInspectionRecord.create({
        data: {
          tenant_id: tenantId, vehicle_id: v4.id, inspection_type: 'PICKERL_57A', inspected_on: new Date('2020-01-01'),
          plaketten_valid_until_year: future90.year,
          plaketten_valid_until_month: future90.month,
        },
      });

      // 5. beyond 90 (OK)
      const future120 = pickerlWindows.ok;
      const v5 = await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId, customer_id: customer.id,
          make: 'VW', model: 'OK', year: 2020, plate: 'W-OK', inventory_role: 'CUSTOMER',
          first_registration_date: FIXTURE_FIRST_REGISTRATION,
        },
      });
      await basePrisma.vehicleInspectionRecord.create({
        data: {
          tenant_id: tenantId, vehicle_id: v5.id, inspection_type: 'PICKERL_57A', inspected_on: new Date('2020-01-01'),
          plaketten_valid_until_year: future120.year,
          plaketten_valid_until_month: future120.month,
        },
      });

      // 6. UNKNOWN (no inspection)
      await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId, customer_id: customer.id,
          make: 'VW', model: 'Unknown', year: 2020, plate: 'W-UNKNOWN', inventory_role: 'CUSTOMER',
          first_registration_date: FIXTURE_FIRST_REGISTRATION,
        },
      });

      // 6b. First Pickerl: no inspection record, EZ 3 years + 1 month ago (AUT-1802)
      await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId, customer_id: customer.id,
          make: 'Hyundai', model: 'i30', year: 2023, plate: 'W-NEU1', inventory_role: 'CUSTOMER',
          first_registration_date: firstPickerlRegistration(new Date()),
        },
      });

      // 7. USED stock vehicle (should be ignored)
      await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'VW', model: 'Stock', year: 2020, plate: 'W-STOCK', inventory_role: 'USED',
          first_registration_date: FIXTURE_FIRST_REGISTRATION,
        },
      });
    });

    const otherTenant = await createTestTenant(basePrisma, 'pickerl-due-other');
    otherTenantId = otherTenant.tenantId;
    otherTenantToken = createTestAuthToken(authService, otherTenant);
    const today = new Date();
    const todayYear = today.getUTCFullYear();
    await runWithTenantContext(otherTenantId, async () => {
      const v8 = await basePrisma.vehicle.create({
        data: {
          tenant_id: otherTenantId,
          make: 'VW',
          model: 'Other',
          year: 2020,
          plate: 'W-OTHER',
          inventory_role: 'CUSTOMER',
          first_registration_date: FIXTURE_FIRST_REGISTRATION,
        },
      });
      await basePrisma.vehicleInspectionRecord.create({
        data: {
          tenant_id: otherTenantId,
          vehicle_id: v8.id,
          inspection_type: 'PICKERL_57A',
          inspected_on: new Date('2020-01-01'),
          plaketten_valid_until_year: todayYear - 1,
          plaketten_valid_until_month: 1,
        },
      });
    });
  });

  afterAll(async () => {
    if (previousKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
    else process.env.SECRET_ENCRYPTION_KEY = previousKey;
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await cleanupTestTenantGraph(basePrisma, otherTenantId);
    await teardownTestApp(app);
  });

  it('GET /vehicles/pickerl-due returns paginated list with pageCount', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/vehicles/pickerl-due')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(res.body.meta.pageCount).toBeDefined();
    expect(res.body.meta.totalPages).toBeUndefined();

    const plates = res.body.data.map((v: { plate: string }) => v.plate);
    expect(plates).toContain('W-OVERDUE');
    expect(plates).toContain('W-DUE30');
    expect(plates).toContain('W-DUE60');
    expect(plates).toContain('W-DUE90');
    expect(plates).toContain('W-OK');
    expect(plates).toContain('W-UNKNOWN');
    expect(plates).not.toContain('W-STOCK');
    expect(plates).not.toContain('W-OTHER');
  });

  it('GET /vehicles/pickerl-due filters by window 30 with exact plate set', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/vehicles/pickerl-due?window=30')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const plates = res.body.data.map((v: { plate: string }) => v.plate);
    expect([...plates].sort()).toEqual(expectedPickerlWindowPlates(30));
  });

  it('GET /vehicles/pickerl-due filters by window 60 with exact plate set', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/vehicles/pickerl-due?window=60')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const plates = res.body.data.map((v: { plate: string }) => v.plate);
    expect([...plates].sort()).toEqual(expectedPickerlWindowPlates(60));
  });

  it('GET /vehicles/pickerl-due filters by window 90 with exact plate set', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/vehicles/pickerl-due?window=90')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const plates = res.body.data.map((v: { plate: string }) => v.plate);
    expect([...plates].sort()).toEqual(expectedPickerlWindowPlates(90));
  });

  it.each([30, 60, 90] as const)(
    'GET /vehicles/pickerl-due window %i pageSize=1 total counts the first-Pickerl vehicle (dashboard card)',
    async (window) => {
      const res = await request(app.getHttpServer())
        .get(`/api/vehicles/pickerl-due?window=${window}&page=1&pageSize=1`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body.meta.total).toBe(expectedPickerlWindowPlates(window).length);
    },
  );

  async function listPickerlPlates(queryString: string): Promise<string[]> {
    const res = await request(app.getHttpServer())
      .get(`/api/vehicles/pickerl-due?${queryString}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    return res.body.data.map((v: { plate: string }) => v.plate);
  }

  it('GET /vehicles/pickerl-due?exclude_unknown=true leaves out vehicles without Pickerl data', async () => {
    const plates = await listPickerlPlates('exclude_unknown=true&pageSize=50');
    expect(plates).toContain('W-OVERDUE');
    expect(plates).not.toContain('W-UNKNOWN');
  });

  it('GET /vehicles/pickerl-due?status=UNKNOWN returns only unknown vehicles', async () => {
    const plates = await listPickerlPlates('status=UNKNOWN');
    expect(plates).toEqual(['W-UNKNOWN']);
  });

  it('GET /vehicles/pickerl-due returns 401 without a token', async () => {
    await request(app.getHttpServer())
      .get('/api/vehicles/pickerl-due')
      .expect(401);
  });

  it('GET /vehicles/:id/pickerl-open-order answers 204 without an open order', async () => {
    const vehicle = await runWithTenantContext(tenantId, () =>
      basePrisma.vehicle.findFirstOrThrow({ where: { plate: 'W-OVERDUE' } }),
    );
    const res = await request(app.getHttpServer())
      .get(`/api/vehicles/${vehicle.id}/pickerl-open-order`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(204);
    expect(res.text).toBe('');
  });

  it('GET /vehicles/:id/pickerl-open-order answers 200 with the open §57a order', async () => {
    const order = await runWithTenantContext(tenantId, async () => {
      const le = await basePrisma.legalEntity.create({
        data: { tenant_id: tenantId, name: 'Open Order GmbH', country_iso: 'AT', is_active: true },
      });
      const site = await basePrisma.site.create({
        data: { tenant_id: tenantId, legal_entity_id: le.id, code: 'OO57', name: 'Open Order Site', is_active: true },
      });
      const admin = await basePrisma.user.findUniqueOrThrow({
        where: { firebaseUid: adminFirebaseUid },
      });
      await basePrisma.siteMembership.create({
        data: { tenant_id: tenantId, user_id: admin.id, site_id: site.id, is_active: true },
      });
      const vehicle = await basePrisma.vehicle.findFirstOrThrow({
        where: { plate: 'W-DUE30' },
      });
      const template =
        (await basePrisma.inspectionTemplate.findFirst({
          where: { tenant_id: tenantId, code: 'PICKERL_57A_PREP', version: 1 },
        })) ??
        (await basePrisma.inspectionTemplate.create({
          data: { tenant_id: tenantId, code: 'PICKERL_57A_PREP', title: '§57a preparation', version: 1, is_active: true },
        }));
      const created = await basePrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: site.id,
          vehicle_id: vehicle.id,
          order_number: 'WO-AUT2494-OPEN',
          status: 'INTAKE',
        },
      });
      await basePrisma.workshopInspection.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: created.id,
          inspection_template_id: template.id,
          title: '§57a preparation',
        },
      });
      return { id: created.id, vehicleId: vehicle.id, siteId: site.id, legalEntityId: le.id };
    });

    try {
      const res = await request(app.getHttpServer())
        .get(`/api/vehicles/${order.vehicleId}/pickerl-open-order`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('x-site-id', order.siteId)
        .expect(200);
      expect(res.body).toMatchObject({ id: order.id, order_number: 'WO-AUT2494-OPEN' });
    } finally {
      // The site membership would narrow the sites of the tests that follow.
      await runWithTenantContext(tenantId, async () => {
        await basePrisma.workshopOrder.delete({ where: { id: order.id } });
        await basePrisma.siteMembership.deleteMany({ where: { site_id: order.siteId } });
        await basePrisma.site.delete({ where: { id: order.siteId } });
        await basePrisma.legalEntity.delete({ where: { id: order.legalEntityId } });
      });
    }
  });

  const someVehicleId = '00000000-0000-4000-8000-000000000001';
  it.each([
    ['post', '/api/vehicles/nova/calculate'],
    ['get', '/api/vehicles/pickerl-due'],
    ['get', '/api/vehicles/pickerl-due/export'],
    ['get', `/api/vehicles/${someVehicleId}/pickerl-open-order`],
    ['get', '/api/vehicles'],
    ['post', '/api/vehicles'],
    ['post', `/api/vehicles/${someVehicleId}/resolve-identity`],
    ['get', `/api/vehicles/${someVehicleId}/valuations`],
    ['post', `/api/vehicles/${someVehicleId}/valuations`],
    ['get', `/api/vehicles/${someVehicleId}`],
    ['patch', `/api/vehicles/${someVehicleId}`],
  ] as const)('%s %s returns 403 for TECH role', async (method, path) => {
    await request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${techToken}`)
      .expect(403);
  });

  it('GET /vehicles/pickerl-due/export returns CSV without formulas', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/vehicles/pickerl-due/export')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('plate,vehicle,customer');
    expect(res.text).toContain('W-OVERDUE');
    expect(res.text).toContain('2020-01-01'); // last_inspected_on
    expect(res.text).toContain('+4312345678'); // phone
    expect(res.text).toContain(`'=injection@test.com`); // Neutralized CSV injection
  });

  describe('search over all pages (AUT-1804)', () => {
    const searchPrefix = 'W-PS';

    beforeAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        const searchCustomer = await basePrisma.customer.create({
          data: {
            tenant_id: tenantId,
            type: 'PRIVATE',
            first_name: 'Max',
            last_name: 'Suchtreffer',
            phone: '+43 660 7770001',
            phone_digits: '06607770001',
            email: 'max.suchtreffer@test.local',
          },
        });
        for (let i = 0; i < 30; i += 1) {
          const plate = `${searchPrefix}${String(i).padStart(2, '0')}`;
          await basePrisma.vehicle.create({
            data: {
              tenant_id: tenantId,
              customer_id: i === 29 ? searchCustomer.id : undefined,
              make: 'VW',
              model: i === 29 ? 'Zorro' : 'Search',
              year: 2020,
              plate,
              plate_normalized: plate.replace(/-/g, ''),
              inventory_role: 'CUSTOMER',
              first_registration_date: FIXTURE_FIRST_REGISTRATION,
            },
          });
        }
      });
    });

    afterAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        await basePrisma.vehicle.deleteMany({
          where: { tenant_id: tenantId, plate: { startsWith: searchPrefix } },
        });
        await basePrisma.customer.deleteMany({
          where: { tenant_id: tenantId, last_name: 'Suchtreffer' },
        });
      });
    });

    const search = (term: string, extra = '') =>
      request(app.getHttpServer())
        .get(
          `/api/vehicles/pickerl-due?search=${encodeURIComponent(term)}${extra}`,
        )
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

    it('finds a plate that lies beyond page 1 and reports a single page', async () => {
      const unfiltered = await search('');
      expect(unfiltered.body.meta.pageCount).toBeGreaterThan(1);

      const res = await search('W-PS29');
      expect(res.body.data.map((v: { plate: string }) => v.plate)).toEqual([
        'W-PS29',
      ]);
      expect(res.body.meta).toMatchObject({ total: 1, page: 1, pageCount: 1 });
    });

    it('normalises the plate ("w ps 07") and matches customer words in any order', async () => {
      const plate = await search('w ps 07');
      expect(plate.body.data.map((v: { plate: string }) => v.plate)).toEqual([
        'W-PS07',
      ]);
      const name = await search('Suchtreffer Max');
      expect(name.body.data.map((v: { plate: string }) => v.plate)).toEqual([
        'W-PS29',
      ]);
    });

    it('matches phone digits and email', async () => {
      const phone = await search('0660 777 0001');
      expect(phone.body.meta.total).toBe(1);
      const email = await search('max.suchtreffer@');
      expect(email.body.meta.total).toBe(1);
    });

    it('matches make and model words ("vw zorro")', async () => {
      const res = await search('vw zorro');
      expect(res.body.data.map((v: { plate: string }) => v.plate)).toEqual([
        'W-PS29',
      ]);
    });

    it('combines with status and window filters and returns no rows for a miss', async () => {
      const unknown = await search('W-PS29', '&status=UNKNOWN');
      expect(unknown.body.meta.total).toBe(1);
      const overdue = await search('W-PS29', '&status=OVERDUE');
      expect(overdue.body.meta.total).toBe(0);
      const window30 = await search('W-PS29', '&window=30');
      expect(window30.body.meta.total).toBe(0);
      const notContacted = await search('W-PS29', '&contacted=no');
      expect(notContacted.body.meta.total).toBe(1);
      const contacted = await search('W-PS29', '&contacted=yes');
      expect(contacted.body.meta.total).toBe(0);
      const olderThan = await search(
        'W-PS29',
        '&contacted=older_than&contactedDays=14',
      );
      expect(olderThan.body.meta.total).toBe(0);
      const miss = await search('NOPE-NOT-HERE');
      expect(miss.body.data).toEqual([]);
    });

    it('applies the search to the CSV export', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due/export?search=W-PS29')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.text).toContain('W-PS29');
      expect(res.text).not.toContain('W-PS28');
      expect(res.text).not.toContain('W-OVERDUE');
    });

    it('applies search together with the contacted filter in the CSV export', async () => {
      const none = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due/export?search=W-PS29&contacted=yes')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(none.text).not.toContain('W-PS29');
      const one = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due/export?search=W-PS29&contacted=no')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(one.text).toContain('W-PS29');
    });

    it('does not leak other tenants through search', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?search=W-OTHER')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body.data).toEqual([]);
    });
  });

  it('POST /vehicles/:id/pickerl-contacts returns 403 for TECH role', async () => {
    await request(app.getHttpServer())
      .post(`/api/vehicles/${someVehicleId}/pickerl-contacts`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ channel: 'PHONE', no_consent_reason: 'CUSTOMER_CALLED' })
      .expect(403);
  });

  describe('Pickerl contact log & phone consent gate (AUT-1041)', () => {
    let contactVehicleId: string;
    let uncontactedVehicleId: string;
    let consentedCustomerId: string;
    let emailOnlyCustomerId: string;
    let emailOnlyVehicleId: string;
    let controllerLegalEntityId: string;

    beforeAll(async () => {
      await basePrisma.user.update({
        where: { firebaseUid: adminFirebaseUid },
        data: { firstName: 'Max', lastName: 'Berater' },
      });

      await runWithTenantContext(tenantId, async () => {
        const le = await basePrisma.legalEntity.findFirstOrThrow({
          where: { tenant_id: tenantId, is_active: true },
        });
        controllerLegalEntityId = le.id;

        const c1 = await basePrisma.customer.create({
          data: {
            tenant_id: tenantId,
            type: 'PRIVATE',
            first_name: 'Anna',
            last_name: 'Telefon',
            phone: '+43660111222',
          },
        });
        consentedCustomerId = c1.id;
        await basePrisma.customerConsent.create({
          data: {
            tenant_id: tenantId,
            controller_legal_entity_id: controllerLegalEntityId,
            customer_id: consentedCustomerId,
            channel: 'PHONE',
            purpose: 'PICKERL_REMINDER',
            status: 'GRANTED',
            basis: 'CONSENT',
            sequence: 1,
            occurred_at: new Date(),
            source: 'PROFILE',
            text_version: 'v1',
            text_snapshot: 'Telefonische Erinnerung an §57a-Überprüfung',
          },
        });

        const c2 = await basePrisma.customer.create({
          data: {
            tenant_id: tenantId,
            type: 'PRIVATE',
            first_name: 'Bernd',
            last_name: 'NurEmail',
            phone: '+43660333444',
            email: 'bernd@test.local',
          },
        });
        emailOnlyCustomerId = c2.id;
        await basePrisma.customerConsent.create({
          data: {
            tenant_id: tenantId,
            controller_legal_entity_id: controllerLegalEntityId,
            customer_id: emailOnlyCustomerId,
            channel: 'EMAIL',
            purpose: 'PICKERL_REMINDER',
            status: 'GRANTED',
            basis: 'CONSENT',
            sequence: 1,
            occurred_at: new Date(),
            source: 'PROFILE',
            text_version: 'v1',
            text_snapshot: 'E-Mail-Erinnerung an §57a-Überprüfung',
          },
        });

        const todayYear = new Date().getUTCFullYear();
        const vContact = await basePrisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: consentedCustomerId,
            make: 'Audi',
            model: 'A3',
            year: 2020,
            plate: 'W-CONTACT-1',
            inventory_role: 'CUSTOMER',
            first_registration_date: FIXTURE_FIRST_REGISTRATION,
          },
        });
        contactVehicleId = vContact.id;
        await basePrisma.vehicleInspectionRecord.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: contactVehicleId,
            inspection_type: 'PICKERL_57A',
            inspected_on: new Date('2024-03-01T00:00:00.000Z'),
            plaketten_valid_until_year: todayYear - 1,
            plaketten_valid_until_month: 3,
          },
        });

        const vUncontacted = await basePrisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: consentedCustomerId,
            make: 'Audi',
            model: 'A4',
            year: 2020,
            plate: 'W-UNCONTACTED-1',
            inventory_role: 'CUSTOMER',
            first_registration_date: FIXTURE_FIRST_REGISTRATION,
          },
        });
        uncontactedVehicleId = vUncontacted.id;
        await basePrisma.vehicleInspectionRecord.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: uncontactedVehicleId,
            inspection_type: 'PICKERL_57A',
            inspected_on: new Date('2024-04-01T00:00:00.000Z'),
            plaketten_valid_until_year: todayYear - 1,
            plaketten_valid_until_month: 4,
          },
        });

        const vEmailOnly = await basePrisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: emailOnlyCustomerId,
            make: 'VW',
            model: 'Passat',
            year: 2020,
            plate: 'W-EMAILONLY-1',
            inventory_role: 'CUSTOMER',
            first_registration_date: FIXTURE_FIRST_REGISTRATION,
          },
        });
        emailOnlyVehicleId = vEmailOnly.id;
        await basePrisma.vehicleInspectionRecord.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: emailOnlyVehicleId,
            inspection_type: 'PICKERL_57A',
            inspected_on: new Date('2024-05-01T00:00:00.000Z'),
            plaketten_valid_until_year: todayYear - 1,
            plaketten_valid_until_month: 5,
          },
        });
      });
    });

    it('records a phone contact and shows today, PHONE, and member display name on the list (Scenario 1)', async () => {
      const contactAt = new Date().toISOString();
      await request(app.getHttpServer())
        .post(`/api/vehicles/${contactVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          channel: 'PHONE',
          outcome: 'NO_ANSWER',
          contacted_at: contactAt,
        })
        .expect(201);

      const listRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      const row = listRes.body.data.find(
        (v: { id: string }) => v.id === contactVehicleId,
      );
      expect(row).toMatchObject({
        last_contact_channel: 'PHONE',
        last_contact_by: 'Max Berater',
        last_contact_outcome: 'NO_ANSWER',
        phone_consent_allowed: true,
      });
      expect(new Date(row.last_contacted_at).toISOString()).toBe(contactAt);
    });

    it('shows the latest contact when two contacts exist for the same due month (Scenario 2)', async () => {
      const laterAt = new Date(Date.now() + 1_000).toISOString();
      await request(app.getHttpServer())
        .post(`/api/vehicles/${contactVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          channel: 'PHONE',
          outcome: 'REACHED',
          contacted_at: laterAt,
        })
        .expect(201);

      const listRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      const row = listRes.body.data.find(
        (v: { id: string }) => v.id === contactVehicleId,
      );
      expect(row).toMatchObject({
        last_contact_channel: 'PHONE',
        last_contact_by: 'Max Berater',
        last_contact_outcome: 'REACHED',
      });
      expect(new Date(row.last_contacted_at).toISOString()).toBe(laterAt);
    });

    it('writes an audit log entry with actor Firebase uid, email, and occurred_at (Scenario 7)', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/vehicles/${contactVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          channel: 'PHONE',
          outcome: 'REACHED',
        })
        .expect(201);

      const auditEntry = await runWithTenantContext(tenantId, () =>
        basePrisma.auditLog.findFirst({
          where: {
            tenant_id: tenantId,
            entity_type: 'PickerlContactLog',
            entity_id: res.body.id,
          },
        }),
      );
      expect(auditEntry).toBeTruthy();
      expect(auditEntry?.occurred_at).toBeTruthy();
      expect(auditEntry?.actor_user_id).toBe(adminFirebaseUid);
      expect(auditEntry?.actor_email).toBeNull();
    });

    it('rejects a contact time in the future with PICKERL_CONTACT_IN_FUTURE (AUT-1806)', async () => {
      const future = new Date(Date.now() + 24 * 3_600_000).toISOString();
      const res = await request(app.getHttpServer())
        .post(`/api/vehicles/${contactVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ channel: 'EMAIL', contacted_at: future })
        .expect(400);
      expect(res.body.code).toBe('PICKERL_CONTACT_IN_FUTURE');
    });

    it('rejects a contact time far before the due month with PICKERL_CONTACT_TOO_OLD (AUT-1806)', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/vehicles/${contactVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          channel: 'EMAIL',
          contacted_at: new Date(
            Date.now() - 10 * 365 * 24 * 3_600_000,
          ).toISOString(),
        })
        .expect(400);
      expect(res.body.code).toBe('PICKERL_CONTACT_TOO_OLD');
    });

    it('rejects month 13 and foreign due months with PICKERL_DUE_MONTH_INVALID, accepts the current one (AUT-1806)', async () => {
      for (const dueMonth of ['2026-13', '1999-01']) {
        const res = await request(app.getHttpServer())
          .post(`/api/vehicles/${contactVehicleId}/pickerl-contacts`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ channel: 'EMAIL', due_month: dueMonth })
          .expect(400);
        expect(res.body.code).toBe('PICKERL_DUE_MONTH_INVALID');
      }
      const vehicle = await request(app.getHttpServer())
        .get(`/api/vehicles/${contactVehicleId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const currentDueMonth = vehicle.body.pickerl_due.due_month as string;
      const ok = await request(app.getHttpServer())
        .post(`/api/vehicles/${contactVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ channel: 'EMAIL', due_month: currentDueMonth })
        .expect(201);
      expect(ok.body.due_month).toBe(currentDueMonth);
    });

    it('accepts default and explicit posts for a vehicle due more than 12 months ahead and takes the previous due month from the prior record (AUT-1806)', async () => {
      const todayYear = new Date().getUTCFullYear();
      const farVehicle = await runWithTenantContext(tenantId, async () => {
        const vehicle = await basePrisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: consentedCustomerId,
            make: 'VW',
            model: 'FarDue',
            year: 2020,
            plate: 'W-FARDUE',
            inventory_role: 'CUSTOMER',
            first_registration_date: FIXTURE_FIRST_REGISTRATION,
          },
        });
        await basePrisma.vehicleInspectionRecord.createMany({
          data: [
            {
              tenant_id: tenantId,
              vehicle_id: vehicle.id,
              inspection_type: 'PICKERL_57A',
              inspected_on: new Date(`${todayYear - 3}-06-15`),
              plaketten_valid_until_year: todayYear - 1,
              plaketten_valid_until_month: 6,
            },
            {
              tenant_id: tenantId,
              vehicle_id: vehicle.id,
              inspection_type: 'PICKERL_57A',
              inspected_on: new Date(`${todayYear - 1}-06-15`),
              plaketten_valid_until_year: todayYear + 2,
              plaketten_valid_until_month: 6,
            },
          ],
        });
        return vehicle;
      });
      const url = `/api/vehicles/${farVehicle.id}/pickerl-contacts`;
      const defaults = await request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ channel: 'EMAIL' })
        .expect(201);
      expect(defaults.body.due_month).toBe(`${todayYear + 2}-06`);
      const previous = await request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ channel: 'EMAIL', due_month: `${todayYear - 1}-06` })
        .expect(201);
      expect(previous.body.due_month).toBe(`${todayYear - 1}-06`);
      const yearly = await request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ channel: 'EMAIL', due_month: `${todayYear + 1}-06` })
        .expect(400);
      expect(yearly.body.code).toBe('PICKERL_DUE_MONTH_INVALID');
    });

    it('creates no NotificationOutbox row when recording a contact (Anti-criterion 4)', async () => {
      const outboxBefore = await runWithTenantContext(tenantId, () =>
        basePrisma.notificationOutbox.count({
          where: { tenant_id: tenantId },
        }),
      );

      await request(app.getHttpServer())
        .post(`/api/vehicles/${contactVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          channel: 'PHONE',
          outcome: 'REACHED',
        })
        .expect(201);

      const outboxAfter = await runWithTenantContext(tenantId, () =>
        basePrisma.notificationOutbox.count({
          where: { tenant_id: tenantId },
        }),
      );
      expect(outboxAfter).toBe(outboxBefore);
    });

    it('filters contacted=no and contacted=yes (Scenario 3)', async () => {
      const noRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?contacted=no&pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const noIds = noRes.body.data.map((v: { id: string }) => v.id);
      expect(noIds).toContain(uncontactedVehicleId);
      expect(noIds).not.toContain(contactVehicleId);

      const yesRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?contacted=yes&pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const yesIds = yesRes.body.data.map((v: { id: string }) => v.id);
      expect(yesIds).toContain(contactVehicleId);
      expect(yesIds).not.toContain(uncontactedVehicleId);
    });

    it('filters by last contact outcome in list and CSV export (AUT-1812)', async () => {
      const post = (id: string, outcome: string, contactedAt: string) =>
        request(app.getHttpServer())
          .post(`/api/vehicles/${id}/pickerl-contacts`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ channel: 'PHONE', outcome, contacted_at: contactedAt })
          .expect(201);
      const later = new Date(Date.now() + 2_000).toISOString();
      await post(contactVehicleId, 'NO_ANSWER', later);
      await post(uncontactedVehicleId, 'DECLINED', later);

      const listIds = async (contacted: string) => {
        const res = await request(app.getHttpServer())
          .get(`/api/vehicles/pickerl-due?contacted=${contacted}&pageSize=50`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        return res.body.data.map((v: { id: string }) => v.id);
      };
      const noAnswerIds = await listIds('no_answer');
      expect(noAnswerIds).toContain(contactVehicleId);
      expect(noAnswerIds).not.toContain(uncontactedVehicleId);
      const declinedIds = await listIds('declined');
      expect(declinedIds).toContain(uncontactedVehicleId);
      expect(declinedIds).not.toContain(contactVehicleId);

      const exportCsv = async (contacted: string) =>
        (
          await request(app.getHttpServer())
            .get(`/api/vehicles/pickerl-due/export?contacted=${contacted}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .expect(200)
        ).text;
      const noAnswerCsv = await exportCsv('no_answer');
      expect(noAnswerCsv).toContain('W-CONTACT-1');
      expect(noAnswerCsv).not.toContain('W-UNCONTACTED-1');
      const declinedCsv = await exportCsv('declined');
      expect(declinedCsv).toContain('W-UNCONTACTED-1');
      expect(declinedCsv).not.toContain('W-CONTACT-1');
    });

    it('does not count earlier contacts when due date advances (Scenario 4)', async () => {
      const nextYear = new Date().getUTCFullYear() + 1;
      await runWithTenantContext(tenantId, async () => {
        await basePrisma.vehicleInspectionRecord.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: contactVehicleId,
            inspection_type: 'PICKERL_57A',
            inspected_on: new Date(),
            plaketten_valid_until_year: nextYear,
            plaketten_valid_until_month: 3,
          },
        });
      });

      const listRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const row = listRes.body.data.find(
        (v: { id: string }) => v.id === contactVehicleId,
      );
      expect(row).toBeTruthy();
      expect(row.last_contacted_at).toBeNull();
    });

    it('includes vehicle in contacted=no when due date moves to a new due month (Anti-criterion 1)', async () => {
      const noRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?contacted=no&pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const row = noRes.body.data.find(
        (v: { id: string }) => v.id === contactVehicleId,
      );
      expect(row).toBeTruthy();
      expect(row.last_contacted_at).toBeNull();
    });

    it('marks customer without PHONE consent as phone_consent_allowed=false (Scenario 6)', async () => {
      const listRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const emailOnlyRow = listRes.body.data.find(
        (v: { id: string }) => v.id === emailOnlyVehicleId,
      );
      expect(emailOnlyRow.phone_consent_allowed).toBe(false);
    });

    it('requires no_consent_reason without PHONE consent and writes admin audit for MARKETING_CALL_WITHOUT_CONSENT (Scenario 6a)', async () => {
      await request(app.getHttpServer())
        .post(`/api/vehicles/${emailOnlyVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ channel: 'PHONE', outcome: 'REACHED' })
        .expect(400);

      const res = await request(app.getHttpServer())
        .post(`/api/vehicles/${emailOnlyVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          channel: 'PHONE',
          outcome: 'REACHED',
          no_consent_reason: 'MARKETING_CALL_WITHOUT_CONSENT',
        })
        .expect(201);

      const auditEntry = await runWithTenantContext(tenantId, () =>
        basePrisma.auditLog.findFirst({
          where: {
            tenant_id: tenantId,
            entity_type: 'PickerlContactLog',
            entity_id: res.body.id,
          },
        }),
      );
      expect(auditEntry?.source).toBe('PICKERL_MARKETING_CALL_WITHOUT_CONSENT');
      expect(auditEntry?.actor_user_id).toBe(adminFirebaseUid);
      expect(auditEntry?.actor_email).toBeNull();
    });

    it('treats EMAIL-only consent as phone_consent_allowed=false (Scenario 6c & Anti-criterion 3)', async () => {
      const listRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const emailOnlyRow = listRes.body.data.find(
        (v: { id: string }) => v.id === emailOnlyVehicleId,
      );
      expect(emailOnlyRow.phone_consent_allowed).toBe(false);
    });

    it('immediately deactivates PHONE consent when revoke_phone_consent=true (Scenario 6b)', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/vehicles/${uncontactedVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          channel: 'PHONE',
          outcome: 'DECLINED',
          revoke_phone_consent: true,
        })
        .expect(201);
      expect(res.body.phone_consent_allowed).toBe(false);

      const listRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const row = listRes.body.data.find(
        (v: { id: string }) => v.id === uncontactedVehicleId,
      );
      expect(row.phone_consent_allowed).toBe(false);

      const revokeAudit = await runWithTenantContext(tenantId, () =>
        basePrisma.auditLog.findFirst({
          where: {
            tenant_id: tenantId,
            entity_type: 'CustomerConsent',
            source: 'pickerl-contact-dialog.revoke',
          },
        }),
      );
      expect(revokeAudit?.actor_user_id).toBe(adminFirebaseUid);
      expect(revokeAudit?.actor_email).toBeNull();
    });

    it('returns 404 when another tenant posts a contact for this vehicle (Scenario 8)', async () => {
      await request(app.getHttpServer())
        .post(`/api/vehicles/${contactVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${otherTenantToken}`)
        .send({ channel: 'PHONE', no_consent_reason: 'CUSTOMER_CALLED' })
        .expect(404);
    });

    it('does not expose tenant A vehicles or contact logs in tenant B due list (Anti-criterion 2)', async () => {
      const otherListRes = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?pageSize=50')
        .set('Authorization', `Bearer ${otherTenantToken}`)
        .expect(200);

      const otherIds = otherListRes.body.data.map((v: { id: string }) => v.id);
      expect(otherIds).not.toContain(contactVehicleId);
      expect(otherIds).not.toContain(uncontactedVehicleId);
      expect(otherIds).not.toContain(emailOnlyVehicleId);
      for (const row of otherListRes.body.data as Array<{
        plate: string;
        last_contacted_at: string | null;
        last_contact_by: string | null;
      }>) {
        expect(row.plate).toBe('W-OTHER');
        expect(row.last_contacted_at).toBeNull();
        expect(row.last_contact_by).toBeNull();
      }
    });
  });

  describe('Contact history, open follow-up and change of keeper (AUT-3671)', () => {
    let vehicleId: string;
    let oldKeeperId: string;
    let newKeeperId: string;
    const tomorrow = () =>
      toViennaDayString(new Date(Date.now() + 24 * 60 * 60 * 1000));

    const auth = () => ({ Authorization: `Bearer ${adminToken}` });
    const recordContact = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(`/api/vehicles/${vehicleId}/pickerl-contacts`)
        .set(auth())
        .send({ channel: 'IN_PERSON', ...body })
        .expect(201);
    const history = async () =>
      (
        await request(app.getHttpServer())
          .get(`/api/vehicles/${vehicleId}/pickerl-contacts`)
          .set(auth())
          .expect(200)
      ).body;
    const listRow = async (query = '') => {
      const res = await request(app.getHttpServer())
        .get(`/api/vehicles/pickerl-due?pageSize=50${query}`)
        .set(auth())
        .expect(200);
      return (res.body.data as Array<Record<string, unknown>>).find(
        (row) => row.id === vehicleId,
      );
    };
    const customerContacts = async (customerId: string) =>
      (
        await request(app.getHttpServer())
          .get(`/api/customers/${customerId}/activity?types=pickerl_contact`)
          .set(auth())
          .expect(200)
      ).body.data;

    beforeAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        const keeper = (last_name: string) =>
          basePrisma.customer.create({
            data: {
              tenant_id: tenantId,
              type: 'PRIVATE',
              first_name: 'Hanna',
              last_name,
            },
          });
        oldKeeperId = (await keeper('Vorbesitzer')).id;
        newKeeperId = (await keeper('Nachbesitzer')).id;
        const vehicle = await basePrisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: oldKeeperId,
            make: 'Opel',
            model: 'Astra',
            year: 2020,
            plate: 'W-HIST-1',
            inventory_role: 'CUSTOMER',
            first_registration_date: FIXTURE_FIRST_REGISTRATION,
          },
        });
        vehicleId = vehicle.id;
      });
    });

    it('keeps note and follow-up when the next contact leaves them out', async () => {
      await recordContact({ note: 'Kommt am 8.1.', follow_up_on: tomorrow() });
      await recordContact({ outcome: 'APPOINTMENT_BOOKED' });

      const body = await history();
      expect(body.open_follow_up_on).toBe(tomorrow());
      expect(body.data).toHaveLength(2);
      expect(body.data[0]).toMatchObject({
        outcome: 'APPOINTMENT_BOOKED',
        channel: 'IN_PERSON',
        follow_up_on: tomorrow(),
      });
      expect(body.data[1]).toMatchObject({ note: 'Kommt am 8.1.' });
      expect(await listRow()).toMatchObject({ follow_up_on: tomorrow() });
      expect(await customerContacts(oldKeeperId)).toHaveLength(2);
    });

    it('removes the follow-up with null', async () => {
      await recordContact({ follow_up_on: null });

      expect((await history()).open_follow_up_on).toBeNull();
    });

    it('shows nothing of the former keeper after a change of keeper', async () => {
      await runWithTenantContext(tenantId, () =>
        basePrisma.vehicle.update({
          where: { id: vehicleId },
          data: { customer_id: newKeeperId },
        }),
      );

      expect(await history()).toEqual({ data: [], open_follow_up_on: null });
      expect(await listRow()).toMatchObject({
        last_contacted_at: null,
        last_contact_note: null,
      });
      expect(await listRow('&contacted=yes')).toBeUndefined();
      expect(await listRow('&contacted=no')).toBeDefined();
      expect(await customerContacts(newKeeperId)).toEqual([]);
      expect(await customerContacts(oldKeeperId)).toHaveLength(3);
    });

    it('answers 403 for TECH and 404 for another tenant', async () => {
      await request(app.getHttpServer())
        .get(`/api/vehicles/${vehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${techToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .get(`/api/vehicles/${vehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${otherTenantToken}`)
        .expect(404);
    });
  });

  describe('Grant phone consent in contact dialog (AUT-1814)', () => {
    const wording = {
      phone_consent_text_version: 'pickerl-phone-v1',
      phone_consent_text_snapshot: 'Der Kunde willigt in Telefon-Erinnerungen ein.',
      phone_consent_text_language: 'de',
    };
    let grantVehicleId: string;
    let grantCustomerId: string;
    let blockedVehicleId: string;
    let blockedCustomerId: string;

    const listedPhoneConsent = async (vehicleId: string) => {
      const res = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const rows = res.body.data as Array<{
        id: string;
        phone_consent_allowed: boolean;
      }>;
      return rows.find((v) => v.id === vehicleId)?.phone_consent_allowed;
    };

    beforeAll(async () => {
      const todayYear = new Date().getUTCFullYear();
      const createVehicle = async (
        customerId: string,
        plate: string,
        month: number,
      ) => {
        const vehicle = await basePrisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: customerId,
            make: 'Skoda',
            model: 'Octavia',
            year: 2020,
            plate,
            inventory_role: 'CUSTOMER',
            first_registration_date: FIXTURE_FIRST_REGISTRATION,
          },
        });
        await basePrisma.vehicleInspectionRecord.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: vehicle.id,
            inspection_type: 'PICKERL_57A',
            inspected_on: new Date(Date.UTC(todayYear - 2, 5, 1)),
            plaketten_valid_until_year: todayYear - 1,
            plaketten_valid_until_month: month,
          },
        });
        return vehicle.id;
      };
      await runWithTenantContext(tenantId, async () => {
        const grantCustomer = await basePrisma.customer.create({
          data: {
            tenant_id: tenantId,
            type: 'PRIVATE',
            first_name: 'Gerda',
            last_name: 'Zustimmung',
            phone: '+43660555666',
          },
        });
        grantCustomerId = grantCustomer.id;
        grantVehicleId = await createVehicle(grantCustomerId, 'W-GRANT-1', 6);

        const blockedCustomer = await basePrisma.customer.create({
          data: {
            tenant_id: tenantId,
            type: 'PRIVATE',
            first_name: 'Bruno',
            last_name: 'Gesperrt',
            phone: '+43660777888',
            legacy_restricted_at: new Date(),
          },
        });
        blockedCustomerId = blockedCustomer.id;
        blockedVehicleId = await createVehicle(blockedCustomerId, 'W-BLOCKED-1', 7);
      });
    });

    it('records PHONE consent events with text version and actor, and the list shows consent (AUT-1814)', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/vehicles/${grantVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ channel: 'PHONE', grant_phone_consent: true, ...wording })
        .expect(201);
      expect(res.body.phone_consent_allowed).toBe(true);
      expect(res.body.no_consent_reason).toBeNull();

      const events = await runWithTenantContext(tenantId, () =>
        basePrisma.customerConsent.findMany({
          where: {
            tenant_id: tenantId,
            customer_id: grantCustomerId,
            channel: 'PHONE',
            status: 'GRANTED',
          },
        }),
      );
      expect(events.map((e) => e.purpose).sort()).toEqual([
        'PICKERL_REMINDER',
        'SERVICE_REMINDER',
      ]);
      for (const event of events) {
        expect(event.text_version).toBe('pickerl-phone-v1');
        expect(event.text_snapshot).toBe(wording.phone_consent_text_snapshot);
        expect(event.basis).toBe('CONSENT');
        expect(event.actor_member_id).not.toBeNull();
      }

      expect(await listedPhoneConsent(grantVehicleId)).toBe(true);
    });

    it('refuses a contact on every channel for a restricted customer and marks the list and CSV (AUT-3681)', async () => {
      for (const channel of ['PHONE', 'EMAIL', 'SMS', 'IN_PERSON', 'POST']) {
        const res = await request(app.getHttpServer())
          .post(`/api/vehicles/${blockedVehicleId}/pickerl-contacts`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ channel, no_consent_reason: 'CUSTOMER_CALLED' })
          .expect(400);
        expect(res.body.code).toBe('PICKERL_CONTACT_BLOCKED');
      }
      expect(
        await runWithTenantContext(tenantId, () =>
          basePrisma.pickerlContactLog.count({
            where: { tenant_id: tenantId, vehicle_id: blockedVehicleId },
          }),
        ),
      ).toBe(0);

      const list = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due?pageSize=50')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(
        list.body.data.find((v: { id: string }) => v.id === blockedVehicleId)
          .customer_hint,
      ).toEqual({
        block_level: 'NONE',
        block_reason: null,
        do_not_contact: true,
      });

      const csv = await request(app.getHttpServer())
        .get('/api/vehicles/pickerl-due/export?search=W-BLOCKED-1')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(csv.text.split('\n')[1]).toMatch(/,DO_NOT_CONTACT$/);
    });

    it('rejects the grant for a restricted customer and records no contact (AUT-1640)', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/vehicles/${blockedVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ channel: 'PHONE', grant_phone_consent: true, ...wording })
        .expect(400);
      // The contact ban answers first (AUT-3681); neither consent nor contact is written.
      expect(res.body.code).toBe('PICKERL_CONTACT_BLOCKED');

      const [consents, logs] = await runWithTenantContext(tenantId, () =>
        Promise.all([
          basePrisma.customerConsent.count({
            where: { tenant_id: tenantId, customer_id: blockedCustomerId },
          }),
          basePrisma.pickerlContactLog.count({
            where: { tenant_id: tenantId, vehicle_id: blockedVehicleId },
          }),
        ]),
      );
      expect(consents).toBe(0);
      expect(logs).toBe(0);
    });

    it('requires the consent wording when granting', async () => {
      await request(app.getHttpServer())
        .post(`/api/vehicles/${grantVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ channel: 'PHONE', grant_phone_consent: true })
        .expect(400);
    });

    it('returns 404 when another tenant tries to grant for this vehicle', async () => {
      await request(app.getHttpServer())
        .post(`/api/vehicles/${grantVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${otherTenantToken}`)
        .send({ channel: 'PHONE', grant_phone_consent: true, ...wording })
        .expect(404);
    });

    it.each(['TECH', 'DEMO'] as const)(
      'answers 403 to a %s member granting consent and writes no ledger rows',
      async (role) => {
        const authService = app.get(AuthService);
        const uid = `e2e-grant-${role.toLowerCase()}-${Date.now()}`;
        const user = await basePrisma.user.create({
          data: { firebaseUid: uid, email: `${uid}@test.local` },
        });
        await seedTestTenantMember(basePrisma, {
          tenantId,
          userId: user.id,
          role,
        });
        const token = authService.createTestToken({
          sub: uid,
          email: user.email,
          tenantId,
          role,
        });
        const countConsents = () =>
          runWithTenantContext(tenantId, () =>
            basePrisma.customerConsent.count({
              where: { tenant_id: tenantId, customer_id: grantCustomerId },
            }),
          );
        const before = await countConsents();
        const cleanupDemoGrant =
          role === 'DEMO'
            ? await grantDemoSignIn(
                app.get(SystemPrismaService),
                basePrisma,
                uid,
              )
            : async () => undefined;
        try {
          await request(app.getHttpServer())
            .post(`/api/vehicles/${grantVehicleId}/pickerl-contacts`)
            .set('Authorization', `Bearer ${token}`)
            .send({ channel: 'PHONE', grant_phone_consent: true, ...wording })
            .expect(403);
        } finally {
          await cleanupDemoGrant();
        }
        expect(await countConsents()).toBe(before);
        const logs = await runWithTenantContext(tenantId, () =>
          basePrisma.pickerlContactLog.count({
            where: {
              tenant_id: tenantId,
              vehicle_id: grantVehicleId,
              actor_member: { user_id: user.id },
            },
          }),
        );
        expect(logs).toBe(0);
      },
    );

    it('rejects granting and revoking in one contact', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/vehicles/${grantVehicleId}/pickerl-contacts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          channel: 'PHONE',
          grant_phone_consent: true,
          revoke_phone_consent: true,
          ...wording,
        })
        .expect(400);
      expect(res.body.code).toBe('PICKERL_CONSENT_BLOCKED');
    });

    describe('tenant with two active legal entities', () => {
      let secondLeId: string;
      let siteVehicleId: string;
      let siteCustomerId: string;
      let noSiteVehicleId: string;
      let foreignSiteVehicleId: string;
      let foreignCustomerId: string;

      beforeAll(async () => {
        const todayYear = new Date().getUTCFullYear();
        await runWithTenantContext(tenantId, async () => {
          const le = await basePrisma.legalEntity.create({
            data: {
              tenant_id: tenantId,
              name: 'Second GmbH',
              country_iso: 'AT',
              is_active: true,
            },
          });
          secondLeId = le.id;
          const site = await basePrisma.site.create({
            data: {
              tenant_id: tenantId,
              legal_entity_id: le.id,
              code: 'S2',
              name: 'Second Site',
              is_active: true,
            },
          });
          const admin = await basePrisma.user.findUniqueOrThrow({
            where: { firebaseUid: adminFirebaseUid },
          });
          await basePrisma.siteMembership.create({
            data: {
              tenant_id: tenantId,
              user_id: admin.id,
              site_id: site.id,
              is_active: true,
            },
          });
          const make = async (plate: string, siteId: string | null) => {
            const customer = await basePrisma.customer.create({
              data: {
                tenant_id: tenantId,
                type: 'PRIVATE',
                first_name: 'Multi',
                last_name: plate,
                phone: '+43660999000',
              },
            });
            const vehicle = await basePrisma.vehicle.create({
              data: {
                tenant_id: tenantId,
                customer_id: customer.id,
                site_id: siteId,
                make: 'Seat',
                model: 'Leon',
                year: 2020,
                plate,
                inventory_role: 'CUSTOMER',
                first_registration_date: FIXTURE_FIRST_REGISTRATION,
              },
            });
            await basePrisma.vehicleInspectionRecord.create({
              data: {
                tenant_id: tenantId,
                vehicle_id: vehicle.id,
                inspection_type: 'PICKERL_57A',
                inspected_on: new Date(Date.UTC(todayYear - 2, 7, 1)),
                plaketten_valid_until_year: todayYear - 1,
                plaketten_valid_until_month: 8,
              },
            });
            return { vehicleId: vehicle.id, customerId: customer.id };
          };
          const withSite = await make('W-MULTI-1', site.id);
          siteVehicleId = withSite.vehicleId;
          siteCustomerId = withSite.customerId;
          noSiteVehicleId = (await make('W-MULTI-2', null)).vehicleId;
          const foreignLe = await basePrisma.legalEntity.create({
            data: {
              tenant_id: tenantId,
              name: 'Third GmbH',
              country_iso: 'AT',
              is_active: true,
            },
          });
          const foreignSite = await basePrisma.site.create({
            data: {
              tenant_id: tenantId,
              legal_entity_id: foreignLe.id,
              code: 'S3',
              name: 'Third Site',
              is_active: true,
            },
          });
          const foreign = await make('W-MULTI-3', foreignSite.id);
          foreignSiteVehicleId = foreign.vehicleId;
          foreignCustomerId = foreign.customerId;
        });
      });

      it('records the consent for the legal entity of the vehicle site', async () => {
        await request(app.getHttpServer())
          .post(`/api/vehicles/${siteVehicleId}/pickerl-contacts`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ channel: 'PHONE', grant_phone_consent: true, ...wording })
          .expect(201);
        const events = await runWithTenantContext(tenantId, () =>
          basePrisma.customerConsent.findMany({
            where: { tenant_id: tenantId, customer_id: siteCustomerId },
          }),
        );
        expect(events).toHaveLength(2);
        expect(
          events.every((e) => e.controller_legal_entity_id === secondLeId),
        ).toBe(true);
      });

      it('answers 403 and writes nothing for a vehicle of a legal entity the actor has no site in', async () => {
        await request(app.getHttpServer())
          .post(`/api/vehicles/${foreignSiteVehicleId}/pickerl-contacts`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ channel: 'PHONE', grant_phone_consent: true, ...wording })
          .expect(403);
        const [consents, logs] = await runWithTenantContext(tenantId, () =>
          Promise.all([
            basePrisma.customerConsent.count({
              where: { tenant_id: tenantId, customer_id: foreignCustomerId },
            }),
            basePrisma.pickerlContactLog.count({
              where: { tenant_id: tenantId, vehicle_id: foreignSiteVehicleId },
            }),
          ]),
        );
        expect(consents).toBe(0);
        expect(logs).toBe(0);
      });

      it('asks for the controller when the vehicle has no site', async () => {
        const res = await request(app.getHttpServer())
          .post(`/api/vehicles/${noSiteVehicleId}/pickerl-contacts`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ channel: 'PHONE', grant_phone_consent: true, ...wording })
          .expect(400);
        expect(res.body.code).toBe('COMMUNICATION_CONTROLLER_REQUIRED');
      });
    });
  });
});
