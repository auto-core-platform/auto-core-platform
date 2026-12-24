import { formatLocalDate } from '../src/workshop/workshop-planner.time.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const PREFIX = 'e2e-pkg-';

/** Calendar day in the site time zone (default Europe/Vienna), shifted by `offsetDays`; the API's reference date. */
function isoDay(offsetDays: number): string {
  const shifted = new Date(Date.now() + offsetDays * 86_400_000);
  return formatLocalDate(shifted, 'Europe/Vienna');
}

describe('Labor packages (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let prisma: PrismaService;
  let tenantId: string;
  let testTenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let otherToken: string;
  let techBearer: string;
  const ts = Date.now();
  const opCode = `${PREFIX}OP-${ts}`;

  const version = (patch: Record<string, unknown> = {}) => ({
    validFrom: isoDay(-30),
    validTo: null,
    fixedPriceNet: 100,
    items: [
      {
        type: 'LABOR',
        laborOperationCode: opCode,
        description: 'Arbeit',
        quantity: 1,
        unitPrice: 80,
      },
      { type: 'TEXT', description: 'Hinweis', quantity: 0 },
    ],
    ...patch,
  });

  const createPackage = (code: string, versionPatch = {}) =>
    request(app.getHttpServer())
      .post('/api/labor/packages')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        code: `${PREFIX}${code}-${ts}`,
        name: code,
        version: version(versionPatch),
      });
  const postVersion = (id: string, payload: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post(`/api/labor/packages/${id}/versions`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(payload);

  beforeAll(async () => {
    app = await createE2eApp();
    const base = app.get<PrismaService>(PrismaService);
    testTenant = await createTestTenant(base);
    otherTenant = await createTestTenant(base);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
    otherToken = createTestAuthToken(app.get(AuthService), otherTenant);
    await prisma.laborOperation.create({
      data: {
        tenant_id: tenantId,
        code: opCode,
        description: 'Package operation',
        standard_aw: 1,
        hourly_rate: 80,
      },
    });
    techBearer = await createMemberBearer(
      app.get<PrismaService>(PrismaService),
      app.get(AuthService),
      testTenant,
      'TECH',
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it('creates a package with its first version → 201', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/labor/packages')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ code: `${PREFIX}A-${ts}`, name: 'Paket A', version: version() })
      .expect(201);
    expect(res.body.versions).toHaveLength(1);
    expect(res.body.versions[0].version).toBe(1);
  });

  it('closes an open-ended version when a later version starts', async () => {
    const created = await createPackage('B').expect(201);
    const res = await postVersion(
      created.body.id,
      version({ validFrom: isoDay(0), fixedPriceNet: 120 }),
    ).expect(201);
    const validTo = (n: number) =>
      res.body.versions.find((v: { version: number }) => v.version === n)
        ?.valid_to;
    expect(validTo(1)).toBe(isoDay(-1));
    expect(validTo(2)).toBeNull();
  });

  it('rejects a version overlapping a bounded earlier window', async () => {
    const created = await createPackage('B2', { validTo: isoDay(-10) }).expect(
      201,
    );
    const res = await postVersion(
      created.body.id,
      version({ validFrom: isoDay(-20) }),
    );
    expect([409, 422]).toContain(res.status);
  });

  it('rejects a duplicate code', async () => {
    const body = {
      code: `${PREFIX}C-${ts}`,
      name: 'Paket C',
      version: version(),
    };
    await request(app.getHttpServer())
      .post('/api/labor/packages')
      .set('Authorization', `Bearer ${authToken}`)
      .send(body)
      .expect(201);
    const res = await request(app.getHttpServer())
      .post('/api/labor/packages')
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);
    expect([409, 422]).toContain(res.status);
  });

  it("does not expose another tenant's package → 404 and empty list", async () => {
    const created = await request(app.getHttpServer())
      .post('/api/labor/packages')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ code: `${PREFIX}D-${ts}`, name: 'Paket D', version: version() })
      .expect(201);
    await request(app.getHttpServer())
      .get(`/api/labor/packages/${created.body.id}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
    const list = await request(app.getHttpServer())
      .get('/api/labor/packages?includeInactive=true')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(list.body.items).toEqual([]);
  });

  it.each([
    ['get', '/api/labor/packages'],
    [
      'get',
      '/api/labor/packages/applicable?vehicleId=00000000-0000-4000-8000-000000000001',
    ],
    ['get', '/api/labor/packages/00000000-0000-4000-8000-000000000002'],
    ['post', '/api/labor/packages'],
    ['patch', '/api/labor/packages/00000000-0000-4000-8000-000000000002'],
    [
      'post',
      '/api/labor/packages/00000000-0000-4000-8000-000000000002/versions',
    ],
    [
      'patch',
      '/api/labor/packages/00000000-0000-4000-8000-000000000002/versions/00000000-0000-4000-8000-000000000003',
    ],
  ] as const)(
    'is 403 for a role without package permissions: %s %s',
    async (method, url) => {
      await request(app.getHttpServer())
        [method](url)
        .set('Authorization', techBearer)
        .send({ code: `${PREFIX}E-${ts}`, name: 'Paket E', version: version() })
        .expect(403);
    },
  );

  describe('brand-bound packages for manually created vehicles (AUT-2148)', () => {
    const createVehicle = (make: string) =>
      request(app.getHttpServer())
        .post('/api/vehicles')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ make, model: 'Born', year: 2023 });
    const applicableCodes = async (vehicleId: string) => {
      const res = await request(app.getHttpServer())
        .get(`/api/labor/packages/applicable?vehicleId=${vehicleId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return (res.body.items as { code: string }[]).map((p) => p.code);
    };

    it('links a new vehicle to the brand master by name or alias and offers the brand package', async () => {
      const brand = await prisma.brand.create({
        data: {
          tenant_id: tenantId,
          name: `Cupra ${ts}`,
          normalized_name: `CUPRA${ts}`,
          isVehicleMake: true,
        },
      });
      await prisma.vehicleMakeAlias.create({
        data: {
          tenant_id: tenantId,
          alias_normalized: `CUPRAALIAS${ts}`,
          brand_id: brand.id,
        },
      });
      const code = `${PREFIX}BRAND-${ts}`;
      await request(app.getHttpServer())
        .post('/api/labor/packages')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          code,
          name: 'Cupra Service',
          makeBrandId: brand.id,
          version: version(),
        })
        .expect(201);

      const byName = await createVehicle(`cupra ${ts}`).expect(201);
      expect(byName.body.make_brand_id).toBe(brand.id);
      expect(await applicableCodes(byName.body.id)).toContain(code);

      // A plate edit resets the identity state but must keep the brand link.
      await request(app.getHttpServer())
        .patch(`/api/vehicles/${byName.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ plate: `CU-${ts}`.slice(0, 12) })
        .expect(200);
      expect(await applicableCodes(byName.body.id)).toContain(code);

      const byAlias = await createVehicle(`Cupra-Alias ${ts}`).expect(201);
      expect(byAlias.body.make_brand_id).toBe(brand.id);

      const unknown = await createVehicle(`Unbekannt ${ts}`).expect(201);
      expect(unknown.body.make_brand_id).toBeNull();
      expect(await applicableCodes(unknown.body.id)).not.toContain(code);
    });

    it('does not link a make to another tenant brand', async () => {
      const otherPrisma = createTenantAwarePrisma(
        app.get<PrismaService>(PrismaService),
        otherTenant.tenantId,
      );
      await otherPrisma.brand.create({
        data: {
          tenant_id: otherTenant.tenantId,
          name: `Foreign ${ts}`,
          normalized_name: `FOREIGN${ts}`,
          isVehicleMake: true,
        },
      });
      const res = await createVehicle(`Foreign ${ts}`).expect(201);
      expect(res.body.make_brand_id).toBeNull();
    });
  });

  describe('applicable packages for a vehicle (AUT-4356)', () => {
    let vehicleId: string;

    /** Brand-less packages with one version valid since last month, limited to one model. */
    const seed = async (codes: string[], fitModel: string, name = 'Paket') => {
      await prisma.laborPackage.createMany({
        data: codes.map((code) => ({ tenant_id: tenantId, code, name })),
      });
      const rows = await prisma.laborPackage.findMany({
        where: { tenant_id: tenantId, code: { in: codes } },
        select: { id: true },
      });
      await prisma.laborPackageVersion.createMany({
        data: rows.map((row) => ({
          tenant_id: tenantId,
          package_id: row.id,
          version: 1,
          valid_from: new Date(`${isoDay(-30)}T00:00:00.000Z`),
          fit_make: 'Skoda',
          fit_model: fitModel,
        })),
      });
    };
    const numbered = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => `${prefix}-${1000 + i}-${ts}`);
    const applicable = async (query: Record<string, string | number> = {}) => {
      const res = await request(app.getHttpServer())
        .get('/api/labor/packages/applicable')
        .query({ vehicleId, ...query })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return {
        codes: (res.body.items as { code: string }[]).map((p) => p.code),
        hasMore: res.body.hasMore as boolean,
      };
    };

    beforeAll(async () => {
      vehicleId = (
        await prisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            vin: `${PREFIX}FIT-${ts}`,
            make: 'Skoda',
            model: 'Kodiaq',
            year: 2021,
          },
        })
      ).id;
    });

    it('finds the one fitting package behind 101 packages of another model', async () => {
      const foreign = numbered('000-OTHER', 101);
      await seed(foreign, 'Fabia');
      await seed([`zzz-FIT-${ts}`], 'Kodiaq');

      const result = await applicable();

      expect(result.codes).toContain(`zzz-FIT-${ts}`);
      expect(result.codes.filter((code) => foreign.includes(code))).toEqual([]);
      expect(result.hasMore).toBe(false);
    });

    it('returns an empty list without hasMore when nothing fits the search', async () => {
      expect(await applicable({ search: '000-OTHER' })).toEqual({
        codes: [],
        hasMore: false,
      });
    });

    it('loads the fitting packages beyond the first 100', async () => {
      const codes = numbered('MANY', 101);
      await seed(codes, 'Kodiaq');

      const first = await applicable({ search: 'MANY' });
      const second = await applicable({ search: 'MANY', offset: 100 });

      expect(first).toEqual({ codes: codes.slice(0, 100), hasMore: true });
      expect(second).toEqual({ codes: codes.slice(100), hasMore: false });
    });

    it('matches several words in any order and puts the exact code first', async () => {
      const exact = `WRD-${ts}`;
      await seed([`AAA-${exact}`], 'Kodiaq', 'Bremsen Service vorne');
      await seed([exact], 'Kodiaq', 'Bremsen hinten');

      expect((await applicable({ search: 'vorne bremsen' })).codes).toEqual([
        `AAA-${exact}`,
      ]);
      expect((await applicable({ search: exact.toLowerCase() })).codes).toEqual(
        [exact, `AAA-${exact}`],
      );
    });
  });

  describe('adding a package to a task', () => {
    const addPackageLines = (
      authorization: string,
      packageId: string,
      status: number,
    ) =>
      request(app.getHttpServer())
        .post(`/api/workshop/orders/${orderId}/tasks/${taskId}/package-lines`)
        .set('Authorization', authorization)
        .send({ packageId })
        .expect(status);

    let orderId: string;
    let taskId: string;
    let vehicleId: string;

    beforeAll(async () => {
      const site = await prisma.site.findFirstOrThrow({
        where: { code: 'MAIN' },
      });
      const customer = await prisma.customer.create({
        data: {
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          tenant_id: tenantId,
          first_name: 'Pkg',
          last_name: 'Kunde',
          email: `${PREFIX}${ts}@test.com`,
        },
      });
      vehicleId = (
        await prisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            vin: `${PREFIX}VIN-${ts}`,
            make: 'Skoda',
            model: 'Octavia',
            year: 2019,
          },
        })
      ).id;
      orderId = (
        await prisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: site.id,
            customer_id: customer.id,
            vehicle_id: vehicleId,
            order_number: `WO-${PREFIX}${ts}`,
            status: 'INTAKE',
            odometer: 0,
            fuel_level: 50,
          },
        })
      ).id;
      taskId = (
        await prisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: orderId,
            title: 'Paket',
          },
        })
      ).id;
    });

    it('inserts the items and the lines sum to the fixed price', async () => {
      const created = await request(app.getHttpServer())
        .post('/api/labor/packages')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          code: `${PREFIX}F-${ts}`,
          name: 'Festpreis',
          version: version({
            fixedPriceNet: 99.99,
            items: [
              {
                type: 'LABOR',
                laborOperationCode: opCode,
                description: 'A',
                quantity: 1,
                unitPrice: 50,
              },
              {
                type: 'LABOR',
                laborOperationCode: opCode,
                description: 'B',
                quantity: 1,
                unitPrice: 25,
              },
              {
                type: 'LABOR',
                laborOperationCode: opCode,
                description: 'C',
                quantity: 1,
                unitPrice: 25,
              },
            ],
          }),
        })
        .expect(201);
      await addPackageLines(`Bearer ${authToken}`, created.body.id, 201);
      const lines = await prisma.workshopTaskLineItem.findMany({
        where: { workshop_task_id: taskId, package_version_id: { not: null } },
      });
      expect(lines.length).toBeGreaterThanOrEqual(3);
      const sum = lines.reduce(
        (acc, l) => acc + Number(l.quantity) * Number(l.unit_price),
        0,
      );
      expect(Math.round(sum * 100)).toBe(9999);
    });

    it('is 422 when no version is valid today', async () => {
      const created = await request(app.getHttpServer())
        .post('/api/labor/packages')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          code: `${PREFIX}G-${ts}`,
          name: 'Zukunft',
          version: version({ validFrom: isoDay(10) }),
        })
        .expect(201);
      await addPackageLines(`Bearer ${authToken}`, created.body.id, 422);
    });

    it('does not block the estimate send on a package text line, but still on an ordinary zero-price line', async () => {
      const created = await createPackage('H').expect(201);
      await addPackageLines(`Bearer ${authToken}`, created.body.id, 201);
      await request(app.getHttpServer())
        .post(`/api/workshop/orders/${orderId}/estimates`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({})
        .expect(201);
      const blockedDescriptions = async () => {
        const list = await request(app.getHttpServer())
          .get(`/api/workshop/orders/${orderId}/estimates`)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);
        return (
          list.body.data[0].customer_send_blockers as { description: string }[]
        ).map((blocker) => blocker.description);
      };
      expect(await blockedDescriptions()).toEqual([]);

      await prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: taskId,
          type: 'FEE',
          item_no: 'FREE',
          description: 'Ohne Preis',
          quantity: 1,
          unit_price: 0,
        },
      });
      expect(await blockedDescriptions()).toEqual(['Ohne Preis']);
    });

    it('is 403 for a role without line edit rights', async () => {
      await addPackageLines(
        techBearer,
        '00000000-0000-4000-8000-000000000000',
        403,
      );
    });
  });
});
