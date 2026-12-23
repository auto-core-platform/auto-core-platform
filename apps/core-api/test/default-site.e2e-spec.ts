/** AUT-4345: reading never creates a company or site; settings come from a marked default site. */
import { INestApplication } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Default site (e2e, AUT-4345)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  /** Unscoped client, as the cleanup script uses it. */
  const system = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  let authService: AuthService;
  const tenantIds: string[] = [];

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  afterAll(async () => {
    for (const tenantId of tenantIds) {
      await cleanupTestTenantGraph(prisma, tenantId);
    }
    await system.$disconnect();
    await teardownTestApp(app);
  });

  async function newTenant(prefix: string) {
    const tenant = await createTestTenant(prisma, prefix);
    tenantIds.push(tenant.tenantId);
    return tenant;
  }

  const inTenant = <T>(tenant: TestTenantResult, fn: () => Promise<T>) =>
    runWithTenantContext(tenant.tenantId, fn);

  async function counts(tenantId: string) {
    const where = { where: { tenant_id: tenantId } };
    return {
      legalEntities: await system.legalEntity.count(where),
      sites: await system.site.count(where),
    };
  }

  /** Removes the company and site every test tenant starts with. */
  async function dropFoundation(tenantId: string) {
    const where = { where: { tenant_id: tenantId } };
    await system.siteMembership.deleteMany(where);
    await system.user.updateMany({
      where: { active_tenant_id: tenantId },
      data: { active_site_id: null },
    });
    await system.storageLocation.deleteMany(where);
    await system.workshopOpeningHour.deleteMany(where);
    await system.site.deleteMany(where);
    await system.legalEntity.deleteMany(where);
  }

  async function newEmployee(tenant: TestTenantResult) {
    return inTenant(tenant, () =>
      seedTestEmployee(prisma, {
        tenantId: tenant.tenantId,
        name: 'Mechanic AUT-4345',
        role: 'MECHANIC',
      }),
    );
  }

  const bearer = (tenant: TestTenantResult) =>
    `Bearer ${createTestAuthToken(authService, tenant)}`;

  /** Every read the ticket names: employee details, employee list, clock. */
  async function readEmployee(tenant: TestTenantResult, employeeId: string) {
    const auth = bearer(tenant);
    const server = app.getHttpServer();
    await request(server)
      .get(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', auth)
      .expect(200);
    await request(server)
      .get('/api/employees')
      .set('Authorization', auth)
      .expect(200);
    await request(server)
      .get(`/api/hr/attendance/${employeeId}/clock`)
      .set('Authorization', auth)
      .expect(200);
  }

  async function makeGerman(tenantId: string) {
    await system.legalEntity.updateMany({
      where: { tenant_id: tenantId },
      data: { country_iso: 'DE' },
    });
    await system.site.updateMany({
      where: { tenant_id: tenantId },
      data: {
        code: 'HH',
        timezone: 'Europe/Berlin',
        holiday_country_iso: 'DE',
      },
    });
  }

  it('German tenant with own site codes: reads create no company or site', async () => {
    const tenant = await newTenant('aut4345-de');
    await makeGerman(tenant.tenantId);
    const employee = await newEmployee(tenant);

    await readEmployee(tenant, employee.id);

    await expect(counts(tenant.tenantId)).resolves.toEqual({
      legalEntities: 1,
      sites: 1,
    });
  });

  it('tenant without any site: reads create no company or site', async () => {
    const tenant = await newTenant('aut4345-empty');
    await dropFoundation(tenant.tenantId);
    const employee = await newEmployee(tenant);

    await readEmployee(tenant, employee.id);

    await expect(counts(tenant.tenantId)).resolves.toEqual({
      legalEntities: 0,
      sites: 0,
    });
  });

  it('German tenant with a company and no site: reading adds no Austrian one', async () => {
    const tenant = await newTenant('aut4345-de-empty');
    await dropFoundation(tenant.tenantId);
    await system.legalEntity.create({
      data: { tenant_id: tenant.tenantId, name: 'Own GmbH', country_iso: 'DE' },
    });
    const employee = await newEmployee(tenant);

    await readEmployee(tenant, employee.id);

    await expect(
      system.legalEntity.findMany({
        where: { tenant_id: tenant.tenantId },
        select: { country_iso: true },
      }),
    ).resolves.toEqual([{ country_iso: 'DE' }]);
    await expect(counts(tenant.tenantId)).resolves.toMatchObject({ sites: 0 });
  });

  it('marks only the first site of a tenant as default', async () => {
    const tenant = await newTenant('aut4345-mark');
    await dropFoundation(tenant.tenantId);
    const entity = await system.legalEntity.create({
      data: { tenant_id: tenant.tenantId, name: 'Own GmbH', country_iso: 'DE' },
    });

    for (const code of ['HH', 'B']) {
      await request(app.getHttpServer())
        .post('/api/sites')
        .set('Authorization', bearer(tenant))
        .send({ legalEntityId: entity.id, code, name: code })
        .expect(201);
    }

    await expect(
      system.site.findMany({
        where: { tenant_id: tenant.tenantId },
        orderBy: { createdAt: 'asc' },
        select: { code: true, is_default: true },
      }),
    ).resolves.toEqual([
      { code: 'HH', is_default: true },
      { code: 'B', is_default: false },
    ]);
  });

  /** Kiritimati (UTC+14) is always at least one calendar day ahead of Pago Pago (UTC-11). */
  const EAST = 'Pacific/Kiritimati';
  const WEST = 'Pacific/Pago_Pago';
  const todayIn = (timeZone: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

  it.each([
    {
      name: "the employee's site wins over the active and the default site",
      employeeSite: 'east',
      activeSite: 'west',
      defaultSite: 'west',
    },
    {
      name: 'the active site applies when the employee has none',
      employeeSite: null,
      activeSite: 'east',
      defaultSite: 'west',
    },
    {
      // The marked site is the younger one; the older one is unmarked.
      name: 'the marked default applies otherwise, not the oldest site',
      employeeSite: null,
      activeSite: null,
      defaultSite: 'east',
    },
  ] as const)(
    'schedule read: $name',
    async ({ employeeSite, activeSite, defaultSite }) => {
      const tenant = await newTenant('aut4345-sites');
      const older = await system.site.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
      });
      await system.site.update({
        where: { id: older.id },
        data: { timezone: WEST },
      });
      const younger = await system.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: older.legal_entity_id,
          code: 'EAST',
          name: 'East',
          timezone: EAST,
        },
      });
      const sites = { west: older.id, east: younger.id };
      if (defaultSite === 'east') {
        await system.site.update({
          where: { id: younger.id },
          data: { is_default: true },
        });
      }
      const user = await system.user.findUniqueOrThrow({
        where: { firebaseUid: tenant.firebaseUid },
      });
      await system.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: user.id,
          site_id: younger.id,
        },
      });
      await system.user.update({
        where: { id: user.id },
        data: { active_site_id: activeSite ? sites[activeSite] : null },
      });
      const employee = await system.employee.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Two versions',
          role: 'MECHANIC',
        },
      });
      // The second version starts today in the east, tomorrow or later in the west.
      const eastToday = todayIn(EAST);
      for (const effectiveFrom of [todayIn(WEST), eastToday]) {
        await system.employeeWorkSchedule.create({
          data: {
            tenant_id: tenant.tenantId,
            employee_id: employee.id,
            site_id: employeeSite ? sites[employeeSite] : null,
            effective_from: new Date(effectiveFrom),
          },
        });
      }

      const response = await request(app.getHttpServer())
        .get(`/api/hr/employees/${employee.id}/work-schedule`)
        .set('Authorization', bearer(tenant))
        .expect(200);

      const { current } = response.body as {
        current: { effectiveFrom: string };
      };
      expect(current.effectiveFrom.slice(0, 10)).toBe(eastToday);
    },
  );

  it('two first sites created in parallel: exactly one is marked', async () => {
    const tenant = await newTenant('aut4345-parallel');
    await dropFoundation(tenant.tenantId);
    // Two companies, so the per-company row lock does not serialize them.
    const entities = await Promise.all(
      ['Nord GmbH', 'Sued GmbH'].map((name) =>
        system.legalEntity.create({
          data: { tenant_id: tenant.tenantId, name, country_iso: 'DE' },
        }),
      ),
    );

    await Promise.all(
      entities.map((entity, index) =>
        request(app.getHttpServer())
          .post('/api/sites')
          .set('Authorization', bearer(tenant))
          .send({ legalEntityId: entity.id, code: `S${index}`, name: 'Site' })
          .expect(201),
      ),
    );

    await expect(
      system.site.count({
        where: { tenant_id: tenant.tenantId, is_default: true },
      }),
    ).resolves.toBe(1);
  });

  it('a further site leaves an unmarked older one as the default', async () => {
    const tenant = await newTenant('aut4345-unmarked');
    const own = await system.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });

    await request(app.getHttpServer())
      .post('/api/sites')
      .set('Authorization', bearer(tenant))
      .send({ legalEntityId: own.id, code: 'NEW', name: 'New' })
      .expect(201);

    await expect(
      system.site.count({
        where: { tenant_id: tenant.tenantId, is_default: true },
      }),
    ).resolves.toBe(0);
  });
});
